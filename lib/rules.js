const mac = process.platform === 'darwin';
const processName = mac ? /^[^\\/:*?"<>|,\x00-\x1F]{1,100}$/ : /^[^\\/:*?"<>|,\x00-\x1F]{1,96}\.exe$/i;

export const defaults = Object.freeze({
  enabled: true, threshold: 1024, seconds: 10, sound: true, desktop: true, controllerPort: 0,
  watch: [mac ? 'Fy1Sync' : 'Fy1Sync.exe'], watchThreshold: 0, budgetMB: 0, cooldown: 60
});

export function normalizeSettings(input, base = defaults) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const next = {};
  for (const key of Object.keys(defaults)) {
    next[key] = Object.hasOwn(input, key) ? input[key] : base[key];
  }
  if (['enabled','desktop','sound'].some(key => typeof next[key] !== 'boolean')) return null;
  const limits = { threshold: [1,1048576], seconds: [2,120], watchThreshold: [0,1048576],
    budgetMB: [0,10485760], cooldown: [10,3600], controllerPort: [0,65535] };
  for (const [key, [min, max]] of Object.entries(limits)) {
    if (!Number.isInteger(next[key]) || next[key] < min || next[key] > max) return null;
  }
  if (!Array.isArray(next.watch) || next.watch.length > 12) return null;
  const apps = new Map();
  for (const app of next.watch) {
    if (typeof app !== 'string' || !processName.test(app.trim())) return null;
    apps.set(app.trim().toLowerCase(), app.trim());
  }
  next.watch = [...apps.values()];
  return next;
}

function contributors(samples, start, watchOnly) {
  const totals = new Map();
  let total = 0;
  for (const sample of samples) {
    const weight = (sample.end - Math.max(start, sample.start)) / (sample.end - sample.start);
    for (const flow of sample.flows) {
      if (watchOnly && !flow.watched) continue;
      const bytes = flow.bytes * weight;
      total += bytes;
      let app = totals.get(flow.app);
      if (!app) {
        app = { app: flow.app, bytes: 0, hosts: new Map() };
        totals.set(flow.app, app);
      }
      app.bytes += bytes;
      app.hosts.set(flow.host, (app.hosts.get(flow.host) || 0) + bytes);
    }
  }
  return [...totals.values()].sort((a,b) => b.bytes - a.bytes).slice(0, 4).map(entry => {
    const [host] = [...entry.hosts].sort((a,b) => b[1] - a[1])[0];
    return { app: entry.app, host, bytes: Math.round(entry.bytes), share: Math.round(entry.bytes * 100 / total) };
  });
}

export class AlertWindow {
  constructor() {
    this.samples = [];
    this.average = 0;
    this.watchedAverage = 0;
    this.ready = false;
    this.high = { rate: false, watch: false };
    this.sent = { rate: false, watch: false };
  }

  evaluate(sample, settings, alerts) {
    this.samples.push(sample);
    const start = sample.end - settings.seconds * 1000;
    while (this.samples[0].end <= start) this.samples.shift();
    this.ready = this.samples[0].start <= start;
    const span = sample.end - Math.max(this.samples[0].start, start);
    let total = 0, watched = 0;
    for (const item of this.samples) {
      const duration = item.end - Math.max(start, item.start);
      total += duration * item.rate;
      watched += duration * item.watchedRate;
    }
    this.average = total / span;
    this.watchedAverage = watched / span;
    if (!this.ready || !settings.enabled) return;
    const limits = { rate: settings.threshold, watch: settings.watchThreshold || settings.threshold };
    const rates = { rate: this.average, watch: this.watchedAverage };
    for (const key of ['watch', 'rate']) {
      const ratio = rates[key] / (limits[key] * 1024);
      if (ratio < 0.8) {
        this.high[key] = false;
        this.sent[key] = false;
      }
      if (ratio >= 1) this.high[key] = true;
    }
    // A player crossing both thresholds in one sample produces one notification.
    for (const key of ['watch', 'rate']) {
      if (this.sent[key] || rates[key] < limits[key] * 1024) continue;
      const last = alerts.find(a => (a.kind || 'rate') === key || (key === 'rate' && a.alsoRate));
      if (last && sample.end - last.time < settings.cooldown * 1000) continue;
      this.sent[key] = true;
      const alsoRate = key === 'watch' && this.average >= limits.rate * 1024;
      if (alsoRate) this.sent.rate = true;
      const sources = contributors(this.samples, start, key === 'watch');
      const first = sources[0];
      return { time: sample.end, kind: key, rate: rates[key], threshold: limits[key],
        seconds: settings.seconds, app: first?.app, share: first?.share, host: first?.host, sources, alsoRate };
    }
  }
}
