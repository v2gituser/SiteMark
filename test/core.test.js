import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';

import { MESSAGES } from '../src/lib/i18n.js';
import { generateWorkLog } from '../src/lib/extraction.js';
import { workLogToMarkdown } from '../src/lib/markdown.js';
import { validateWebhookUrl } from '../src/lib/integrations/enterpriseAdapters.js';
import { validateBackup, mergeBackup } from '../src/lib/backup.js';
import { createRepo } from '../src/lib/db/repo.js';
import { createSyncEngine, resolveConflict } from '../src/lib/sync/syncEngine.js';

// Minimal Node polyfills for browser globals used by repo.js & syncEngine.js
if (typeof globalThis.window === 'undefined') {
  globalThis.window = {
    indexedDB: globalThis.indexedDB,
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
  };
}
if (typeof globalThis.FileReader === 'undefined') {
  globalThis.FileReader = class {
    readAsDataURL(blob) {
      blob
        .arrayBuffer()
        .then((buf) => {
          const b64 = Buffer.from(buf).toString('base64');
          this.result = `data:${blob.type || 'application/octet-stream'};base64,${b64}`;
          this.onload?.();
        })
        .catch((err) => {
          this.error = err;
          this.onerror?.();
        });
    }
  };
}
if (typeof globalThis.navigator === 'undefined') {
  Object.defineProperty(globalThis, 'navigator', {
    value: { onLine: true },
    configurable: true,
  });
} else if (!('onLine' in globalThis.navigator)) {
  Object.defineProperty(globalThis.navigator, 'onLine', {
    value: true,
    configurable: true,
  });
}

test('i18n maintains exact zh/en key parity', () => {
  const zhKeys = Object.keys(MESSAGES.zh).sort();
  const enKeys = Object.keys(MESSAGES.en).sort();
  const missingInEn = zhKeys.filter((k) => !Object.hasOwn(MESSAGES.en, k));
  const missingInZh = enKeys.filter((k) => !Object.hasOwn(MESSAGES.zh, k));
  assert.deepEqual(missingInEn, [], `Keys missing in en: ${missingInEn.join(', ')}`);
  assert.deepEqual(missingInZh, [], `Keys missing in zh: ${missingInZh.join(', ')}`);
  assert.ok(zhKeys.length >= 360);
});

test('extraction groups records with empty equipment_id into one group and handles tricky sentences', () => {
  const log = generateWorkLog([
    { id: 'r1', source_id: 'r1', time: '2026-12-25T08:00:00Z', equipment_id: '', text: '电压 380' },
    { id: 'r2', source_id: 'r2', time: '2026-12-25T08:05:00Z', equipment_id: '', text: '换了 bearing 6205 和 coupling 两个' },
    { id: 'r3', source_id: 'r3', time: '2026-12-25T08:10:00Z', equipment_id: '', text: '没有漏油了不用跟进' },
  ]);

  assert.equal(log.equipment.length, 1, 'Empty equipment_id records should share one group');
  assert.equal(log.equipment[0].entries.length, 3);
  assert.equal(log.equipment[0].readings.length, 1);
  assert.equal(log.equipment[0].readings[0].unit, null);
  assert.ok(log.needs_confirmation.some((n) => n.field === 'readings'));
  assert.equal(log.equipment[0].parts_used.length, 2);
  assert.equal(log.open_issues.length, 0);
  assert.equal(log.follow_ups.length, 0);
  assert.equal(log.safety.length, 0);
});

test('markdown export safely handles missing record time and escapes YAML backslashes/newlines', () => {
  const md = workLogToMarkdown({
    job: {
      id: 'j1',
      date: '2026-12-25',
      customer: 'Acme\\Plant\nLine 2',
      site: 'Bay "A"',
      job_number: 'WO\\01',
    },
    records: [
      { id: 'r1', time: null, text: 'entry without timestamp' },
      { id: 'r2', time: '2026-12-25T09:00:00Z', text: 'entry with timestamp' },
    ],
    target: 'obsidian',
    lang: 'en',
  });

  assert.match(md, /customer: "Acme\\\\Plant\\nLine 2"/);
  assert.match(md, /site: "Bay \\"A\\""/);
  assert.match(md, /entry without timestamp/);
  assert.match(md, /entry with timestamp/);
});

test('validateWebhookUrl blocks IPv4-mapped IPv6, ULA, link-local, and multicast ranges', () => {
  const blocked = [
    'https://[::ffff:7f00:1]/hook',
    'https://[::ffff:a9fe:a9fe]/latest/meta-data/',
    'https://[::ffff:127.0.0.1]/hook',
    'https://[::ffff:10.0.0.1]/hook',
    'https://[fe80::1]/hook',
    'https://[febf::1]/hook',
    'https://[fc00::1]/hook',
    'https://[fd12::1]/hook',
    'https://[ff02::1]/hook',
    'https://224.0.0.1/hook',
    'https://255.255.255.255/hook',
  ];
  for (const url of blocked) {
    const res = validateWebhookUrl(url);
    assert.equal(res.ok, false, `Expected blocked SSRF URL: ${url}`);
  }
  assert.equal(validateWebhookUrl('https://hooks.slack.com/services/T/B/X').ok, true);
});

