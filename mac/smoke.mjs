import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readZip,unpack } from './zip.mjs';
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';

const hashes=[];
for (const arch of ['Apple-Silicon','Intel']) {
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'FluxGuard-mac-'));
  const prefix='FluxGuard.app/Contents/Resources/app/';
  const hash=createHash('sha256');
  const pack=fs.readFileSync('dist/FluxGuard-macOS-'+arch+'.zip');
  for(const item of readZip(pack)) {
    if (!item.name.startsWith(prefix) || item.name.endsWith('/')) continue;
    const dest=path.join(tmp,item.name.slice(prefix.length));
    const bytes=unpack(item);
    fs.mkdirSync(path.dirname(dest),{recursive:true});
    fs.writeFileSync(dest,bytes);
    hash.update(bytes);
    if (/\.c?js$/.test(dest)) execFileSync(process.execPath,['--check',dest]);
  }
  hashes.push(hash.digest('hex'));
  const testAPI=http.createServer((req,res)=>{
    const n = Date.now();
    if (req.headers.authorization !== 'Bearer dummy') return res.writeHead(401).end('{}');
    res.end(JSON.stringify({
      '/configs':{'mixed-port':8888,mode:'rule',tun:{enable:true}},
      '/proxies':{proxies:{bypass:{type:'Direct'},node:{type:'VMess'}}},
      '/connections':{connections:['node','bypass'].map((id,i)=>({
        id,metadata:{process:'Fy1Sync'},chains:[id],download:(i+1)*(n-start)*1400,upload:0
      }))}
    }[req.url]));
  });
  const start=Date.now();
  const local=http.createServer();
  local.listen(0,'127.0.0.1');
  await once(local,'listening');
  const port=local.address().port;
  testAPI.listen(0,'127.0.0.1');
  await once(testAPI,'listening');
  const cfg=path.join(tmp,'Library','Application Support','mihomo-party','work');
  fs.mkdirSync(cfg,{recursive:true});
  fs.writeFileSync(path.join(cfg,'config.yaml'),'external-controller: 127.0.0.1:'+testAPI.address().port+'\nsecret: dummy');
  await new Promise(resolve=>local.close(resolve));
  const url='http://127.0.0.1:'+port;
  const service=pathToFileURL(path.join(tmp,'server.js')).href;
  const worker=new Worker(
    "Object.defineProperty(process,'platform',{value:'darwin'});"+
    "require('node:os').homedir=()=>require('node:worker_threads').workerData;"+
    "import("+JSON.stringify(service)+")",
    {eval:true,env:{...process.env,FLUXGUARD_DATA_DIR:path.join(tmp,'data'),FLUXGUARD_PORT:String(port),FLUXGUARD_SOCKET:''},
      execArgv:[],workerData:tmp,stdin:true,stdout:true,stderr:true,argv:['--tray']}
  );
  let output='';
  worker.stdout.on('data',data=>{output+=data.toString();});
  worker.stderr.on('data',data=>process.stderr.write(data));
  try {
    for(let i=0;i<40 && !output.includes('FluxGuard  '+url);i++) await wait(100);
    assert.ok(output.includes('FluxGuard  '+url));
    const get=()=>fetch(url+'/api/state?view=overview').then(r=>r.json());
    await wait(500);
    const state=await get();
    assert.ok(state.online,state.message);
    assert.equal(state.settings.watch[0],'Fy1Sync');
    assert.equal(state.source.port,testAPI.address().port);
    assert.equal(state.source.proxyPort,8888);
    assert.equal(state.source.label,'Clash Party');
    assert.equal(state.watch.direct,1);
    assert.equal(state.watch.proxy,1);
    assert.ok(!JSON.stringify(state).includes('dummy'));
    assert.equal(state.settings.threshold,1024);
    assert.equal(state.settings.seconds,10);
    await wait(10900);
    const result=await get();
    assert.equal(result.alerts[0]?.kind,'watch');
    assert.equal(result.alerts.length,1);
    assert.ok(output.includes('alert\t1\t1\t直播应用正在使用代理'));
    assert.ok(Math.abs(result.average-1400000)<120000);
    console.log(arch,'OK: packaged service, custom controller, authentication, direct exclusion, single alert at 10s');
  } finally {
    const stopped=once(worker,'exit');
    worker.stdin.end();
    const timeout=setTimeout(()=>worker.terminate(),3000);
    const [code]=await stopped;
    clearTimeout(timeout);
    testAPI.close();
    assert.equal(code,0);
    const saved=fs.readFileSync(path.join(tmp,'data','state.json'),'utf8');
    assert.ok(!saved.includes('dummy'));
    assert.ok(fs.existsSync(path.join(tmp,'data','trend.json')));
    if (path.dirname(tmp)===os.tmpdir() && path.basename(tmp).startsWith('FluxGuard-mac-')) fs.rmSync(tmp,{recursive:true});
  }
}
assert.equal(hashes[0],hashes[1]);
