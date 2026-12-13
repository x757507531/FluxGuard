import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { entry, readZip, unpack, writeZip } from './zip.mjs';
import { appIcon, png } from './icons.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
process.chdir(root);
const release='45.7.0';
const appVersion=JSON.parse(fs.readFileSync('package.json','utf8')).version;
const arches={
  arm64:['Apple-Silicon','6ccded869a1211225ae94258a0988429fe02aedbdafd979e09fb91c9445a01b3',0x0100000c],
  x64:['Intel','1c1610dd4f2176690ad8b89a4db62f1beef155c05db372bd5c5c4493f5bc3091',0x01000007]
};
const contents='FluxGuard.app/Contents/';
const resources=contents+'Resources/';
const app=resources+'app/';
const sourceFiles=['monitor.js','server.js','lib/clash.js','lib/discovery.js','lib/notify.js',
  'lib/rules.js','lib/store.js','lib/usage.js','public/index.html','public/style.css','public/app.js',
  'public/charts.js','public/ui.js','public/mark.svg','public/views.js'];
const icon=appIcon();
const identifier='local.fluxguard.monitor';

function updatePlist(name,plist) {
  plist=plist.replaceAll('com.github.Electron',identifier)
    .replaceAll('Electron Helper','FluxGuard Helper')
    .replaceAll('<string>Electron</string>','<string>FluxGuard</string>')
    .replaceAll('<string>'+release+'</string>','<string>'+appVersion+'</string>');
  if (name===contents+'Info.plist') {
    return plist.replace(/\s*<key>ElectronAsarIntegrity<\/key>[\s\S]*?(?=\s*<key>LSApplicationCategoryType)/,'')
      .replace('public.app-category.developer-tools','public.app-category.utilities')
      .replace('electron.icns','FluxGuard.icns')
      .replace('NSAllowsArbitraryLoads','NSAllowsLocalNetworking')
      .replace(/\s*<key>NS\w+UsageDescription<\/key>\s*<string>[^<]*<\/string>/g,'');
  }
  const executable=path.posix.basename(path.posix.dirname(path.posix.dirname(name)),'.app');
  const suffix=/\((\w+)\)/.exec(executable)?.[1];
  if (suffix) plist=plist.replace(identifier+'.helper',identifier+'.helper.'+suffix.toLowerCase());
  if (!plist.includes('CFBundleExecutable')) plist=plist.replace('<dict>','<dict>\n\t<key>CFBundleExecutable</key>\n\t<string>'+executable+'</string>');
  return plist;
}

function* items(input) {
  for(const e of readZip(input)) {
    let name=e.name;
    if (!name.startsWith('Electron.app/')) {
      assert.ok(['LICENSE','LICENSES.chromium.html','version'].includes(name),name);
      yield {...e,name:resources+(name==='version'?'electron-version.txt':name)};
      continue;
    }
    name=name.replace(/^Electron\.app\//,'FluxGuard.app/')
      .replaceAll('Electron Helper','FluxGuard Helper')
      .replace(/^FluxGuard\.app\/Contents\/MacOS\/Electron$/,contents+'MacOS/FluxGuard');
    if (name===resources+'default_app.asar') continue;
    if (name===resources+'electron.icns') {
      yield entry(resources+'FluxGuard.icns',icon);
    } else if (name.endsWith('.app/Contents/Info.plist')) {
      yield entry(name,updatePlist(name,unpack(e).toString()));
    } else yield {...e,name};
  }
  for (const dir of ['','lib/','public/']) yield entry(app+dir,'');
  yield entry(app+'package.json',JSON.stringify({name:'fluxguard',productName:'FluxGuard',
    version:appVersion,type:'module',main:'main.cjs',private:true}));
  yield entry(app+'main.cjs',fs.readFileSync('mac/main.cjs'));
  yield entry(app+'trayTemplate.png',png(18,true));
  yield entry(app+'trayTemplate@2x.png',png(36,true));
  for (const file of sourceFiles) yield entry(app+file,fs.readFileSync(file));
}

function verify(file,cpu) {
  const names=new Set(),links=new Map(),executables=[];
  for (const e of readZip(fs.readFileSync(file))) {
    names.add(e.name.replace(/\/$/,''));
    assert.ok(e.name.startsWith('FluxGuard.app/') && !e.name.includes('default_app.asar'));
    const bytes=unpack(e);
    if ((e.mode & 0o170000)===0o120000) {
      links.set(e.name,path.posix.join(path.posix.dirname(e.name),bytes.toString()));
    }
    if (e.name.includes('/MacOS/') && !e.name.endsWith('/')) {
      assert.ok(e.mode & 0o111);
      assert.equal(bytes.readUInt32LE(),0xfeedfacf);
      assert.equal(bytes.readUInt32LE(4),cpu);
      executables.push(e.name);
    }
    if (e.name.endsWith('.app/Contents/Info.plist')) {
      const text=bytes.toString();
      const expected=e.name.slice(0,-10)+'MacOS/'+text.match(/CFBundleExecutable<\/key>\s*<string>([^<]+)/)[1];
      assert.ok(executables.includes(expected) || [...readZip(fs.readFileSync(file))].some(i=>i.name===expected));
      assert.ok(!text.includes('ElectronAsarIntegrity'));
    }
  }
  for (let target of links.values()) {
    for (let i=0;i<8;i++) {
      const key=[...links.keys()].find(k=>target===k || target.startsWith(k+'/'));
      if (!key) break;
      target=links.get(key)+target.slice(key.length);
    }
    assert.ok(names.has(target) && !links.has(target),target);
  }
  assert.ok(links.size>=14);
  assert.equal(executables.length,5);
  for(const f of ['main.cjs','package.json',...sourceFiles]) assert.ok(names.has(app+f));
  console.log(file, names.size+' entries, '+links.size+' symlinks, '+executables.length+' Mach-O executables, CRC OK');
}

fs.mkdirSync('dist',{recursive:true});
fs.mkdirSync('.fluxguard/build',{recursive:true});
for (const [arch,[label,digest,cpu]] of Object.entries(arches)) {
  const filename='electron-v'+release+'-darwin-'+arch+'.zip';
  const cache='.fluxguard/build/'+filename;
  let input;
  if (fs.existsSync(cache)) input=fs.readFileSync(cache);
  else {
    const response=await fetch('https://github.com/electron/electron/releases/download/v'+release+'/'+filename);
    if (!response.ok) throw Error('Download failed: '+response.status);
    input=Buffer.from(await response.arrayBuffer());
  }
  assert.equal(createHash('sha256').update(input).digest('hex'),digest);
  if (!fs.existsSync(cache)) fs.writeFileSync(cache,input);
  const output='dist/FluxGuard-macOS-'+label+'.zip';
  writeZip(output+'.partial',items(input));
  verify(output+'.partial',cpu);
  fs.renameSync(output+'.partial',output);
}
