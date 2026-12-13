import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { controllerFrom, discover, macSockets, systemPorts } from '../lib/discovery.js';
import { ClashSource } from '../lib/clash.js';
import { Monitor } from '../monitor.js';
import { normalizeSettings } from '../lib/rules.js';

test('controller discovery allows only loopback and only top-level controller keys', () => {
  assert.equal(controllerFrom('mixed-port: 7890\n  external-controller: localhost:1111'),null);
  assert.equal(controllerFrom('external-controller: 192.168.1.12:9090'),null);
  assert.equal(controllerFrom('external-controller: 127.0.0.1:99999'),null);
  assert.equal(controllerFrom('external-controller: ""'),null);
  assert.deepEqual(controllerFrom('external-controller: "0.0.0.0:9811" # ok\r\nsecret: \'t#2\'\r\n'),{
    host:'127.0.0.1',port:9811,token:'t#2'
  });
  assert.equal(controllerFrom('external-controller: "[::1]:9010"').host,'::1');
  assert.equal(normalizeSettings({controllerPort:65536}),null);
  assert.equal(normalizeSettings({controllerPort:0,controllerSecret:'sample'}).controllerSecret,undefined);
});

test('OS proxy detection filters disabled, remote and duplicate entries', () => {
  assert.deepEqual(systemPorts('ProxyEnable REG_DWORD 0x1\nProxyServer REG_SZ http=127.0.0.1:7890;https=localhost:7890;socks=[::1]:1080','win32'),[7890,1080]);
  assert.deepEqual(systemPorts('ProxyEnable REG_DWORD 0x0\nProxyServer REG_SZ 127.0.0.1:7890','win32'),[]);
  const mac = '  HTTPEnable : 1\n  HTTPPort : 8123\n  HTTPProxy : 127.0.0.1\n  SOCKSEnable : 0\n  SOCKSPort : 1234\n  SOCKSProxy : localhost\n  HTTPSEnable : 1\n  HTTPSPort : 3333\n  HTTPSProxy : remote.test\n';
  assert.deepEqual(systemPorts(mac,'darwin'),[8123]);
  const paths = macSockets('/private/tmp/abc',501,'/Users/test');
  assert.ok(paths.includes('/var/run/clash-verge-service/users/501/verge-mihomo.sock'));
  assert.ok(paths.includes('/tmp/mihomo-party.sock'));
});

test('real local controller, custom ports, auth, failover and no secret in UI data',async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(),'fg-client-'));
  const opts = {platform:'test',home,appData:home,customSocket:''};
  const api = http.createServer((req,res) => {
    if (req.headers.authorization !== 'Bearer sample') return res.writeHead(401).end('{}');
    const data = {'/proxies':{proxies:{DIRECT:{type:'Direct'},Node:{type:'Shadowsocks'}}},
      '/connections':{connections:[]},'/configs':{'mixed-port':8819,mode:'rule',tun:{enable:true}}};
    res.end(JSON.stringify(data[req.url]));
  });
  const s = new ClashSource();
  const file = path.join(home,'.config/mihomo/config.yaml');
  fs.mkdirSync(path.dirname(file),{recursive:true});
  t.after(() => {
    s.reset();
    api.close();
    if (fs.existsSync(file)) fs.unlinkSync(file);
    fs.rmdirSync(path.dirname(file));
    fs.rmdirSync(path.join(home,'.config'));
    fs.rmdirSync(home);
  });
  for (let i=0;i<2;i++) {
    api.listen(0,'127.0.0.1');
    await once(api,'listening');
    const port=api.address().port;
    fs.writeFileSync(file,'mixed-port: 5555\nexternal-controller: 127.0.0.1:'+port+'\nsecret: sample');
    assert.equal([...discover(opts)][0].port,port);
    assert.deepEqual(await s.read(opts),[]);
    assert.deepEqual(s.info,{label:'Mihomo',port,proxyPort:8819});
    assert.equal(s.tun,true);
    s.reset();
    await new Promise(resolve=>api.close(resolve));
  }
});

test('background samples omit connection tables without changing alerts or accounting', () => {
  const a = new Monitor(), b = new Monitor();
  const types = new Map([['P','VMess'],['D','Direct']]);
  const start = Date.now();
  for (let sec=0;sec<=12;sec+=2) {
    const rows = ['P','D'].map(id=>({id,download:sec*1048576,upload:0,metadata:{process:a.settings.watch[0]},chains:[id]}));
    a.sample(rows,types,start+sec*1000,true);
    b.sample(rows,types,start+sec*1000,false);
  }
  assert.deepEqual(a.saved(),b.saved());
  assert.equal(b.alerts[0].time,start+10000);
  assert.equal(b.alerts[0].kind,'watch');
  assert.equal(b.book.today.down,12*1048576);
  assert.equal(b.rows.length,0);
  assert.equal(a.rows.length,2);
});
