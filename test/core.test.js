import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import 'fake-indexeddb/auto';

import { MESSAGES } from '../src/lib/i18n.js';
import { generateWorkLog } from '../src/lib/extraction.js';
import { workLogToMarkdown } from '../src/lib/markdown.js';
import { validateWebhookUrl } from '../src/lib/integrations/enterpriseAdapters.js';
import { validateBackup, mergeBackup } from '../src/lib/backup.js';
import { createRepo, MAX_OUTBOX_ATTEMPTS } from '../src/lib/db/repo.js';
import { createSyncEngine, resolveConflict } from '../src/lib/sync/syncEngine.js';
import { buildWorkLogPdf } from '../src/lib/pdf/pdfReport.js';
import { workLogToCsv } from '../src/lib/worksheet.js';
import { buildWatermarkText } from '../src/lib/watermark.js';
import { executeAgentTool } from '../src/lib/agentEngine.js';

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

test('validateWebhookUrl blocks IPv4-mapped IPv6, ULA, link-local, transition ranges, multicast, and non-443 ports', () => {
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
    'https://[64:ff9b::127.0.0.1]/hook',
    'https://[64:ff9b::7f00:1]/hook',
    'https://[2001::1]/hook',
    'https://[2001:0:4136:e378::1]/hook',
    'https://[2002:7f00:1::1]/hook',
    'https://hooks.slack.com:8443/services/T/B/X',
  ];
  for (const url of blocked) {
    const res = validateWebhookUrl(url);
    assert.equal(res.ok, false, `Expected blocked SSRF URL: ${url}`);
  }
  assert.equal(validateWebhookUrl('https://hooks.slack.com/services/T/B/X').ok, true);
  assert.equal(validateWebhookUrl('https://hooks.slack.com:443/services/T/B/X').ok, true);
  assert.equal(validateWebhookUrl('https://[2606:4700:4700::1111]/hook').ok, true);
});

