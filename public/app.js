import { $, all, icon, pressed, rate, time } from './ui.js';
import { draw } from './charts.js';
import * as views from './views.js';

const titles = { overview:'监控概览', connections:'实时连接', usage:'用量分析', alerts:'提醒记录' };
const dialog = $('#settings'), form = $('#form'), fields = form.elements;
let page, state, overviewState, history = [], range = 60, lastAlert, revision;
let timer, active, toastTimer;
for (const item of all('[data-i]')) item.innerHTML = icon(item.dataset.i);

function toast(message) {
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 3800);
}

function renderStatus(data) {
  const { online, message, mutedUntil, settings } = data;
  const muted = mutedUntil > data.now;
  $('#status').textContent = online ? '监控在线' : '监控离线';
  $('#status').classList.toggle('online', online);
  $('#sourceDot').classList.toggle('online', online);
  const ports = data.systemPorts || [];
  $('#sourceName').textContent = data.source?.label || (settings.controllerPort ? '手动连接' : ports.length ? '系统代理' : '自动识别');
  $('#proxyPort').textContent = data.source?.proxyPort || ports[0] || '—';
  $('#proxyPort').title = ports.length ? '系统代理端口 ' + ports.join('、') : '来自客户端运行配置';
  $('#controlPort').textContent = data.source ? data.source.port || (data.platform==='darwin' ? '本机套接字' : '本机管道') : '—';
  if (data.platform === 'darwin') {
    fields.watch.placeholder = 'Fy1Sync';
    $('#dataLocation').textContent = '~/Library/Application Support/FluxGuard/data';
    $('#trayLocation').textContent = '菜单栏';
  }
  $('#navCount').textContent = online ? data.counts.proxy + data.counts.direct + data.counts.unknown : '—';
  $('#mode').textContent = ({ rule:'规则',global:'全局',direct:'直连' })[data.mode] || '—';
  $('#tun').textContent = data.tun == null ? '—' : data.tun ? '开启' : '关闭';
  $('#sampleTime').textContent = online ? time(data.last) : '—';
  $('#quiet span').textContent = muted ? '静音至 '+time(mutedUntil).slice(0,5) : '提醒静音';
  $('#quiet').classList.toggle('muted', muted);
  $('[data-minutes="0"]').hidden = !muted;
  $('#quiet').disabled = !settings.enabled;
  const notice = message || (!settings.enabled ? '流量提醒已关闭，后台继续采样。' :
    !settings.desktop && !settings.sound ? '通知和声音都已关闭，提醒仅保存在记录中。' : '');
  $('#notice').hidden = !notice;
  $('#notice').textContent = notice;
  const latest = data.alerts[0];
  if (lastAlert !== undefined && latest?.time > lastAlert && !latest.muted) {
    toast(latest.kind==='budget' ? '今日代理用量已达到预算' :
      '流量达到提醒阈值'+(latest.app ? ' · '+latest.app+' 占 '+latest.share+'%' : ''));
  }
  lastAlert = latest?.time || 0;
}

function render(data) {
  renderStatus(data);
  if (page === 'overview') {
    overviewState = data;
    history = data.after && history.at(-1)?.t === data.after ? history.concat(data.history) : data.history;
    history = history.filter(p => data.now-p.t < 901000);
    views.overview(data, history.at(-1));
    draw(data,history,range);
  } else {
    views[page](data);
  }
}

function stopRefresh() {
  clearTimeout(timer);
  active?.abort();
  active = null;
}
async function refresh() {
  stopRefresh();
  if (document.hidden) return;
  const request = new AbortController();
  active = request;
  const params = new URLSearchParams({ view:page });
  if (page==='overview' && history.length) params.set('after',history.at(-1).t);
  const timeout = setTimeout(() => request.abort(), 5000);
  try {
    const response = await fetch('/api/state?'+params,{signal:request.signal});
    if (!response.ok) throw new Error('服务响应异常');
    const data = await response.json();
    if (active !== request) return;
    if (data.version !== 2) throw new Error('请重启监控服务');
    state = data;
    render(data);
  } catch (error) {
    if (request !== active) return;
    $('#notice').hidden = false;
    $('#notice').textContent = '连接中断，正在重试。可通过 FluxGuard 重新启动监控。';
    $('#status').textContent = '服务离线';
    $('#status').classList.remove('online');
    $('#sourceDot').classList.remove('online');
    $('#sampleTime').textContent = '—';
    if (state) {
      const offline = { ...state, online:false, average:0, ready:false };
      if (page==='overview') {
        overviewState = offline;
        views.overview({ ...offline, apps:state.apps || [] },null);
        draw(offline,history,range);
      }
      if (page==='connections') views.connections({rows:[]});
    }
    console.warn(error.message);
  } finally {
    clearTimeout(timeout);
    if (active===request) {
      active = null;
      timer = setTimeout(refresh,page==='usage' ? 5000 : page==='alerts' ? 3000 : 1000);
    }
  }
}
function navigate() {
  const [view,stamp] = location.hash.slice(1).split('/');
  page = Object.hasOwn(titles,view) ? view : 'overview';
  for (const section of all('.page')) section.hidden = section.id!=='page-'+page;
  for (const link of all('[data-page]')) link.setAttribute('aria-current',link.dataset.page===page ? 'page':'false');
  $('#pageTitle').textContent = titles[page];
  document.title = 'FluxGuard · '+titles[page];
  if (page==='alerts') views.openEvent(stamp);
  if (page!=='connections') views.unfreeze();
  window.scrollTo(0,0);
  refresh();
}
$('#inspectWatch').onclick = () => {
  $('#search').value = '';
  views.selectScope('watch');
  location.hash = 'connections';
};
for (const el of all('[data-page="connections"]')) el.onclick = () => {
  $('#search').value = '';
  views.selectScope('all');
};
for (const button of all('[data-range]')) button.onclick = () => {
  range = Number(button.dataset.range);
  pressed('range',range);
  if (overviewState) draw(overviewState,history,range);
};
new ResizeObserver(() => {
  if (page==='overview' && overviewState && !document.hidden) draw(overviewState,history,range);
}).observe($('#plotBox'));

