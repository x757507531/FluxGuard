const $ = s => document.querySelector(s);
const icons = {
  bars:'<path d="M4 20V9m8 11V4m8 16v-7" stroke-width="3"/>',
  server:'<rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.1M7 17.5h.1"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.5v.1"/>',
  sliders:'<path d="M3 7h4m5 0h9M3 17h9m5 0h4"/><circle cx="9.5" cy="7" r="2.5"/><circle cx="14.5" cy="17" r="2.5"/>',
  mute:'<path d="M9 4a6 6 0 0 1 9 5c0 3 1 5 2 6M6 7c-1 2 0 6-3 10h14M10 21h4M3 3l18 18"/>',
  caret:'<path d="m6 9 6 6 6-6"/>',
  pie:'<path d="M11 3a9 9 0 1 0 10 10H11zM15 3v6h6a8 8 0 0 0-6-6Z"/>',
  pause:'<path d="M8 5v14M16 5v14" stroke-width="3"/>',
  play:'<path d="M6 4v16l14-8z"/>',
  app:'<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18M7 6.5h.5"/>',
  alert:'<path d="M10 4q2-3 4 0l8 14q1 3-2 3H4q-3 0-2-3zM12 9v5m0 3v.2"/>',
  grid:'<rect x="3" y="3" width="7" height="7" rx="1.4"/><rect x="14" y="3" width="7" height="7" rx="1.4"/><rect x="3" y="14" width="7" height="7" rx="1.4"/><rect x="14" y="14" width="7" height="7" rx="1.4"/>',
  bell:'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 8-3 10h18c0-2-3-3-3-10M10 21h4"/>',
  settings:'<path d="m9 4 1-2h4l1 2 2 1 2 .1 2 3.5-1.2 2v2.8l1.2 2-2 3.5-2 .1-2 1-1 2h-4l-1-2-2-1-2-.1-2-3.5 1.2-2v-2.8L3 8.6l2-3.5L7 5z"/><circle cx="12" cy="12" r="3"/>',
  calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18"/>',
  wave:'<path d="M2 13h4l3-8 5 15 3-10 2 3h3"/>',pulse:'<path d="M2 12h5l3-7 4 14 3-7h5"/>',
  shield:'<path d="m12 2 8 3v6c0 5-4 9-8 11-4-2-8-6-8-11V5z"/>',
  shieldCheck:'<path d="m12 2 8 3v6c0 5-4 9-8 11-4-2-8-6-8-11V5z"/><path d="m8.5 11.7 2.3 2.4 4.9-5"/>',
  chevron:'<path d="m9 5 7 7-7 7"/>',left:'<path d="m15 5-7 7 7 7"/>',x:'<path d="m6 6 12 12M18 6 6 18"/>',
  layers:'<path d="m12 3 10 5-10 5L2 8zM3 12l9 5 9-5M3 16l9 5 9-5"/>',
  search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  data:'<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v7c0 4 16 4 16 0V5M4 12v6c0 4 16 4 16 0v-6"/>',
  down:'<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',up:'<path d="M12 15V3m-5 5 5-5 5 5M4 16v4h16v-4"/>',
  nodes:'<circle cx="5" cy="12" r="3"/><circle cx="18" cy="5" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8 10 7-4m-7 8 7 4"/>',
  globe:'<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>'
};
function icon(name) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + icons[name] + '</svg>'; }
function escapeHtml(s) { return String(s).replace(/[&<>"']/g,c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]); }

export { $, icon, escapeHtml as esc };
export const all = selector => [...document.querySelectorAll(selector)];
export const total = item => item.up + item.down;
export const time = stamp => new Date(stamp).toLocaleTimeString('zh-CN', { hour12:false });
export function dateKey(stamp) {
  const date = new Date(stamp);
  return [date.getFullYear(), date.getMonth()+1, date.getDate()].map(n => String(n).padStart(2,'0')).join('-');
}
export function format(bytes, speed = false, rich = false) {
  if (!Number.isFinite(bytes)) return '—';
  const units = ['B','KB','MB','GB','TB'];
  let index = 0;
  while (bytes >= 1024 && index < units.length-1) { bytes /= 1024; index++; }
  const digits = index === 0 ? 0 : bytes >= 100 ? 1 : 2;
  const number = rich ? bytes.toFixed(digits) : Number(bytes.toFixed(digits));
  const unit = units[index] + (speed ? '/s' : '');
  return rich ? number + ' <small>' + unit + '</small>' : number + ' ' + unit;
}
export const rate = bytes => format(bytes, true);
export function pressed(selector, value) {
  for (const element of all('[data-'+selector+']')) {
    element.setAttribute('aria-pressed', String(element.dataset[selector] === String(value)));
  }
}
const rendered = new WeakMap();
export function setHtml(target, html) {
  const el = $(target);
  if (rendered.get(el) !== html) {
    el.innerHTML = html;
    rendered.set(el,html);
  }
}
export function empty(text) {
  return '<div class="empty">' + icon('layers') + escapeHtml(text) + '</div>';
}
export function appName(name) {
  const simple = name.replace(/\.exe$/i,'');
  const colors = ['#5bd8b9','#a3a3ff','#80bbff','#f0ba73','#ed8eac'];
  const color = colors[[...simple].reduce((n,c) => n + c.charCodeAt(0), 0) % colors.length];
  return '<span class="app-name"><b style="--app:'+color+'">'+escapeHtml(simple.slice(0,1).toUpperCase())+
    '</b><span title="'+escapeHtml(name)+'">'+escapeHtml(name)+'</span></span>';
}
