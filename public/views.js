import { $, all, appName, dateKey, empty, esc, format, icon, pressed, rate, setHtml, time, total } from './ui.js';

const routes = { proxy:'代理', direct:'直连', unknown:'未识别' };
const titles = { rate:'代理速率提醒', watch:'直播应用使用代理', budget:'每日用量达到预算' };

export function renderGuard(data) {
  const { settings, watch } = data;
  const apps = settings.watch.map(app => app.replace(/\.exe$/i,''));
  const name = apps.length > 1 ? apps[0]+' 等 '+apps.length+' 个应用' : apps[0];
  let mode = 'safe', title = '直播守护中', description = '暂未观测到 '+name+' 的连接';
  if (!data.online) {
    mode = 'idle'; title = '等待连接'; description = '恢复连接后自动继续采样';
  } else if (!apps.length) {
    mode = 'idle'; title = '未设置守护应用'; description = '在提醒设置中添加播放器进程名';
  } else if (watch.proxy) {
    mode = 'warn'; title = data.watchAbove ? '守护应用达到提醒阈值' : '发现代理连接';
    description = name+' · '+watch.proxy+' 条代理 · '+rate(watch.speed);
  } else if (!settings.enabled) {
    mode = 'idle'; title = '提醒已关闭'; description = '守护应用继续采样';
  } else if (watch.unknown) {
    mode = 'warn'; title = '部分线路未识别'; description = name+' · '+watch.unknown+' 条待确认';
  } else if (watch.direct) {
    title = '已观测连接均为直连'; description = name+' · '+watch.direct+' 条直连 · '+rate(watch.directSpeed);
  }
  $('#guard').dataset.state = mode;
  $('#shieldMark').setAttribute('d', mode === 'warn' ? 'M115 39V57 M115 69V70' :
    mode === 'idle' ? 'M103 55H127' : 'M101 54L111 64L130 44');
  $('#guardTitle').textContent = title;
  $('#guardMessage').textContent = description;
  $('#avgLabel').textContent = !data.online ? '代理均速' : data.ready ?
    '近 '+settings.seconds+' 秒代理均速' : '正在采集 '+settings.seconds+' 秒样本';
  $('#average').textContent = data.online ? rate(data.average) : '—';
  const threshold = settings.threshold*1024;
  const bar = $('#rateBar');
  bar.style.width = Math.min(100, 100*data.average/threshold)+'%';
  bar.classList.toggle('hot', data.average >= threshold);
  $('#ruleRate').textContent = settings.enabled ? rate(threshold) : '已关闭';
}

function alertTitle(event) {
  return titles[event.kind] || titles.rate;
}
function alertMetric(event) {
  return event.kind === 'budget' ? format(event.total) : rate(event.rate);
}
function alertDescription(event) {
  if (event.kind === 'budget') return '当日预算 '+format(event.budgetMB*1048576);
  return event.app ? esc(event.app)+' · '+event.share+'%' : esc(event.host || '旧版记录');
}

export function overview(data, latest) {
  const { usage, settings } = data;
  $('#today').innerHTML = format(total(usage), false, true);
  const budget = settings.budgetMB*1048576;
  const fraction = budget ? total(usage)/budget : usage.down/(total(usage)||1);
  $('#gauge').style.setProperty('--arc',Math.min(1,fraction)*360+'deg');
  $('#gauge').classList.toggle('budget', !!budget);
  $('#dailyDetails').textContent = budget ? '预算 '+format(budget)+' · 已用 '+Math.floor(fraction*100)+'%' :
    '下载占比 '+Math.round(fraction*100)+'%';
  for (const key of ['down','up']) {
    $('#'+key).innerHTML = data.online && latest ? format(latest[key],true,true) : '—';
    $('#'+key+'Today').textContent = '今日'+(key==='down' ? '下载 ' : '上传 ')+format(usage[key]);
  }
  renderGuard(data);
  const max = data.apps.length ? total(data.apps[0]) : 0;
  setHtml('#rank', data.apps.slice(0,4).map(row => {
    const percent = total(row)*100/max;
    return '<div class="rank-item">'+appName(row.app)+'<div class="track"><span style="width:'+percent+
      '%"></span></div><b>'+format(total(row))+'</b></div>';
  }).join('') || empty('等待应用产生代理流量'));
  setHtml('#recent', data.alerts.slice(0,3).map(event => {
    const date = dateKey(event.time);
    const stamp = (date === usage.day ? '' : date.slice(5)+' ')+time(event.time).slice(0,5);
    return '<a class="recent-row" href="#alerts/'+event.time+'"><i>'+icon('alert')+
      '</i><div><strong>'+alertTitle(event)+'</strong><p>'+alertDescription(event)+
      '</p></div><div><b>'+alertMetric(event)+'</b><time>'+stamp+'</time></div></a>';
  }).join('') || empty('暂无提醒记录'));
}

