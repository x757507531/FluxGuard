import fs from 'node:fs';
import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

const pipeRoot = '\\\\.\\pipe\\';
const verge = 'io.github.clash-verge-rev.clash-verge-rev';

export function macSockets(temp, uid, home) {
  return [
    path.join(temp, 'verge-mihomo.sock'),
    '/var/run/clash-verge-service/users/' + uid + '/verge-mihomo.sock',
    path.join(home, 'Library/Application Support', verge, 'verge-mihomo.sock'),
    '/tmp/verge/verge-mihomo.sock',
    '/tmp/verge-mihomo.sock',
    '/tmp/mihomo-party.sock'
  ];
}

function* localIPC(platform, home, customSocket) {
  if (customSocket) {
    yield { socketPath:customSocket, label:'Mihomo' };
    return;
  }
  if (platform === 'win32') {
    try {
      for (const name of fs.readdirSync(pipeRoot)) {
        if (/^verge-mihomo(?:-[a-z0-9-]+)?$/i.test(name)) {
          yield { socketPath:pipeRoot + name, label:'Clash Verge' };
        }
        if (/^MihomoParty\\mihomo$/i.test(name)) {
          yield { socketPath:pipeRoot + name, label:'Clash Party' };
        }
      }
    } catch {}
  } else if (platform === 'darwin') {
    const uid = process.getuid?.() ?? -1;
    for (const socketPath of macSockets(os.tmpdir(), uid, home)) {
      try {
        const info = fs.lstatSync(socketPath);
        if (info.isSocket() && (info.uid === uid || info.uid === 0)) {
          yield { socketPath, label:socketPath.endsWith('/mihomo-party.sock') ? 'Clash Party' : 'Clash Verge' };
        }
      } catch { /* A different service mode may be active. */ }
    }
  }
}

export function validPort(value) {
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port <= 65535 ? port : 0;
}

export function systemPorts(text, platform) {
  const result = new Set();
  const local = /^(?:127\.0\.0\.1|localhost|\[::1\])$/i;
  if (platform === 'darwin') {
    const prefs = Object.fromEntries([...text.matchAll(/^\s*(\w+)\s*:\s*(\S+)\s*$/gm)].map(m => [m[1],m[2]]));
    for (const scheme of ['HTTP','HTTPS','SOCKS']) {
      if (prefs[scheme+'Enable'] === '1' && local.test(prefs[scheme+'Proxy'])) {
        result.add(validPort(prefs[scheme+'Port']));
      }
    }
  } else if (/ProxyEnable\s+REG_DWORD\s+0x1\b/i.test(text)) {
    const value = /ProxyServer\s+REG_SZ\s+([^\r\n]+)/i.exec(text)?.[1] || '';
    for (const item of value.split(';')) {
      const match = /^(?:\w+=)?(.+):(\d{1,5})$/.exec(item.trim());
      if (match && local.test(match[1])) result.add(validPort(match[2]));
    }
  }
  result.delete(0);
  return [...result];
}

// OS proxy preferences identify forwarding ports only. Never query those as controllers.
let nextLookup = 0, ports = [];
export function systemProxyPorts() {
  if (Date.now() >= nextLookup && ['win32','darwin'].includes(process.platform)) {
    nextLookup = Date.now() + 30000;
    const [command,args] = process.platform === 'darwin'
      ? ['/usr/sbin/scutil',['--proxy']]
      : [path.join(process.env.SystemRoot,'System32','reg.exe'),
        ['query','HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings']];
    execFile(command,args,{windowsHide:true,timeout:2000,maxBuffer:128*1024},(error,text) => {
      ports = error ? [] : systemPorts(text,process.platform);
    });
  }
  return ports;
}

// Only top-level scalar keys from the local client's runtime configuration.
// Do not load subscriptions, YAML aliases, nested proxy records or remote URLs.
export function controllerFrom(text) {
  const keys = {};
  for (const m of text.replace(/^\uFEFF/,'').matchAll(/^(external-controller|secret):[ \t]*("[^"\r\n]*"|'[^'\r\n]*'|[^ \t\r\n#'"]*)[ \t]*(?:#[^\r\n]*)?\r?$/gm)) {
    keys[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return parseLocal(keys['external-controller'],keys.secret);
}

function parseLocal(address,secret) {
  const match = /^(127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1\]|\[::\])?:(\d{1,5})$/i.exec(address);
  const port = validPort(match?.[2]);
  if (!port) return null;
  const host = match[1]?.startsWith('[') ? '::1' : '127.0.0.1';
  const token = typeof secret === 'string' && /^[\x20-\x7e]{1,512}$/.test(secret) ? secret : '';
  return { host, port, token };
}

function configLocations(home, appData) {
  return [
    [appData, verge + '/clash-verge.yaml', 'Clash Verge'],
    [appData, verge + '/config.yaml', 'Clash Verge'],
    [appData, 'mihomo-party/work/config.yaml', 'Clash Party'],
    [appData, 'clash-party/work/config.yaml', 'Clash Party'],
    [appData, 'com.clash-verge-rev.clash-verge-rev/clash-verge.yaml', 'Clash Verge'],
    [appData, 'io.github.clash-nyanpasu/clash-nyanpasu.yaml', 'Nyanpasu'],
    [home, '.config/mihomo/config.yaml', 'Mihomo'],
    [home, '.config/mihomo/config.yml', 'Mihomo'],
    [home, '.config/clash/config.yaml', 'Clash'],
    [home, '.config/clash/config.yml', 'Clash'],
    [home, '.config/sing-box/config.json', 'sing-box'],
    [appData, 'sing-box/config.json', 'sing-box']
  ];
}

export function* discover({
  platform=process.platform, home=os.homedir(),
  appData=platform==='win32' ? process.env.APPDATA : path.join(home,'Library/Application Support'),
  customSocket=process.env.FLUXGUARD_SOCKET, manualPort=0, manualSecret=''
} = {}) {
  // A successful IPC connection does not require any access to configuration files.
  if (!manualPort) yield* localIPC(platform, home, customSocket);
  const found = new Map();
  for (const [folder, relative, label] of configLocations(home, appData)) {
    if (!folder) continue;
    try {
      const file = path.join(folder,relative);
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.size > 16*1024*1024) continue;
      const raw = fs.readFileSync(file,'utf8');
      const api = relative.endsWith('.json') ? JSON.parse(raw)?.experimental?.clash_api : null;
      const entry = api ? parseLocal(api.external_controller,api.secret) : controllerFrom(raw);
      if (!entry || (manualPort && entry.port !== manualPort)) continue;
      const id = entry.host + ':' + entry.port;
      if (!found.has(id)) found.set(id,{...entry,label});
    } catch { /* Most devices only have one of these clients. */ }
  }
  const fallback = manualPort || 9090;
  const id = '127.0.0.1:' + fallback;
  if (!found.has(id)) found.set(id,{host:'127.0.0.1',port:fallback,label:'Mihomo'});
  for (const endpoint of found.values()) {
    if (manualPort && manualSecret) endpoint.token = manualSecret;
    yield endpoint;
  }
}
