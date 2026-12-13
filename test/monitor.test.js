import assert from 'node:assert/strict';
import { test } from 'node:test';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { Monitor, routeOf } from '../monitor.js';
import { defaults, normalizeSettings } from '../lib/rules.js';
import { Store } from '../lib/store.js';

const start = new Date(2026,0,3,15,0,0).getTime();
const types = new Map([['node','AnyTLS'],['bypass','Direct'],['group','Selector']]);
function connection(id, kb, route='node', name=id==='Fy1Sync' ? defaults.watch[0] : id+'.exe', created=start) {
  return {
    id, start:new Date(created).toISOString(), chains:[route,'group'],
    upload:0, download:kb*1024, metadata:{ process:name, host:id+'.example' }
  };
}
function tick(m, sec, rows) { return m.sample(rows,types,start+sec*1000); }

test('migrates a v1 day, settings and existing alerts without assigning old traffic', () => {
  const m = new Monitor({usage:{day:'2026-1-3',down:100,up:20},settings:{threshold:2048},
    alerts:[{time:start-20000,host:'old.example'}]}, start);
  assert.equal(m.book.today.day,'2026-01-03');
  assert.equal(m.settings.threshold,2048);
  assert.deepEqual(m.settings.watch,[process.platform==='darwin' ? 'Fy1Sync' : 'Fy1Sync.exe']);
  assert.equal(m.book.today.apps.size,0);
  assert.equal(m.book.today.down,100);
  assert.equal(m.alerts[0].host,'old.example');
  assert.equal(normalizeSettings({threshold:-1}),null);
  assert.equal(normalizeSettings({watch:['bad/path.exe']}),null);
  assert.equal(normalizeSettings({watch:['Foo.exe','foo.exe']}).watch.length,1);
});

test('direct and unknown routes are excluded, even when the player is busy', () => {
  assert.equal(routeOf(['DIRECT','group'],types),'direct');
  assert.equal(routeOf(['group'],types),'unknown');
  const m = new Monitor({}, start);
  for (let i=0;i<16;i++) tick(m,i,[connection('Fy1Sync',i*4000,'bypass'),connection('other',i*2000,'?')]);
  assert.equal(m.alerts.length,0);
  assert.equal(m.book.today.down,0);
  assert.equal(m.watch.directSpeed,4000*1024);
  assert.equal(m.watch.proxy,0);
  assert.equal(m.counts.unknown,1);
});

test('a 1 MB/s threshold includes upload, attributes ended bursts, ignores direct connections', () => {
  const m = new Monitor({},start);
  for (let i=0;i<=10;i++) {
    const rows = [connection('latest',0), connection('Fy1Sync',8000*i,'DIRECT')];
    rows[0].upload = 64*i*1024;
    if (i<9) rows.push(connection('download',i*1200));
    tick(m,i,rows);
  }
  assert.equal(m.alerts.length,1);
  const [event] = m.alerts;
  assert.equal(event.rate,1048576);
  assert.equal(event.app,'download.exe');
  assert.equal(event.host,'download.example');
  assert.equal(event.share,94);
  assert.equal(event.sources[1].app,'latest.exe');
  assert.equal(event.kind,'rate');
});

test('player rules, deduplication, snooze, cooldown re-arm and independent budgets', () => {
  const m = new Monitor({settings:{seconds:2,watchThreshold:128,cooldown:10,budgetMB:1}},start);
  m.mutedUntil = start+5000;
  for(let i=0;i<=2;i++) tick(m,i,[connection('Fy1Sync',i*150)]);
  assert.equal(m.alerts[0].kind,'watch');
  assert.equal(m.alerts[0].muted,true);
  for(let i=3;i<=5;i++) tick(m,i,[connection('Fy1Sync',300)]);
  for(let i=6;i<=14;i++) tick(m,i,[connection('Fy1Sync',300+(i-5)*200)]);
  assert.equal(m.alerts.filter(e=>e.kind==='watch').length,2);
  assert.equal(m.alerts.filter(e=>e.kind==='budget').length,1);
  assert.equal(m.alerts[0].muted,false);
  const m2 = new Monitor({settings:{seconds:2}},start);
  for(let i=0;i<=4;i++) tick(m2,i,[connection('Fy1Sync',i*1200)]);
  assert.equal(m2.alerts.length,1);
  assert.equal(m2.alerts[0].alsoRate,true);
});

test('baseline after disconnect, new connections, counter reset and bounded history', () => {
  const m = new Monitor({},start);
  tick(m,0,[connection('app',12000)]);
  tick(m,1,[connection('app',12001),connection('new',30,'node','new.exe',start+400)]);
  tick(m,2,[connection('app',30)]);
  tick(m,24,[connection('app',900000)]);
  assert.equal(m.book.today.down,31*1024);
  assert.equal(m.history.at(-1).gap,true);
  assert.equal(m.snapshot(start+24000,start+2000,'overview').history.length,1);
  assert.equal(m.snapshot(start+24000,start+2000,'overview').rows,undefined);
  tick(m,1000,[]);
  assert.equal(m.history.length,1);
});

test('midnight splits a sample, restores totals and drops days beyond 30 calendar days', () => {
  const midnight = new Date(2026,0,4).getTime();
  const m = new Monitor({},midnight-500);
  m.sample([connection('a',500)],types,midnight-500);
  m.snapshot(midnight+20,0,'usage');
  m.sample([connection('a',504)],types,midnight+500);
  assert.deepEqual(m.saved().days.map(d=>d.down),[2048,2048]);
  const copy = new Monitor(m.saved(),midnight+1000);
  assert.equal(copy.book.today.apps.get('a.exe').down,2048);
  copy.book.roll(new Date(2026,1,2).getTime());
  assert.equal(copy.book.days.has('2026-01-03'),false);
  assert.equal(copy.book.days.has('2026-01-04'),true);
});

test('recovers the last valid snapshot if the primary file is damaged', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'flux-store-'));
  t.after(() => {
    for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir,f));
    fs.rmdirSync(dir);
  });
  const store = new Store(dir);
  const m = new Monitor({settings:defaults},start);
  assert.ok(store.write(m.saved()));
  m.mutedUntil = start+1000;
  assert.ok(store.write(m.saved()));
  fs.writeFileSync(store.file,'{');
  const restored = new Store(dir).load();
  assert.equal(restored.mutedUntil,0);
  assert.equal(restored.settings.threshold,1024);
});