let scope = 'all', page = 0, sortKey = 'speed', descending = true, frozen;
let currentRows = [];
const limit = 10;
export function selectScope(value) {
  scope = value;
  page = 0;
  pressed('scope',scope);
  renderRows();
}
export function unfreeze() {
  frozen = null;
  $('#freeze').innerHTML = '<i>'+icon('pause')+'</i>定格';
}
export function connections(data) {
  if (data.waitingForRows && !frozen) {
    setHtml('#rows','<tr><td colspan="8">'+empty('正在读取实时连接…')+'</td></tr>');
    return;
  }
  currentRows = data.rows;
  if (!frozen) renderRows();
}
function renderRows() {
  const query = $('#search').value.trim().toLowerCase();
  const rows = (frozen || currentRows).filter(row => {
    const matches = scope==='all' || (scope==='watch' ? row.watched : row.route===scope);
    return matches && (!query || [row.app,row.host,row.rule].some(s => s.toLowerCase().includes(query)));
  });
  rows.sort((a,b) => (descending ? -1 : 1)*(a[sortKey]-b[sortKey]) || b.total-a.total);
  page = Math.max(0, Math.min(page, Math.ceil(rows.length/limit)-1));
  const shown = rows.slice(page*limit, (page+1)*limit);
  const proxy = rows.filter(row => row.route==='proxy');
  const bytes = proxy.reduce((n,row) => n+row.speed,0);
  $('#connectionSummary').textContent = (frozen ? '已定格 · 后台继续监测　' : '')+
    '共 '+rows.length+' 条　代理 '+proxy.length+' 条　代理总速率 '+rate(bytes);
  const html = shown.map(row => '<tr><td><strong>'+esc(row.app)+'</strong>'+
    '<small title="'+esc(row.host)+'">'+esc(row.host)+'</small></td><td><span class="badge '+row.route+'">'+routes[row.route]+
    '</span></td><td>'+esc(row.network)+'</td><td>'+esc(row.rule)+'</td><td class="num teal">'+rate(row.down)+
    '</td><td class="num violet">'+rate(row.up)+'</td><td class="num">'+rate(row.speed)+
    '</td><td class="num">'+format(row.total)+'</td></tr>').join('');
  setHtml('#rows', html || '<tr><td colspan="8">'+empty('未观测到匹配的连接')+'</td></tr>');
  $('#pageInfo').textContent = rows.length ? (page*limit+1)+'–'+(page*limit+shown.length)+' / '+rows.length+' 条' : '0 条';
  $('#prev').disabled = page===0;
  $('#next').disabled = (page+1)*limit>=rows.length;
}
for (const el of all('[data-scope]')) el.onclick = () => selectScope(el.dataset.scope);
for (const el of all('[data-sort]')) {
  el.dataset.label = el.textContent.split(' ')[0];
  el.onclick = () => {
    descending = el.dataset.sort===sortKey ? !descending : true;
    sortKey = el.dataset.sort;
    for (const button of all('[data-sort]')) {
      button.textContent = button.dataset.label + (button===el ? descending ? ' ↓' : ' ↑' : '');
    }
    page = 0;
    renderRows();
  };
}
$('#search').oninput = () => { page=0; renderRows(); };
$('#prev').onclick = () => { page--; renderRows(); };
$('#next').onclick = () => { page++; renderRows(); };
$('#freeze').onclick = () => {
  if (frozen) unfreeze();
  else {
    frozen = currentRows;
    $('#freeze').innerHTML = '<i>'+icon('play')+'</i>继续';
  }
  renderRows();
};

let period = 7, selected = '', usageState;
function appTotals(days) {
  const apps = new Map();
  for (const day of days) {
    let down = day.down, up = day.up;
    for (const row of day.apps) {
      const item = apps.get(row.app) || { app:row.app, down:0, up:0 };
      item.down += row.down;
      item.up += row.up;
      down -= row.down;
      up -= row.up;
      apps.set(row.app,item);
    }
    if (down+up>0) {
      const missing = apps.get('未归因') || { app:'未归因',down:0,up:0 };
      missing.down += down;
      missing.up += up;
      apps.set(missing.app, missing);
    }
  }
  return [...apps.values()].sort((a,b) => total(b)-total(a));
}

