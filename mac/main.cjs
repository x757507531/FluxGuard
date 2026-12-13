'use strict';
const { app, BrowserWindow, Menu, Tray, nativeImage, Notification, dialog, shell } = require('electron');
const { Worker } = require('node:worker_threads');
const path = require('node:path');
const readline = require('node:readline');

const base = 'http://127.0.0.1:17891';
let tray, panel, worker, ready = false, quitting = false, failures = 0;
let pending = null, lastNotice;

function open(view = 'overview') {
  if (!ready) { pending = view; return; }
  if (!panel) {
    panel = new BrowserWindow({
      width:1270, height:830, minWidth:770, minHeight:560, show:false,
      backgroundColor:'#0a0e15', title:'FluxGuard', autoHideMenuBar:true,
      webPreferences:{nodeIntegration:false, sandbox:true, contextIsolation:true,
        webviewTag:false, backgroundThrottling:true, devTools:false, spellcheck:false}
    });
    panel.webContents.setWindowOpenHandler(() => ({action:'deny'}));
    panel.webContents.on('will-navigate',(event,url) => {
      if (!url.startsWith(base+'/')) event.preventDefault();
    });
    panel.webContents.session.setPermissionRequestHandler((_contents,_permission,cb) => cb(false));
    panel.once('ready-to-show', () => { panel?.show(); });
    panel.on('closed', () => { panel = null; });
  } else {
    if (panel.isMinimized()) panel.restore();
    panel.show();
    panel.focus();
  }
  panel.loadURL(base+'/#'+view).catch(() => {});
}

function alert([,desktop,sound,title,body]) {
  if (desktop !== '1' || !Notification.isSupported()) {
    if (sound === '1') shell.beep();
    return;
  }
  lastNotice = new Notification({title,body,silent:sound !== '1'});
  lastNotice.on('click', () => open('alerts'));
  lastNotice.show();
}

// A Node worker shares the binary with the app. No second GUI process or Node installation.
function start() {
  const env = {...process.env,FLUXGUARD_DATA_DIR:path.join(app.getPath('userData'),'data'),FLUXGUARD_PORT:'17891'};
  for (const key of ['NODE_OPTIONS','NODE_PATH','NODE_USE_ENV_PROXY']) delete env[key];
  worker = new Worker(path.join(__dirname,'server.js'),{
    env, argv:['--tray'], stdin:true, stdout:true, stderr:true, execArgv:[]
  });
  let busy = false;
  worker.stderr.setEncoding('utf8');
  worker.stderr.on('data',chunk => { if (chunk.includes('EADDRINUSE')) busy = true; });
  worker.stdin.on('error', () => {});
  worker.on('error', () => {});
  readline.createInterface({input:worker.stdout}).on('line', line => {
    if (line === 'FluxGuard  '+base) {
      ready = true;
      tray.setToolTip('FluxGuard · 代理流量监控');
      if (pending) { open(pending); pending = null; }
      else if (panel) panel.reload();
    } else if (line.startsWith('alert\t')) alert(line.split('\t'));
  });
  worker.once('exit', () => {
    ready = false;
    worker = null;
    if (quitting) return app.quit();
    tray.setToolTip('FluxGuard · 监控已中断');
    panel?.close();
    if (!busy && ++failures <= 2) return setTimeout(() => { if (!quitting) start(); },1500);
    dialog.showErrorBox('FluxGuard 未能启动',busy ?
      '本机端口 17891 已被占用。请关闭重复运行的监控后重试。' : '监控服务启动失败，请检查数据目录是否可写。');
    app.quit();
  });
}

async function snooze(minutes) {
  try {
    const res = await fetch(base+'/api/snooze',{method:'POST',headers:{'Content-Type':'application/json',Origin:base},
      signal:AbortSignal.timeout(2000),body:JSON.stringify({minutes})});
    if (!res.ok) throw new Error();
  } catch { dialog.showErrorBox('无法更改静音设置','请稍后重试。'); }
}

const rate = value => value >= 1048576 ? (value/1048576).toFixed(1)+' MB/s' : Math.round(value/1024)+' KB/s';
async function menu() {
  let status;
  if (ready) {
    try {
      const response = await fetch(base+'/api/tray',{signal:AbortSignal.timeout(600)});
      status = await response.json();
    } catch {}
  }
  if (quitting) return;
  const text = status?.online ? '↓ '+rate(status.down)+'     ↑ '+rate(status.up) : '正在识别本机代理';
  tray.popUpContextMenu(Menu.buildFromTemplate([
    {label:text,enabled:false},
    {label:'打开监控概览',click:()=>open()},
    {label:'实时连接',click:()=>open('connections')},
    {label:'用量分析',click:()=>open('usage')},
    {label:'提醒记录',click:()=>open('alerts')},
    {type:'separator'},
    {label:status?.muted ? '恢复通知' : '提醒静音 15 分钟',enabled:!!status?.enabled,
      click:()=>snooze(status?.muted ? 0 : 15)},
    {label:'登录时启动',type:'checkbox',checked:app.getLoginItemSettings().openAtLogin,
      click:item=>app.setLoginItemSettings({openAtLogin:item.checked})},
    {type:'separator'},
    {label:'退出 FluxGuard',role:'quit'}
  ]));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance',()=>open());
  app.on('activate',()=>open());
  app.on('window-all-closed',()=>{});
  app.on('before-quit',event => {
    quitting = true;
    if (!worker) return;
    event.preventDefault();
    worker.stdin.end();
    setTimeout(()=>worker?.terminate(),2500).unref();
  });
  app.whenReady().then(()=>{
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      {label:'FluxGuard',submenu:[
        {label:'关于 FluxGuard',role:'about'}, {type:'separator'},
        {label:'隐藏 FluxGuard',role:'hide'}, {label:'退出 FluxGuard',role:'quit'}
      ]},
      {label:'编辑',submenu:[{role:'undo'},{role:'redo'},{type:'separator'},{role:'cut'},
        {role:'copy'},{role:'paste'},{role:'selectAll'}]},
      {label:'窗口',submenu:[{label:'打开监控概览',accelerator:'Cmd+1',click:()=>open()},
        {role:'minimize'},{role:'zoom'},{role:'close'}]}
    ]));
    const image = nativeImage.createFromPath(path.join(__dirname,'trayTemplate.png'));
    image.setTemplateImage(true);
    tray = new Tray(image);
    tray.setToolTip('FluxGuard');
    tray.on('click',menu);
    tray.on('right-click',menu);
    if (!app.getLoginItemSettings().wasOpenedAtLogin && !process.argv.includes('--background')) pending='overview';
    start();
  }).catch(() => {
    dialog.showErrorBox('FluxGuard','初始化失败，请从“应用程序”文件夹打开。');
    app.quit();
  });
}
