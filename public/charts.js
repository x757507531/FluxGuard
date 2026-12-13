import { $, rate, time, total } from './ui.js';

const colors = { down:'#48e1bb', up:'#a193ff' };
const round = number => Number(number.toFixed(2));

function gradient(id, color, opacity) {
  return '<defs><linearGradient id="'+id+'" x1="0" x2="0" y1="0" y2="1">'+
    '<stop stop-color="'+color+'" stop-opacity="'+opacity+'"/>'+
    '<stop offset="1" stop-color="'+color+'" stop-opacity="0.01"/></linearGradient></defs>';
}

// Rounded transitions are bounded by the sample values, including very short spikes.
function trace(points, x, y, key) {
  let result = '';
  for (let i=0; i<points.length; i++) {
    const px = round(x(points[i].t)), py = round(y(points[i][key]));
    if (i === 0) result += 'M'+px+' '+py;
    else {
      const prevX = x(points[i-1].t);
      const mid = round((prevX+px)/2);
      result += px-prevX > 4 ? 'C'+mid+' '+round(y(points[i-1][key]))+' '+mid+' '+py+' '+px+' '+py : 'L'+px+' '+py;
    }
  }
  return result;
}

function spark(history, key) {
  const data = history.slice(-42);
  const points = data.slice(Math.max(0, data.findLastIndex(p => p.gap)));
  const element = $('#'+key+'Spark');
  if (points.length < 2) { element.replaceChildren(); return; }
  const start = points[0].t, end = points.at(-1).t;
  const max = Math.max(1, ...points.map(p => p[key]));
  const line = trace(points, t => (t-start)*111/(end-start), v => 39-32*v/max, key);
  const id = 'spark'+key;
  element.innerHTML = gradient(id, colors[key], .29)+
    '<path d="'+line+'V44H0Z" fill="url(#'+id+')"/><path d="'+line+
    '" fill="none" stroke="'+colors[key]+'" stroke-width="1.75" stroke-linecap="round"/>';
}

function plotScale(peak) {
  const unit = peak >= 1048576 ? 1048576 : peak >= 1024 ? 1024 : 1;
  const raw = Math.max(4,peak*1.08)/unit/4;
  const base = 10 ** Math.floor(Math.log10(raw));
  const multiplier = [1,1.25,1.5,2,2.5,3,4,5,6,8,10].find(n => n*base >= raw);
  return { step: (multiplier || 10)*base, unit };
}

let model, pointer;
function showTip() {
  const tip = $('#tip'), cross = $('#cross');
  tip.hidden = true;
  if (cross) cross.style.display = 'none';
  if (!model || pointer == null || !cross) return;
  const {points, x, right, left, range} = model;
  let chosen, distance = Infinity;
  for (const point of points) {
    const delta = Math.abs(x(point.t)-pointer);
    if (delta < distance) { distance = delta; chosen = point; }
  }
  if (!chosen || distance > Math.max((right-left)*1.6/range, 8)) return;
  const at = x(chosen.t);
  cross.setAttribute('transform','translate('+at+' 0)');
  cross.style.display = '';
  tip.textContent = time(chosen.t)+'\n下载　'+rate(chosen.down)+'\n上传　'+rate(chosen.up);
  tip.hidden = false;
  tip.style.left = Math.max(0, at+tip.offsetWidth+20 > right ? at-tip.offsetWidth-12 : at+12)+'px';
}

$('#plotBox').onpointermove = e => {
  pointer = e.clientX-$('#plot').getBoundingClientRect().left;
  showTip();
};
$('#plotBox').onpointerleave = () => { pointer = null; showTip(); };

export function draw(data, history, range) {
  const plot = $('#plot');
  const width = plot.clientWidth, height = plot.clientHeight;
  if (width < 90 || height < 50) return;
  const end = data.online ? data.last : data.now;
  const start = end-range*1000;
  const points = history.filter(p => p.t >= start && p.t <= end);
  for (const key of ['down','up']) spark(data.online ? history : [], key);
  const { step, unit } = plotScale(Math.max(0,...points.map(p => Math.max(p.down,p.up))));
  $('#chartUnit').textContent = rate(unit).split(' ')[1];
  const top = 12, bottom = height-28, left = 43, right = width-9;
  const x = t => left+(t-start)*(right-left)/(end-start);
  const y = v => bottom-(bottom-top)*v/(4*step*unit);
  let content = '';
  function label(h, v, value, anchor) {
    return '<text x="'+h+'" y="'+v+'" text-anchor="'+anchor+'">'+value+'</text>';
  }
  for (let i=0; i<=4; i++) {
    const py = y(i*step*unit);
    content += label(left-10,py+4,round(i*step),'end')+
      '<path d="M'+left+' '+py+'H'+right+'" stroke="#2a3540" stroke-dasharray="3 5"/>';
  }
  const columns = width > 630 ? 6 : width > 420 ? 4 : 2;
  for (let i=0; i<=columns; i++) {
    const t = start+(end-start)*i/columns;
    content += label(x(t),height-5,time(t),i===0 ? 'start' : i===columns ? 'end' : 'middle');
  }
  const groups = [];
  let elapsed = 0, bytes = 0, peak = 0;
  for (const point of points) {
    if (!groups.length || point.gap) groups.push([]);
    const group = groups.at(-1);
    if (group.length) {
      const delta = point.t - group.at(-1).t;
      elapsed += delta;
      bytes += total(point)*delta;
    }
    peak = Math.max(peak,total(point));
    group.push(point);
  }
  for (const [key,color] of Object.entries(colors)) {
    content += gradient(key+'Fill',color,key === 'down' ? .32 : .19);
    for (const group of groups) {
      const line = trace(group,x,y,key);
      content += '<path d="'+line+'V'+bottom+'H'+x(group[0].t)+'Z" fill="url(#'+key+'Fill)"/>'+
        '<path d="'+line+'" stroke="'+color+'" fill="none" stroke-width="2" stroke-linejoin="round"/>';
    }
    if (points.length && data.online) {
      const cy = y(points.at(-1)[key]);
      content += '<circle cx="'+right+'" cy="'+cy+'" r="6" fill="'+color+'" opacity=".18"/>'+
        '<circle cx="'+right+'" cy="'+cy+'" r="3" fill="'+color+'"/>';
    }
  }
  if (!points.length) content += label(width/2, height/2, '等待采样','middle');
  content += '<path id="cross" d="M0 '+top+'V'+bottom+'" style="display:none" stroke="#98adbf" stroke-dasharray="3 3"/>';
  plot.setAttribute('viewBox','0 0 '+width+' '+height);
  plot.innerHTML = content;
  model = { x, points, left, right, range };
  $('#peak').textContent = points.length ? rate(peak) : '—';
  $('#mean').textContent = elapsed ? rate(bytes/elapsed) : '—';
  showTip();
}
