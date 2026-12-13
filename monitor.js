import { AlertWindow, normalizeSettings, defaults } from './lib/rules.js';
import { Usage, sum, localDay } from './lib/usage.js';

const unknownTypes = new Set(['Pass','PassRule','Reject','RejectDrop','Compatible','Selector','Fallback','URLTest','LoadBalance','DNS']);
export function routeOf(chains, types) {
  const exit = chains?.[0];
  const type = types.get(exit);
  if (exit === 'DIRECT' || type === 'Direct') return 'direct';
  return !type || unknownTypes.has(type) ? 'unknown' : 'proxy';
}

export class Monitor {
  constructor(saved = {}, now = Date.now()) {
    this.settings = normalizeSettings(saved.settings) || { ...defaults };
    this.book = new Usage(saved, now);
    this.alerts = (saved.alerts || []).filter(a => Number.isFinite(a?.time)).slice(0, 100);
    this.mutedUntil = Number.isFinite(saved.mutedUntil) ? saved.mutedUntil : 0;
    this.history = [];
    this.reset();
  }

  reset() {
    this.previous = new Map();
    this.connections = [];
    this.rowsReady = false;
    this.sortedRows = null;
    this.last = 0;
    this.window = new AlertWindow();
    this.counts = { proxy: 0, direct: 0, unknown: 0 };
    this.watch = { proxy: 0, direct: 0, unknown: 0, speed: 0, directSpeed: 0 };
  }

  configure(next) {
    const affectsSampling = ['enabled','threshold','seconds','watchThreshold','watch'].some(key =>
      JSON.stringify(next[key]) !== JSON.stringify(this.settings[key]));
    this.settings = next;
    if (affectsSampling) this.window = new AlertWindow();
  }

  get rows() {
    return this.sortedRows ??= this.connections.sort((a,b) => b.speed - a.speed || b.total - a.total);
  }

