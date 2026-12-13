import fs from 'node:fs';
import path from 'node:path';
import { normalizeSettings } from './rules.js';

export class Store {
  constructor(dir) {
    this.file = path.join(dir, 'state.json');
    this.backup = path.join(dir, 'state.previous.json');
    this.trend = path.join(dir, 'trend.json');
    this.error = '';
    this.last = null;
    fs.mkdirSync(dir, { recursive: true });
  }

  load() {
    for (const file of [this.file, this.backup]) {
      if (!fs.existsSync(file)) continue;
      try {
        const saved = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/,''));
        const validDays = Array.isArray(saved.days) && saved.days.every(d =>
          typeof d?.day === 'string' && (d.apps === undefined || Array.isArray(d.apps)));
        if (!normalizeSettings(saved.settings) || (saved.alerts && !Array.isArray(saved.alerts)) ||
            ((saved.version === 2 || saved.days !== undefined) && !validDays) || (saved.version && saved.version > 2)) {
          throw new Error('不支持的记录格式');
        }
        if (file === this.file) this.last = JSON.stringify(saved);
        return saved;
      } catch {
        this.error = '本地记录读取失败，已保留原文件并尝试恢复备份。';
        fs.copyFileSync(file, file + '.damaged-' + Date.now());
      }
    }
    return {};
  }

  write(data) {
    const json = JSON.stringify(data);
    if (json === this.last && !this.error) return true;
    try {
      if (this.last && fs.existsSync(this.file)) {
        fs.copyFileSync(this.file, this.backup + '.tmp');
        fs.renameSync(this.backup + '.tmp', this.backup);
      }
      fs.writeFileSync(this.file + '.tmp', json);
      fs.renameSync(this.file + '.tmp', this.file);
      this.last = json;
      this.error = '';
      return true;
    } catch {
      this.error = '保存失败，请检查监控目录的可用空间和写入权限。';
      return false;
    }
  }

  loadTrend(now) {
    try {
      return JSON.parse(fs.readFileSync(this.trend, 'utf8').replace(/^\uFEFF/,''))
        .filter(p => p.t <= now && p.t >= now - 900000 && Number.isFinite(p.down) && Number.isFinite(p.up));
    } catch { return []; }
  }

  saveTrend(history) {
    try {
      fs.writeFileSync(this.trend + '.tmp', JSON.stringify(history));
      fs.renameSync(this.trend + '.tmp', this.trend);
    } catch { console.warn('无法保存近期趋势'); }
  }
}