function periodDays(data) {
  const first = new Date(data.now);
  first.setDate(first.getDate() - period + 1);
  const cutoff = dateKey(first);
  return data.days.filter(day => day.day >= cutoff && day.day <= data.usage.day);
}
export function usage(data) {
  usageState = data;
  const days = periodDays(data);
  const aggregate = days.reduce((n,day) => n+total(day),0);
  $('#periodTotals').textContent = '共计 '+format(aggregate)+'　·　有记录 '+days.length+' 天';
  const max = Math.max(1,...days.map(total));
  let html = '';
  for (let n=period-1; n>=0; n--) {
    const date = new Date(data.now);
    date.setDate(date.getDate()-n);
    const key = dateKey(date);
    const item = days.find(day => day.day===key);
    const label = period===7 || n%5===0 ? key.slice(5).replace('-','/') : '';
    const description = key+'　'+(item ? format(total(item)) : '无记录');
    const height = item ? 100*total(item)/max : 0;
    const split = item && total(item) ? 100*item.down/total(item) : 0;
    const value = item && period===7 ? '<em>'+format(total(item))+'</em>' : '';
    html += '<button data-day="'+key+'" aria-label="'+description+'" title="'+description+'" '+
      (item ? '' : 'disabled')+' aria-pressed="'+(key===selected)+'"><span class="bar-space"><b style="height:'+height+
      '%">'+value+'<i style="height:'+split+'%"></i></b></span><span>'+label+'</span></button>';
  }
  setHtml('#bars',html);
  const visible = selected ? days.filter(day => day.day===selected) : days;
  const amount = visible.reduce((n,d) => n+total(d),0);
  $('#usageTitle').textContent = (selected || '近 '+period+' 天')+' · '+format(amount);
  $('#wholePeriod').hidden = !selected;
  const rows = appTotals(visible);
  setHtml('#apps', rows.map(row => '<tr><td>'+appName(row.app)+'</td><td class="num">'+format(row.down)+
    '</td><td class="num">'+format(row.up)+'</td><td class="num">'+format(total(row))+
    '</td><td class="num">'+(100*total(row)/amount).toFixed(1)+'%</td></tr>').join('') ||
    '<tr><td colspan="5">'+empty('该时段暂无代理用量')+'</td></tr>');
}
for (const el of all('[data-period]')) el.onclick = () => {
  period = Number(el.dataset.period);
  selected = '';
  pressed('period',period);
  if (usageState) usage(usageState);
};
$('#bars').onclick = e => {
  const day = e.target.closest('[data-day]')?.dataset.day;
  if (!day) return;
  selected = selected===day ? '' : day;
  usage(usageState);
};
$('#wholePeriod').onclick = () => { selected=''; usage(usageState); };
$('#export').onclick = () => {
  if (!usageState) return;
  const lines = ['日期,应用,代理下载(B),代理上传(B),合计(B)'];
  for (const day of periodDays(usageState)) {
    const rows = appTotals([day]);
    if (!rows.length) rows.push({app:'无用量',down:0,up:0});
    for (const row of rows) {
      const safe = row.app.replace(/^[\s]*[=+@-]/,"'$&").replaceAll('"','""');
      lines.push([day.day,'"'+safe+'"',row.down,row.up,total(row)].join(','));
    }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob(['\uFEFF'+lines.join('\r\n')],{type:'text/csv;charset=utf-8'}));
  link.download = 'FluxGuard-'+usageState.usage.day+'-'+period+'d.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href),3000);
};

let alertData, filter = 'all', focusStamp = 0, lastList = '';
export function openEvent(stamp) {
  focusStamp = Number(stamp);
  filter = 'all';
  lastList = '';
  pressed('kind',filter);
}
export function alerts(data) {
  alertData = data;
  const items = data.alerts.filter(e => filter==='all' || (e.kind || 'rate')===filter);
  const key = filter+':'+items.length+':'+items[0]?.time;
  if (key===lastList) return;
  lastList = key;
  $('#alertCount').textContent = items.length;
  const open = all('#alertList details[open]').map(el => el.id);
  $('#alertList').innerHTML = items.map((event,index) => {
    const id = 'event'+event.time+'-'+index;
    const expanded = focusStamp===event.time || open.includes(id);
    const details = (event.sources || []).map(app => '<div class="attribution">'+appName(app.app)+
      '<span>'+esc(app.host)+'</span><b>'+format(app.bytes)+' · '+app.share+'%</b></div>').join('');
    const rule = event.kind==='budget' ? alertDescription(event) :
      event.seconds+' 秒平均 · 提醒阈值 '+rate(event.threshold*1024);
    const fallback = event.kind==='budget' ? '当日累计代理用量 '+format(event.total) :
      '旧版记录仅保留触发时的活跃目标 '+esc(event.host || '未知');
    return '<details id="'+id+'" '+(expanded ? 'open' : '')+'><summary><i>'+icon('alert')+
      '</i><div><strong>'+alertTitle(event)+(event.muted ? ' · 已静音' : '')+'</strong><p>'+alertDescription(event)+
      '</p></div><b>'+alertMetric(event)+'</b><time>'+dateKey(event.time)+' '+time(event.time)+
      '</time><i>'+icon('caret')+'</i></summary><div class="details"><p>'+rule+'</p>'+
      (details || '<p>'+fallback+'</p>')+'</div></details>';
  }).join('') || empty('没有符合条件的提醒');
  if (focusStamp) $('#alertList details[open]')?.scrollIntoView({block:'nearest'});
  focusStamp = 0;
}
for (const el of all('[data-kind]')) el.onclick = () => {
  filter = el.dataset.kind;
  pressed('kind',filter);
  if (alertData) alerts(alertData);
};
