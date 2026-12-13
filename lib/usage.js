export const sum = value => value.down + value.up;
const pad = number => String(number).padStart(2, '0');

export function localDay(time) {
  const date = new Date(time);
  return [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-');
}

function newDay(day) {
  return { day, down: 0, up: 0, direct: 0, apps: new Map(), budgetSent: false };
}

function validBytes(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

export class Usage {
  constructor(saved, now) {
    this.days = new Map();
    // Version 1 used unpadded local dates and kept a single daily counter.
    const records = saved.days ?? (saved.usage ? [saved.usage] : []);
    for (const record of records) {
      if (!/^\d{4}-\d{1,2}-\d{1,2}$/.test(record?.day)) continue;
      const key = record.day.split('-').map(pad).join('-');
      const day = newDay(key);
      day.down = validBytes(record.down);
      day.up = validBytes(record.up);
      day.direct = validBytes(record.direct);
      day.budgetSent = !!record.budgetSent;
      for (const row of record.apps || []) {
        if (typeof row?.app === 'string') {
          day.apps.set(row.app, { app: row.app, down: validBytes(row.down), up: validBytes(row.up) });
        }
      }
      this.days.set(key, day);
    }
    this.roll(now);
  }

  roll(time) {
    const day = localDay(time);
    if (this.today?.day === day) return;
    const first = new Date(time);
    first.setDate(first.getDate() - 29);
    const cutoff = localDay(first);
    for (const key of this.days.keys()) if (key < cutoff) this.days.delete(key);
    this.today = this.days.get(day) || newDay(day);
    this.days.set(day, this.today);
  }

  add(day, app, down, up) {
    day.down += down;
    day.up += up;
    if (!day.apps.has(app) && day.apps.size >= 128) app = '其他应用';
    let entry = day.apps.get(app);
    if (!entry) {
      entry = { app, down: 0, up: 0 };
      day.apps.set(app, entry);
    }
    entry.down += down;
    entry.up += up;
  }

  exportDays() {
    return [...this.days.values()].sort((a,b) => a.day.localeCompare(b.day))
      .map(day => ({ ...day, apps: [...day.apps.values()] }));
  }
}
