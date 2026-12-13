import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { Monitor } from './monitor.js';
import { ClashSource } from './lib/clash.js';
import { systemProxyPorts } from './lib/discovery.js';
import { Store } from './lib/store.js';
import { normalizeSettings } from './lib/rules.js';
import { Notifier } from './lib/notify.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.FLUXGUARD_PORT || 17891);
const address = '127.0.0.1:' + port;
const url = 'http://' + address;
const trayMode = process.argv.includes('--tray');
const store = new Store(process.env.FLUXGUARD_DATA_DIR || path.join(root, '.fluxguard'));
let source = new ClashSource(), manualSecret = '';
const notifier = new Notifier(root, trayMode);
let monitor, timer, lastTest = 0, closing = false;
let sourceError = '正在识别本机代理接口…';
let revision = 0;
let panelUntil = 0, rowsUntil = 0, idleSince = 0, failures = 0;

function save() {
  return store.write(monitor.saved());
}

async function poll() {
  timer = null;
  const start = Date.now();
  const current = source;
  try {
    const connections = await current.read({ manualPort:monitor.settings.controllerPort, manualSecret });
    if (current !== source || closing) return current.reset();
    const now = Date.now();
    const events = monitor.sample(connections, source.types, now, now < rowsUntil);
    const point = monitor.history.at(-1);
    failures = 0;
    if (point.down || point.up || now < panelUntil) idleSince = 0;
    else idleSince ||= now;
    sourceError = '';
    if (events.length) {
      save();
      notifier.send(events[0], monitor.settings, events[1]);
    }
  } catch (error) {
    if (current !== source || closing) return current.reset();
    if (monitor.last) save();
    monitor.reset();
    idleSince = 0;
    failures++;
    source.reset();
    systemProxyPorts();
    sourceError = error.code === 'EAUTH' ? '控制接口需要验证。请在提醒设置里填写本机控制端口和接口密钥。' :
      ['EPERM','EACCES'].includes(error.code) ? '无法读取本机接口，请用启动代理客户端的账户运行监控。' :
      monitor.settings.controllerPort ? '指定的控制接口没有响应。请检查端口，或在提醒设置里切回自动识别。' :
      '正在等待本机 Clash / Mihomo 接口。请启动客户端，或在提醒设置里指定控制端口。';
  }
  const now = Date.now();
  const idle = now > panelUntil && idleSince && now-idleSince > 10000 && monitor.settings.seconds >= 5;
  const retry = now < panelUntil ? 3000 : Math.min(30000,3000 * 2 ** Math.min(4,Math.floor(failures/3)));
  if (!closing) timer = setTimeout(poll, monitor.last ? Math.max(100, (idle ? 2000 : 1000) - (now-start)) : retry);
}