  sample(connections, types, time, collectRows = true) {
    if (this.last && (time - this.last > 4500 || time <= this.last)) this.reset();
    const elapsed = this.last ? (time - this.last) / 1000 : 0;
    const priorDay = this.book.days.get(localDay(this.last)) || this.book.today;
    this.book.roll(time);
    const today = this.book.today;
    // Split only a continuous sample straddling midnight. Never bridge a reconnect.
    const midnight = new Date(time).setHours(0,0,0,0);
    const split = elapsed && priorDay !== today && localDay(this.last) === priorDay.day
      ? (midnight - this.last) / (time - this.last) : 0;
    const next = new Map(), flows = [];
    const watched = new Set(this.settings.watch.map(app => app.toLowerCase()));
    const counts = { proxy: 0, direct: 0, unknown: 0 };
    const watch = { ...counts, speed: 0, directSpeed: 0 };
    let down = 0, up = 0;
    this.sortedRows = null;
    this.connections = [];
    this.rowsReady = collectRows;
    for (const c of connections) {
      if (!c?.id || next.has(c.id) || !c.metadata || !Number.isSafeInteger(c.download) ||
          !Number.isSafeInteger(c.upload) || c.download < 0 || c.upload < 0) continue;
      const previous = this.previous.get(c.id);
      const started = previous || !elapsed ? 0 : Date.parse(c.start);
      const newConnection = elapsed && started >= this.last && started <= time;
      const d = previous ? Math.max(0,c.download-previous.download) : newConnection ? c.download : 0;
      const u = previous ? Math.max(0,c.upload-previous.upload) : newConnection ? c.upload : 0;
      const bytes = d + u;
      const speed = elapsed ? bytes / elapsed : 0;
      const route = routeOf(c.chains, types);
      const app = c.metadata.process || '未知应用';
      const host = c.metadata.host || c.metadata.destinationIP || '未知目标';
      const isWatched = watched.has(app.toLowerCase());
      const share = newConnection ? Math.max(0, midnight-started) / Math.max(1,time-started) : split;
      const counter = previous || {};
      counter.download = c.download;
      counter.upload = c.upload;
      next.set(c.id, counter);
      counts[route]++;
      if (isWatched) {
        watch[route]++;
        if (route === 'proxy') watch.speed += speed;
        if (route === 'direct') watch.directSpeed += speed;
      }
      if (route === 'proxy' && bytes) {
        down += d;
        up += u;
        const oldDown = Math.round(d*share), oldUp = Math.round(u*share);
        if (oldDown + oldUp) this.book.add(priorDay, app, oldDown, oldUp);
        if (d+u > oldDown+oldUp) this.book.add(today, app, d-oldDown, u-oldUp);
        flows.push({ app, host, watched: isWatched, bytes });
      } else if (route === 'direct' && bytes) {
        const before = Math.round(bytes * share);
        priorDay.direct += before;
        today.direct += bytes - before;
      }
      if (collectRows) this.connections.push({ host, app, route, watched: isWatched, speed, total: c.download + c.upload,
        network: String(c.metadata.network || '').toUpperCase(), rule: c.rule || '—',
        down: elapsed ? d / elapsed : 0, up: elapsed ? u / elapsed : 0 });
    }
    this.previous = next;
    this.counts = counts;
    this.watch = watch;
    const point = { t: time, down: elapsed ? down / elapsed : 0, up: elapsed ? up / elapsed : 0,
      count: counts.proxy, usage: sum(today), gap: !elapsed, watch: watch.speed };
    this.history.push(point);
    while (this.history.length && time - this.history[0].t > 900000) this.history.shift();
    const start = this.last;
    this.last = time;
    const events = [];
    if (elapsed) {
      const event = this.window.evaluate({ start, end: time, flows, rate: point.down + point.up,
        watchedRate: watch.speed }, this.settings, this.alerts);
      if (event) events.push(event);
    }
    const { enabled, budgetMB } = this.settings;
    if (enabled && budgetMB && !today.budgetSent && sum(today) >= budgetMB * 1048576) {
      today.budgetSent = true;
      events.push({ time, kind: 'budget', total: sum(today), budgetMB });
    }
    for (const event of events) {
      event.muted = this.mutedUntil > time;
      this.alerts.unshift(event);
    }
    if (this.alerts.length > 100) this.alerts.length = 100;
    return events;
  }

  snapshot(now, after, view) {
    this.book.roll(now);
    const { day, down, up, direct } = this.book.today;
    const history = this.history;
    const index = after ? history.findLastIndex(p => p.t === after) : -1;
    const window = this.window;
    const snapshot = {
      product: 'FluxGuard', version: 2, now, last: this.last, online: !!this.last, settings: this.settings,
      usage: { day, down, up, direct }, mutedUntil: this.mutedUntil, counts: this.counts, watch: this.watch,
      above: window.high.rate, watchAbove: window.high.watch, ready: window.ready,
      average: window.average, watchedAverage: window.watchedAverage,
      alerts: view === 'overview' ? this.alerts.slice(0,3) : this.alerts,
      todayAlerts: this.alerts.filter(event => localDay(event.time) === day).length
    };
    if (!view || view === 'overview') {
      snapshot.history = index < 0 ? history : history.slice(index+1);
      snapshot.after = index < 0 ? 0 : after;
      snapshot.apps = [...this.book.today.apps.values()].sort((a,b) => sum(b) - sum(a)).slice(0,5);
    }
    if (!view || view === 'connections') {
      snapshot.rows = view ? this.connections : this.rows;
      snapshot.waitingForRows = !!this.last && !this.rowsReady;
    }
    if (view === 'usage') snapshot.days = this.book.exportDays();
    return snapshot;
  }

  saved() {
    return { version: 2, settings: this.settings, days: this.book.exportDays(),
      alerts: this.alerts, mutedUntil: this.mutedUntil };
  }
}