test('n8n workflow recipe enables rawBody and verifies HMAC fail-closed with timingSafeEqual', () => {
  const raw = fs.readFileSync(
    new URL('../integrations/n8n/sitemark-to-sheets-and-chat.json', import.meta.url),
    'utf8'
  );
  const workflow = JSON.parse(raw);
  const trigger = workflow.nodes.find((n) => n.name === 'SiteMark Webhook Trigger');
  const verifier = workflow.nodes.find((n) => n.name === 'Verify HMAC-SHA256 Signature');
  assert.equal(trigger?.parameters?.options?.rawBody, true);
  const code = verifier?.parameters?.jsCode || '';
  assert.ok(!code.includes('if (secret && sigHeader)'), 'Must fail closed when secret or header missing');
  assert.ok(code.includes('timingSafeEqual'), 'Must use timingSafeEqual');
  assert.ok(code.includes('rawBody'), 'Must verify raw body');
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

test('buildWorkLogPdf succeeds when technician notes contain unencodable emoji glyphs', async () => {
  const bytes = await buildWorkLogPdf({
    job: {
      id: 'j-emoji',
      date: '2026-12-25',
      customer: 'Acme',
      site: 'Bay 1',
      job_number: 'WO-1',
      equipment: { id: 'PUMP-01' },
    },
    records: [
      {
        id: 'r1',
        source_id: 'r1',
        time: '2026-12-25T09:00:00Z',
        text: 'Pump OK 🔧 ⚠️ ✅',
        tags: [],
      },
    ],
    log: null,
    lang: 'en',
  });
  assert.ok(bytes instanceof Uint8Array);
  assert.ok(bytes.length > 100);
});

test('backup validation sanitizes gps and CSV/watermark tolerate malformed gps without throwing', () => {
  const valid = validateBackup({
    jobs: [{ id: 'j1', customer: 'Acme' }],
    records: [
      {
        id: 'r-good',
        job_id: 'j1',
        time: '2026-12-25T10:00:00Z',
        text: 'ok',
        gps: { lat: '1.35208', lng: '103.81984' },
      },
      {
        id: 'r-bad',
        job_id: 'j1',
        time: '2026-12-25T10:05:00Z',
        text: 'bad gps',
        gps: { lat: 'bad', lng: null },
      },
    ],
  });

  assert.deepEqual(valid.records[0].gps, { lat: 1.35208, lng: 103.81984 });
  assert.equal(valid.records[1].gps, null);

  // Direct calls with raw malformed gps must never throw toFixed TypeError
  const rawBadRec = {
    id: 'r-raw',
    job_id: 'j1',
    time: '2026-12-25T10:10:00Z',
    text: 'raw bad gps',
    gps: { lat: 'x', lng: undefined },
  };
  const csv = workLogToCsv({
    job: { id: 'j1', date: '2026-12-25' },
    records: [rawBadRec],
    lang: 'en',
  });
  assert.ok(csv.includes('raw bad gps'));

  const wm = buildWatermarkText({
    record: rawBadRec,
    job: { id: 'j1', date: '2026-12-25' },
    settings: { enabled: true },
    lang: 'en',
  });
  assert.equal(typeof wm, 'string');
  assert.ok(wm.length > 0);
});

test('executeAgentTool returns cloned results so callers cannot mutate live state', () => {
  const state = {
    jobs: [{ id: 'j1', date: '2026-12-25', customer: 'Acme', site: 'S1', job_number: '', equipment: {} }],
    records: [
      { id: 'r1', job_id: 'j1', source_id: 'r1', time: '2026-12-25T10:00:00Z', text: 'original', tags: [] },
    ],
    trash: [],
    currentJobId: 'j1',
    log: null,
  };

  const out = executeAgentTool(state, 'list_entries', { job_id: 'j1' });
  assert.equal(out.mutated, false);
  out.result.entries[0].text = 'tampered';
  assert.equal(state.records[0].text, 'original');
});

test('Batch 3 (#1, #3): hard-delete tombstones purged records, propagates media remote_path, deletes remote media, and downloads pulled media', async () => {
  const repo = await createRepo();
  const clearAllOutbox = async () => {
    const ops = await repo.peekOutbox(500);
    if (ops.length) await repo.ackOutbox(ops.map((o) => o.seq));
  };
  await clearAllOutbox();

  const img = `data:image/jpeg;base64,${Buffer.from('PHOTO-BYTES-1234').toString('base64')}`;
  await repo.saveSnapshot({
    jobs: [{ id: 'job-b3-1', date: '2026-12-25', customer: 'B3', site: 'S1', job_number: '', equipment: {} }],
    records: [
      {
        id: 'rec-b3-1',
        job_id: 'job-b3-1',
        source_id: 'rec-b3-1',
        time: '2026-12-25T10:00:00Z',
        text: 'has photo',
        tags: [],
        image: img,
        audio: null,
      },
    ],
    trash: [],
    currentJobId: 'job-b3-1',
    log: null,
    watermark: null,
  });

  // Mark media uploaded -> must propagate remote_path into parent record.media and enqueue record sync
  await repo.markMediaUploaded('med-img-rec-b3-1', 'uid-1/rec-b3-1/med-img-rec-b3-1.jpg');
  const recAfterUpload = await repo.getRow('records', 'rec-b3-1');
  assert.equal(recAfterUpload.media[0].path, 'uid-1/rec-b3-1/med-img-rec-b3-1.jpg');

  // Hard-delete record -> must tombstone with purged:true (hidden from UI) and queue delete_media op
  await clearAllOutbox();
  await repo.saveSnapshot({
    jobs: [{ id: 'job-b3-1', date: '2026-12-25', customer: 'B3', site: 'S1', job_number: '', equipment: {} }],
    records: [],
    trash: [],
    currentJobId: 'job-b3-1',
    log: null,
    watermark: null,
  });

  const snap = await repo.loadSnapshot();
  assert.ok(!snap.records.some((r) => r.id === 'rec-b3-1'));
  assert.ok(!snap.trash.some((r) => r.id === 'rec-b3-1'));

  const tombstoned = await repo.getRow('records', 'rec-b3-1');
  assert.equal(tombstoned.purged, true);
  assert.ok(tombstoned.deleted_at);

  const ops = await repo.peekOutbox(100);
  assert.ok(ops.some((o) => o.entity === 'records' && o.entity_id === 'rec-b3-1'));
  assert.ok(
    ops.some(
      (o) =>
        o.entity === 'media' &&
        o.op === 'delete_media' &&
        o.remote_path === 'uid-1/rec-b3-1/med-img-rec-b3-1.jpg'
    )
  );

  // Sync engine executes deleteMedia AND downloads media blobs for pulled remote records
  const deletedRemote = [];
  const downloadedRemote = [];
  let pulledOnce = false;
  const pulledImgBlob = new Blob([Buffer.from('REMOTE-IMG')], { type: 'image/jpeg' });
  const expectedRemoteDataUrl = `data:image/jpeg;base64,${Buffer.from('REMOTE-IMG').toString('base64')}`;

  const adapter = {
    async isReady() {
      return true;
    },
    async pushRows() {},
    async deleteMedia(path) {
      deletedRemote.push(path);
    },
    async downloadMedia(path) {
      downloadedRemote.push(path);
      return pulledImgBlob;
    },
    async pullRows(entity, cursor) {
      if (entity === 'records' && !pulledOnce) {
        pulledOnce = true;
        return {
          rows: [
            {
              id: 'rec-b3-remote',
              job_id: 'job-b3-1',
              source_id: 'rec-b3-remote',
              time: '2026-12-25T11:00:00Z',
              text: 'from device B',
              tags: [],
              media: [{ id: 'med-img-rec-b3-remote', kind: 'image', path: 'uid-2/rec-b3-remote/photo.jpg' }],
              updated_at: '2026-12-25T11:00:00Z',
              deleted_at: null,
              server_updated_at: '2026-12-25T11:00:01Z',
            },
          ],
          cursor: { ts: '2026-12-25T11:00:01Z', id: 'rec-b3-remote' },
        };
      }
      return { rows: [], cursor };
    },
  };

  const engine = createSyncEngine({ repo, adapter });
  await engine.syncOnce();

  assert.deepEqual(deletedRemote, ['uid-1/rec-b3-1/med-img-rec-b3-1.jpg']);
  assert.deepEqual(downloadedRemote, ['uid-2/rec-b3-remote/photo.jpg']);

  const savedCursor = await repo.getMeta('pull_cursor:records');
  assert.deepEqual(savedCursor, { ts: '2026-12-25T11:00:01Z', id: 'rec-b3-remote' });

  const afterPull = await repo.loadSnapshot();
  const remoteRec = afterPull.records.find((r) => r.id === 'rec-b3-remote');
  assert.ok(remoteRec);
  assert.equal(remoteRec.image, expectedRemoteDataUrl);
});

test('Batch 3 (#4): poisoned outbox row is isolated and quarantined without blocking healthy rows', async () => {
  const repo = await createRepo();
  const existing = await repo.peekOutbox(500);
  if (existing.length) await repo.ackOutbox(existing.map((o) => o.seq));

  await repo.saveSnapshot({
    jobs: [
      { id: 'job-b3-1', date: '2026-12-25', customer: 'B3', site: 'S1', job_number: '', equipment: {} },
      { id: 'job-b3-good', date: '2026-12-25', customer: 'Good', site: 'S2', job_number: '', equipment: {} },
      { id: 'job-b3-bad', date: '2026-12-25', customer: 'Bad', site: 'S3', job_number: '', equipment: {} },
    ],
    records: [],
    trash: [],
    currentJobId: 'job-b3-good',
    log: null,
    watermark: null,
  });

  const pushedIds = [];
  const adapter = {
    async isReady() {
      return true;
    },
    async pushRows(entity, rows) {
      if (entity === 'jobs' && rows.some((r) => r.id === 'job-b3-bad')) {
        throw new Error('RLS violation for bad job');
      }
      for (const r of rows) pushedIds.push(r.id);
    },
    async pullRows(entity, cursor) {
      return { rows: [], cursor };
    },
  };

  let lastStatus = null;
  const engine = createSyncEngine({ repo, adapter, onStatus: (s) => (lastStatus = s) });
  await engine.syncOnce();

  assert.ok(pushedIds.includes('job-b3-good'), 'Healthy job must sync despite poisoned sibling');
  assert.equal(lastStatus?.state, 'error');

  // Bump bad op to quarantine threshold and verify peekReadyOutbox skips it
  const remaining = await repo.peekOutbox(100);
  const badOp = remaining.find((o) => o.entity_id === 'job-b3-bad');
  assert.ok(badOp);
  for (let i = badOp.attempts; i < MAX_OUTBOX_ATTEMPTS; i++) {
    await repo.bumpOutboxAttempts([badOp.seq], 'RLS violation for bad job');
  }
  assert.equal(await repo.countQuarantined(), 1);
  assert.equal((await repo.peekReadyOutbox(100)).some((o) => o.seq === badOp.seq), false);
});

test('Batch 3 (#5): deferred pending-PDF report stays out of outbox until PDF attaches', async () => {
  const repo = await createRepo();
  const existing = await repo.peekOutbox(500);
  if (existing.length) await repo.ackOutbox(existing.map((o) => o.seq));

  const rep = await repo.saveReportVersion({
    job_id: 'job-b3-1',
    org_id: null,
    log: { job_id: 'job-b3-1', confirmed_at: '2026-12-25T12:00:00Z', confirmed_by: 'Tech' },
    pdf_blob: null,
    deferSync: true,
    pdf_pending: true,
    lang: 'en',
  });

  assert.equal((await repo.peekOutbox(100)).length, 0, 'Pending PDF report must not enqueue null-PDF upload');
  const pendingPdfs = await repo.listPendingPdfReports();
  assert.ok(pendingPdfs.some((r) => r.id === rep.id));

  await repo.attachReportPdf(rep.id, new Blob(['%PDF-1.7'], { type: 'application/pdf' }), 'abc123');
  assert.equal((await repo.listPendingPdfReports()).some((r) => r.id === rep.id), false);
  const queued = await repo.peekOutbox(100);
  assert.ok(queued.some((o) => o.entity === 'reports' && o.entity_id === rep.id));
});

test('local PDF history logs draft PDFs without bumping confirmed report version or queuing outbox', async () => {
  const repo = await createRepo();
  const existing = await repo.peekOutbox(500);
  if (existing.length) await repo.ackOutbox(existing.map((o) => o.seq));

  const draft = await repo.saveLocalPdfLog({
    job_id: 'job-pdf-hist',
    job_title: '2026-12-26 · Plant B',
    filename: 'sitemark-worklog-2026-12-26.pdf',
    pdf_blob: new Blob(['%PDF-draft'], { type: 'application/pdf' }),
    entry_count: 3,
  });

  assert.equal(draft.local_only, true);
  assert.equal((await repo.peekOutbox(100)).length, 0, 'Local PDF log must not enqueue sync outbox');

  const confirmed = await repo.saveReportVersion({
    job_id: 'job-pdf-hist',
    org_id: null,
    log: { job_id: 'job-pdf-hist', job: { date: '2026-12-26' }, confirmed_at: '2026-12-26T10:00:00Z' },
    pdf_blob: new Blob(['%PDF-confirmed'], { type: 'application/pdf' }),
    sha256: 'deadbeef',
  });
  assert.equal(confirmed.version, 1, 'Local draft PDF must not increment confirmed report version');

  const history = await repo.listReports('job-pdf-hist');
  assert.equal(history.length, 2);

  await repo.deleteLocalPdfLog(draft.id);
  await repo.deleteLocalPdfLog(confirmed.id); // confirmed must remain immutable
  const afterDelete = await repo.listReports('job-pdf-hist');
  assert.equal(afterDelete.length, 1);
  assert.equal(afterDelete[0].id, confirmed.id);
});