const assets = new Map([
  ['/', 'index.html'], ['/app.js','app.js'], ['/charts.js','charts.js'], ['/ui.js','ui.js'],
  ['/style.css','style.css'], ['/mark.svg','mark.svg'], ['/views.js','views.js']
]);
const mimes = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml' };
const views = new Set(['overview','connections','usage','alerts']);
const server = http.createServer(async (req,res) => {
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  res.setHeader('Referrer-Policy','no-referrer');
  const reply = (code, data) => {
    res.writeHead(code, { 'Content-Type':'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
  };
  const host = req.headers.host;
  if (host !== address && host !== 'localhost:' + port) return reply(403, {});
  if (req.headers['sec-fetch-site'] === 'cross-site' && req.url !== '/') return reply(403, {});
  try {
    const { pathname, searchParams } = new URL(req.url, url);
    if (req.method === 'GET') {
      if (pathname === '/api/health') return reply(200, { product:'FluxGuard' });
      if (pathname === '/api/tray') {
        const point = monitor.history.at(-1);
        return reply(200, { product:'FluxGuard', online:!!monitor.last, enabled:monitor.settings.enabled,
          muted: monitor.mutedUntil > Date.now(), down:point?.down || 0, up:point?.up || 0 });
      }
      if (pathname === '/api/state') {
        const view = searchParams.get('view');
        if (view && !views.has(view)) return reply(400, {});
        if (!monitor.last && Date.now() > panelUntil && timer) {
          clearTimeout(timer);
          timer = setTimeout(poll, 50);
        }
        panelUntil = Date.now()+6500;
        if (!view || view === 'connections') rowsUntil = Date.now()+3500;
        const data = monitor.snapshot(Date.now(), Number(searchParams.get('after')), view);
        data.message = sourceError || store.error || notifier.error;
        data.mode = source.mode;
        data.tun = source.tun;
        data.source = monitor.last ? source.info : null;
        data.systemPorts = data.source?.proxyPort ? [] : systemProxyPorts();
        if (!data.source && data.systemPorts.length && sourceError.startsWith('正在等待')) {
          data.message = '已识别本机代理端口 ' + data.systemPorts.join('、') +
            '，尚未接入统计。请使用提供 Clash / Mihomo 控制接口的客户端。';
        }
        data.platform = process.platform;
        data.revision = revision;
        return reply(200, data);
      }
      if (assets.has(pathname)) {
        const name = assets.get(pathname);
        const content = await fs.promises.readFile(path.join(root, 'public', name));
        res.writeHead(200, { 'Content-Type':mimes[path.extname(name)]+'; charset=utf-8',
          'Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" });
        return res.end(content);
      }
    }
    if (req.method !== 'POST' || !['/api/settings','/api/test','/api/snooze'].includes(pathname)) return reply(404,{});
    if (req.headers.origin !== 'http://' + host || req.headers['content-type'] !== 'application/json') return reply(403,{});
    let body = '';
    req.setEncoding('utf8');
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 4096) return reply(413,{});
    }
    const payload = JSON.parse(body || '{}');
    if (pathname === '/api/test') {
      if (notifier.helper || Date.now()-lastTest < 3000) return reply(429,{ error:'请稍后再试。' });
      if (!monitor.settings.desktop && !monitor.settings.sound) return reply(400,{ error:'请先开启桌面通知或声音并保存。' });
      lastTest = Date.now();
      notifier.send(null, monitor.settings);
      return reply(200,{});
    }
    if (pathname === '/api/snooze') {
      if (![0,15,60].includes(payload?.minutes)) return reply(400,{ error:'请选择有效的静音时长。' });
      const until = payload.minutes ? Date.now() + payload.minutes*60000 : 0;
      if (!store.write({ ...monitor.saved(), mutedUntil:until })) return reply(500,{ error:store.error });
      monitor.mutedUntil = until;
      return reply(200,{ mutedUntil:until });
    }
    if (req.headers['if-match'] && req.headers['if-match'] !== String(revision)) {
      return reply(409, { error:'其他面板已更改设置，请重新打开设置核对。' });
    }
    const settings = normalizeSettings(payload, monitor.settings);
    const token = payload?.controllerSecret ?? '';
    if (typeof token !== 'string' || !/^[\x20-\x7e]{0,512}$/.test(token) || (token && !settings?.controllerPort))
      return reply(400,{ error:'使用接口密钥时请填写本机控制端口。' });
    if (!settings) return reply(400,{ error:process.platform === 'darwin' ?
      '请检查数值范围，应用名请使用实时连接里的进程名。' : '请检查数值范围和应用名，应用名需要以 .exe 结尾。' });
    if (!store.write({ ...monitor.saved(), settings })) return reply(500,{ error:store.error });
    const changedPort = settings.controllerPort !== monitor.settings.controllerPort;
    monitor.configure(settings);
    if (changedPort || token) {
      manualSecret = token;
      clearTimeout(timer);
      source.reset();
      source = new ClashSource();
      monitor.reset();
      failures = 0;
      sourceError = '正在连接本机代理接口…';
      poll();
    }
    revision++;
    return reply(200,{ settings, revision });
  } catch (error) {
    if (!res.headersSent) return reply(error instanceof SyntaxError ? 400 : 500,{ error:'请求失败，请重试。' });
    res.destroy();
  }
});

function openPanel() {
  spawn(process.platform === 'darwin' ? '/usr/bin/open' : 'explorer.exe',[url],
    { detached:true, stdio:'ignore', windowsHide:true }).unref();
}
server.on('error', async error => {
  if (error.code === 'EADDRINUSE' && process.argv.includes('--open')) {
    try {
      const response = await fetch(url+'/api/health',{ signal:AbortSignal.timeout(2000) });
      if ((await response.json()).product === 'FluxGuard') return openPanel();
    } catch {}
  }
  console.error('无法启动监控服务', error.message);
  process.exitCode = 1;
});
server.listen(port,'127.0.0.1', () => {
  // Only the instance that owns the port can change the local state.
  if (process.platform === 'win32') {
    try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL); }
    catch (error) { console.warn('无法调整后台优先级', error.code); }
  }
  monitor = new Monitor(store.load());
  monitor.history = store.loadTrend(Date.now());
  console.log('FluxGuard  ' + url);
  poll();
  setInterval(save, 30000).unref();
  if (process.argv.includes('--open')) openPanel();
  const stop = () => {
    if (closing) return;
    closing = true;
    clearTimeout(timer);
    save();
    store.saveTrend(monitor.history);
    source.reset();
    process.exit(0);
  };
  if (trayMode) {
    process.stdin.on('end',stop);
    process.stdin.resume();
  }
  process.on('SIGINT',stop);
  process.on('SIGTERM',stop);
});