async function post(route, payload, etag) {
  const headers = { 'Content-Type':'application/json' };
  if (etag !== undefined) headers['If-Match'] = String(etag);
  const response = await fetch('/api/'+route, {
    method:'POST', headers, body:JSON.stringify(payload), signal:AbortSignal.timeout(5000)
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || '操作失败，请重试。');
  return data;
}
function toggleQuiet(open) {
  $('#quietMenu').hidden = !open;
  $('#quiet').setAttribute('aria-expanded',String(open));
}
$('#quiet').onclick = () => toggleQuiet($('#quietMenu').hidden);
document.addEventListener('click', e => { if (!e.target.closest('.popover')) toggleQuiet(false); });
document.addEventListener('keydown', e => { if (e.key==='Escape') toggleQuiet(false); });
for (const el of all('[data-minutes]')) el.onclick = async () => {
  toggleQuiet(false);
  const minutes = Number(el.dataset.minutes);
  try {
    await post('snooze',{minutes});
    toast(minutes ? '已静音 '+minutes+' 分钟，提醒仍会记录' : '已恢复通知');
    refresh();
  } catch (error) { toast(error.message); }
};
function explain() {
  $('#sourceSummary').textContent = Number(fields.controllerPort.value) ? '手动连接' : '自动识别';
  const threshold = Number(fields.threshold.value);
  const seconds = Number(fields.seconds.value);
  $('#explain').textContent = threshold && seconds ?
    '最近 '+seconds+' 秒代理上传与下载的合计均速达到 '+rate(threshold*1024)+' 时提醒。' : '';
}
form.oninput = explain;
for (const el of all('[data-settings]')) el.onclick = () => {
  if (!state) return toast('请等待监控服务连接');
  revision = state.revision;
  for (const [key,value] of Object.entries(state.settings)) {
    const input = fields.namedItem(key);
    if (input.type==='checkbox') input.checked = value;
    else input.value = Array.isArray(value) ? value.join(', ') : value;
  }
  if (!state.settings.controllerPort) fields.controllerPort.value = '';
  fields.controllerSecret.value = '';
  $('#sourceOptions').open = !state.online || !!state.settings.controllerPort;
  explain();
  $('#formStatus').textContent = '';
  dialog.showModal();
  $('.dialog-content').scrollTop = 0;
};
dialog.addEventListener('close', () => { fields.controllerSecret.value = ''; });
form.onsubmit = async event => {
  event.preventDefault();
  const payload = {controllerSecret:fields.controllerSecret.value};
  for (const key of Object.keys(state.settings)) {
    const input = fields.namedItem(key);
    if (input.type==='checkbox') payload[key] = input.checked;
    else if (input.type==='number') payload[key] = Number(input.value);
    else payload[key] = input.value.split(/[,，;；]/).map(app => app.trim()).filter(Boolean);
  }
  const save = form.querySelector('[type="submit"]');
  save.disabled = true;
  try {
    const updated = await post('settings',payload,revision);
    Object.assign(state,updated);
    dialog.close();
    toast('设置已保存');
    refresh();
  } catch (error) {
    $('#formStatus').textContent = error.message;
    $('#formStatus').scrollIntoView({block:'nearest'});
  } finally { save.disabled = false; }
};
$('#test').onclick = async () => {
  try {
    await post('test',{});
    $('#formStatus').textContent = '测试已发送，请留意系统通知或提示音。';
  } catch (error) { $('#formStatus').textContent = error.message; }
  $('#formStatus').scrollIntoView({block:'nearest'});
};
for (const button of all('[data-close]')) button.onclick = () => button.closest('dialog').close();
$('#aboutOpen').onclick = $('#aboutMobile').onclick = () => $('#about').showModal();
window.addEventListener('hashchange',navigate);
document.addEventListener('visibilitychange',refresh);
window.addEventListener('pagehide',stopRefresh);
window.addEventListener('pageshow',e => { if (e.persisted) refresh(); });
navigate();