test('validateBackup validates trash, dedupes duplicate IDs, and normalizes missing times', () => {
  assert.throws(() =>
    validateBackup({
      jobs: [{ id: 'j1' }],
      records: [],
      trash: [{ text: 'missing id' }],
    })
  );

  const valid = validateBackup({
    jobs: [{ id: 'j1', customer: 'A' }, { id: 'j1', customer: 'Dup' }],
    records: [{ id: 'r1', job_id: 'j1', text: 'ok' }, { id: 'r1', job_id: 'j1', text: 'dup' }],
    trash: [{ id: 'r1', text: 'also in active' }, { id: 't1', text: 'trashed' }],
  });

  assert.equal(valid.jobs.length, 1);
  assert.equal(valid.records.length, 1);
  assert.equal(valid.records[0].time, '');
  assert.equal(valid.trash.length, 1);
  assert.equal(valid.trash[0].id, 't1');

  const merged = mergeBackup({ jobs: [], records: [], trash: [], currentJobId: null }, valid);
  assert.equal(merged.addedJobs, 1);
  assert.equal(merged.addedRecords, 1);
});

test('repo.js deletes removed/orphaned media blobs, detects same-size replacements, and diffs all fields', async () => {
  const repo = await createRepo();
  const imgA = `data:image/jpeg;base64,${Buffer.from('AAAA1111').toString('base64')}`;
  const imgB = `data:image/jpeg;base64,${Buffer.from('BBBB2222').toString('base64')}`; // exact same byte size as imgA

  // 1. Save job + record with photo
  await repo.saveSnapshot({
    jobs: [{ id: 'job-1', date: '2026-12-25', customer: 'Acme', site: 'S1', job_number: '', equipment: {} }],
    records: [
      {
        id: 'rec-1',
        job_id: 'job-1',
        source_id: 'rec-1',
        time: '2026-12-25T10:00:00Z',
        text: 'initial note',
        tags: [],
        image: imgA,
        audio: null,
      },
    ],
    trash: [],
    currentJobId: 'job-1',
    log: null,
    watermark: null,
  });

  let snap = await repo.loadSnapshot();
  assert.equal(snap.records[0].image, imgA);
  assert.ok(await repo.getMedia('med-img-rec-1'));

  // 2. Replace with same-size different photo -> must persist new bytes
  await repo.saveSnapshot({
    ...snap,
    records: [{ ...snap.records[0], image: imgB }],
  });
  snap = await repo.loadSnapshot();
  assert.equal(snap.records[0].image, imgB, 'Same-size replaced photo must persist');

  // 3. Remove photo -> must NOT resurrect after reload & media row must be deleted
  await repo.saveSnapshot({
    ...snap,
    records: [{ ...snap.records[0], image: null }],
  });
  snap = await repo.loadSnapshot();
  assert.equal(snap.records[0].image, null, 'Deleted photo must not resurrect');
  assert.equal(await repo.getMedia('med-img-rec-1'), undefined, 'Deleted media row must be purged');

  // 4. Edit org_id on job and gps/equipment_id on record -> must persist & enqueue outbox
  const outboxBefore = (await repo.peekOutbox(100)).map((o) => o.seq);
  await repo.ackOutbox(outboxBefore);

  await repo.saveSnapshot({
    ...snap,
    jobs: [{ ...snap.jobs[0], org_id: 'org-42' }],
    records: [{ ...snap.records[0], equipment_id: 'PUMP-9', gps: { lat: 1.35, lng: 103.8 } }],
  });

  snap = await repo.loadSnapshot();
  assert.equal(snap.jobs[0].org_id, 'org-42');
  assert.equal(snap.records[0].equipment_id, 'PUMP-9');
  assert.deepEqual(snap.records[0].gps, { lat: 1.35, lng: 103.8 });

  const queued = await repo.peekOutbox(100);
  assert.ok(queued.some((o) => o.entity === 'jobs' && o.entity_id === 'job-1'));
  assert.ok(queued.some((o) => o.entity === 'records' && o.entity_id === 'rec-1'));
});

test('syncEngine resolves LWW conflicts deterministically and pushes/pulls via adapter', async () => {
  assert.equal(
    resolveConflict(
      { id: '1', updated_at: '2026-12-25T10:00:00Z', device_id: 'dev-a', text: 'old' },
      { id: '1', updated_at: '2026-12-25T10:01:00Z', device_id: 'dev-b', text: 'new' }
    ).text,
    'new'
  );
  assert.equal(
    resolveConflict(
      { id: '1', updated_at: '2026-12-25T10:00:00Z', device_id: 'dev-a', text: 'a' },
      { id: '1', updated_at: '2026-12-25T10:00:00Z', device_id: 'dev-b', text: 'b' }
    ).text,
    'b'
  );

  const repo = await createRepo();
  const pushed = [];
  const adapter = {
    async isReady() {
      return true;
    },
    async pushRows(entity, rows) {
      pushed.push({ entity, count: rows.length });
    },
    async uploadMedia() {
      return 'remote/path';
    },
    async pullRows() {
      return { rows: [], cursor: null };
    },
  };

  const statuses = [];
  const engine = createSyncEngine({
    repo,
    adapter,
    onStatus: (s) => statuses.push(s),
  });
  await engine.syncOnce();
  assert.ok(pushed.length > 0);
  assert.equal(statuses.at(-1)?.state, 'idle');
});
