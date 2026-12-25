import { generateWorkLog } from './extraction.js';
import { workLogToMarkdown } from './markdown.js';
import { workLogToCsv } from './worksheet.js';
import { mergeBackup, replaceWithBackup, validateBackup } from './backup.js';
import { localDate, makeId } from './format.js';

export function createEmptyState() {
  return {
    jobs: [],
    records: [],
    trash: [],
    log: null,
    currentJobId: null,
    watermark: null,
  };
}

export function normalizeState(raw) {
  const base = createEmptyState();
  if (!raw || typeof raw !== 'object') return base;
  return {
    jobs: Array.isArray(raw.jobs) ? raw.jobs : [],
    records: Array.isArray(raw.records) ? raw.records : [],
    trash: Array.isArray(raw.trash) ? raw.trash : [],
    log: raw.log && typeof raw.log === 'object' ? raw.log : null,
    currentJobId:
      typeof raw.currentJobId === 'string'
        ? raw.currentJobId
        : raw.settings?.currentJobId || null,
    watermark: raw.watermark ?? raw.settings?.watermark ?? null,
  };
}

export function toBackupPayload(state) {
  return {
    jobs: state.jobs,
    records: state.records,
    trash: state.trash || [],
    log: state.log || null,
    settings: {
      watermark: state.watermark || null,
      currentJobId: state.currentJobId || null,
    },
  };
}

/**
 * Canonical tool definitions shared across MCP, CLI, OpenAI/AutoGPT schemas,
 * and the live browser bridge (`window.SiteMarkAgent`).
 */
export const AGENT_TOOLS = [
  {
    name: 'get_overview',
    description:
      'Get high-level SiteMark workspace status: job count, entry count, trash count, current active job, and whether a generated/confirmed work log exists.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'list_jobs',
    description: 'List all maintenance jobs/projects with entry counts.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'create_job',
    description:
      'Create a new maintenance job/project and optionally select it as the current job.',
    inputSchema: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'YYYY-MM-DD (defaults to today)' },
        customer: { type: 'string', description: 'Customer or organization name' },
        site: { type: 'string', description: 'Site, plant, or line location' },
        job_number: { type: 'string', description: 'Work order or job reference number' },
        equipment_id: { type: 'string', description: 'Equipment or asset ID (e.g. PUMP-01)' },
        brand: { type: 'string', description: 'Equipment brand' },
        model: { type: 'string', description: 'Equipment model' },
        serial: { type: 'string', description: 'Equipment serial number' },
        select: {
          type: 'boolean',
          description: 'Set as current active job (default true)',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'update_job',
    description: 'Update metadata of an existing job (defaults to current job).',
    inputSchema: {
      type: 'object',
      properties: {
        job_id: { type: 'string', description: 'Target job ID (defaults to current job)' },
        date: { type: 'string' },
        customer: { type: 'string' },
        site: { type: 'string' },
        job_number: { type: 'string' },
        equipment_id: { type: 'string' },
        brand: { type: 'string' },
        model: { type: 'string' },
        serial: { type: 'string' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'select_job',
    description: 'Switch the active current job by ID.',
    inputSchema: {
      type: 'object',
      properties: {
        job_id: { type: 'string', description: 'Job ID to select' },
      },
      required: ['job_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'delete_job',
    description: 'Delete a job and move its entries into the recycle bin.',
    inputSchema: {
      type: 'object',
      properties: {
        job_id: { type: 'string', description: 'Job ID to delete' },
      },
      required: ['job_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_entries',
    description: 'List work log entries for a specific job (or current job if omitted).',
    inputSchema: {
      type: 'object',
      properties: {
        job_id: {
          type: 'string',
          description: 'Job ID (defaults to current job; pass "*" for all jobs)',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'add_entry',
    description:
      'Add a new work log entry (note/transcript, tags, optional timestamp or GPS) to a job. Automatically creates a job if none exists.',
    inputSchema: {
      type: 'object',
      properties: {
        job_id: { type: 'string', description: 'Target job ID (defaults to current job)' },
        text: { type: 'string', description: 'Raw field observation or maintenance note' },
        tags: {
          type: 'array',
          items: { type: 'string' },
          description: 'Tags such as 维修前, 维修后, 故障, 零件, 读数',
        },
        equipment_id: { type: 'string', description: 'Override equipment ID for this entry' },
        time: { type: 'string', description: 'ISO 8601 timestamp (defaults to now)' },
        gps: {
          type: 'object',
          properties: {
            lat: { type: 'number' },
            lng: { type: 'number' },
          },
        },
      },
      required: ['text'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_entry',
    description:
      'Update an existing work log entry. Preserves source_id and clears stale generated log.',
    inputSchema: {
      type: 'object',
      properties: {
        record_id: { type: 'string', description: 'Record ID to edit' },
        text: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
        ai_refined_text: {
          type: 'string',
          description:
            'Optional AI-organized summary for this entry without overwriting raw text',
        },
      },
      required: ['record_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'delete_entry',
    description: 'Soft-delete a work log entry (moves it to the recycle bin).',
    inputSchema: {
      type: 'object',
      properties: {
        record_id: { type: 'string', description: 'Record ID to delete' },
      },
      required: ['record_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'restore_entry',
    description: 'Restore a deleted entry from the recycle bin.',
    inputSchema: {
      type: 'object',
      properties: {
        record_id: { type: 'string', description: 'Trashed record ID to restore' },
      },
      required: ['record_id'],
      additionalProperties: false,
    },
  },
  {
    name: 'generate_work_log',
    description:
      'Run deterministic local extraction on all entries for a job to produce structured readings, parts_used, open_issues, follow_ups, safety, and needs_confirmation items with source_ids.',
    inputSchema: {
      type: 'object',
      properties: {
        job_id: { type: 'string', description: 'Job ID (defaults to current job)' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'resolve_confirmation',
    description:
      'Resolve an item in log.needs_confirmation (e.g., supply missing unit or part quantity, mark unknown as acknowledged, or delete false positive). Records an audit trail entry.',
    inputSchema: {
      type: 'object',
      properties: {
        target_id: {
          type: 'string',
          description: 'target_id of the needs_confirmation item (preferred)',
        },
        index: {
          type: 'integer',
          description: '0-based index in needs_confirmation (fallback if target_id omitted)',
        },
        action: {
          type: 'string',
          enum: ['edit', 'confirm_unknown', 'delete'],
          description: 'Resolution action',
        },
        unit: { type: 'string', description: 'Unit value when editing a reading' },
        qty: { type: 'number', description: 'Quantity when editing a part' },
        model: { type: 'string', description: 'Optional model when editing a part' },
      },
      required: ['action'],
      additionalProperties: false,
    },
  },
  {
    name: 'confirm_work_log',
    description:
      'Confirm and sign off the generated work log. Fails if any needs_confirmation items remain unresolved.',
    inputSchema: {
      type: 'object',
      properties: {
        confirmed_by: {
          type: 'string',
          description: 'Name or identifier of the person/agent confirming the log',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'export_markdown',
    description:
      'Export a job work log to clean Obsidian (with YAML frontmatter) or Notion Markdown.',
    inputSchema: {
      type: 'object',
      properties: {
        job_id: { type: 'string', description: 'Job ID (defaults to current job)' },
        target: {
          type: 'string',
          enum: ['obsidian', 'notion'],
          description: 'Markdown flavor (default obsidian)',
        },
        lang: {
          type: 'string',
          enum: ['en', 'zh'],
          description: 'Output language (default en)',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'export_csv',
    description:
      'Export a job work log as an Excel/Google Sheets/Smartsheet-compatible UTF-8 BOM CSV (entries grain or items punch-list grain) with CWE-1236 formula-injection protection.',
    inputSchema: {
      type: 'object',
      properties: {
        job_id: { type: 'string', description: 'Job ID (defaults to current job)' },
        mode: {
          type: 'string',
          enum: ['entries', 'items'],
          description: 'entries (1 row per work log entry, default) or items (punch list / readings / parts)',
        },
        lang: {
          type: 'string',
          enum: ['en', 'zh'],
          description: 'Output language (default en)',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'import_backup',
    description:
      'Validate and import a SiteMark backup JSON object using merge (skip duplicate IDs) or replace mode.',
    inputSchema: {
      type: 'object',
      properties: {
        backup: {
          type: 'object',
          description: 'SiteMark backup JSON object containing jobs and records arrays',
        },
        mode: {
          type: 'string',
          enum: ['merge', 'replace'],
          description: 'merge (default) or replace',
        },
        lang: { type: 'string', enum: ['en', 'zh'] },
      },
      required: ['backup'],
      additionalProperties: false,
    },
  },
  {
    name: 'export_backup',
    description:
      'Export the full SiteMark workspace state in native sitemark-backup.json format for PWA Backup & Restore.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
];

function resolveJob(state, jobId) {
  const id = jobId || state.currentJobId;
  if (!id) return null;
  return state.jobs.find((j) => j.id === id) || null;
}

/**
 * Execute any SiteMark agent tool against an immutable state snapshot.
 * Returns `{ state: nextState, result, mutated: boolean }`.
 */
export function executeAgentTool(rawState, toolName, args = {}) {
  const out = executeAgentToolInner(rawState, toolName, args);
  return {
    state: out.state,
    mutated: out.mutated,
    result: out.result === undefined ? undefined : structuredClone(out.result),
  };
}

function executeAgentToolInner(rawState, toolName, args = {}) {
  const state = normalizeState(rawState);
  const input = args && typeof args === 'object' ? args : {};

  switch (toolName) {
    case 'get_overview': {
      const currentJob = resolveJob(state);
      const currentEntries = currentJob
        ? state.records.filter((r) => r.job_id === currentJob.id).length
        : 0;
      return {
        state,
        mutated: false,
        result: {
          jobs_count: state.jobs.length,
          entries_count: state.records.length,
          trash_count: state.trash.length,
          current_job_id: currentJob?.id || null,
          current_job: currentJob,
          current_job_entries_count: currentEntries,
          has_log: Boolean(state.log),
          log_job_id: state.log?.job_id || null,
          log_confirmed: Boolean(state.log?.confirmed_at),
          pending_confirmations: state.log?.needs_confirmation?.length || 0,
        },
      };
    }

    case 'list_jobs': {
      const counts = new Map();
      for (const r of state.records) {
        counts.set(r.job_id, (counts.get(r.job_id) || 0) + 1);
      }
      return {
        state,
        mutated: false,
        result: {
          current_job_id: state.currentJobId,
          jobs: state.jobs.map((j) => ({
            ...j,
            entry_count: counts.get(j.id) || 0,
            is_current: j.id === state.currentJobId,
          })),
        },
      };
    }

    case 'create_job': {
      const now = new Date().toISOString();
      const job = {
        id: makeId(),
        date: String(input.date || localDate()).trim(),
        created: now,
        updated_at: now,
        deleted_at: null,
        customer: String(input.customer || '').trim(),
        site: String(input.site || '').trim(),
        job_number: String(input.job_number || '').trim(),
        equipment: {
          id: String(input.equipment_id || '').trim(),
          brand: String(input.brand || '').trim(),
          model: String(input.model || '').trim(),
          serial: String(input.serial || '').trim(),
        },
      };
      const select = input.select !== false;
      const nextState = {
        ...state,
        jobs: [...state.jobs, job],
        currentJobId: select ? job.id : state.currentJobId,
        log: select ? null : state.log,
      };
      return { state: nextState, mutated: true, result: { job } };
    }

    case 'update_job': {
      const job = resolveJob(state, input.job_id);
      if (!job) {
        throw new Error('Job not found. Specify a valid job_id or create a job first.');
      }
      const updated = {
        ...job,
        date: input.date !== undefined ? String(input.date).trim() : job.date,
        customer:
          input.customer !== undefined ? String(input.customer).trim() : job.customer,
        site: input.site !== undefined ? String(input.site).trim() : job.site,
        job_number:
          input.job_number !== undefined
            ? String(input.job_number).trim()
            : job.job_number,
        equipment: {
          ...job.equipment,
          id:
            input.equipment_id !== undefined
              ? String(input.equipment_id).trim()
              : job.equipment?.id || '',
          brand:
            input.brand !== undefined
              ? String(input.brand).trim()
              : job.equipment?.brand || '',
          model:
            input.model !== undefined
              ? String(input.model).trim()
              : job.equipment?.model || '',
          serial:
            input.serial !== undefined
              ? String(input.serial).trim()
              : job.equipment?.serial || '',
        },
      };
      const nextState = {
        ...state,
        jobs: state.jobs.map((j) => (j.id === updated.id ? updated : j)),
        log: state.log?.job_id === updated.id ? null : state.log,
      };
      return { state: nextState, mutated: true, result: { job: updated } };
    }

    case 'select_job': {
      const job = state.jobs.find((j) => j.id === input.job_id);
      if (!job) {
        throw new Error(`Job not found: ${input.job_id}`);
      }
      const nextState = {
        ...state,
        currentJobId: job.id,
        log: state.log?.job_id === job.id ? state.log : null,
      };
      return { state: nextState, mutated: true, result: { current_job: job } };
    }

    case 'delete_job': {
      const job = state.jobs.find((j) => j.id === input.job_id);
      if (!job) {
        throw new Error(`Job not found: ${input.job_id}`);
      }
      const now = new Date().toISOString();
      const removedRecords = state.records
        .filter((r) => r.job_id === job.id)
        .map((r) => ({ ...r, deleted_at: now }));
      const remainingJobs = state.jobs.filter((j) => j.id !== job.id);
      const remainingRecords = state.records.filter((r) => r.job_id !== job.id);
      const nextJobId =
        state.currentJobId === job.id
          ? remainingJobs[0]?.id || null
          : state.currentJobId;
      const nextState = {
        ...state,
        jobs: remainingJobs,
        records: remainingRecords,
        trash: [...removedRecords, ...state.trash],
        currentJobId: nextJobId,
        log: state.log?.job_id === job.id ? null : state.log,
      };
      return {
        state: nextState,
        mutated: true,
        result: {
          deleted_job_id: job.id,
          trashed_entries: removedRecords.length,
          current_job_id: nextJobId,
        },
      };
    }

    case 'list_entries': {
      if (input.job_id === '*') {
        return {
          state,
          mutated: false,
          result: { entries: state.records },
        };
      }
      const job = resolveJob(state, input.job_id);
      if (!job) {
        return { state, mutated: false, result: { job_id: null, entries: [] } };
      }
      const entries = state.records
        .filter((r) => r.job_id === job.id)
        .sort((a, b) => (a.time || '').localeCompare(b.time || ''));
      return {
        state,
        mutated: false,
        result: { job_id: job.id, entries },
      };
    }

    case 'add_entry': {
      const text = String(input.text ?? '');
      if (!text.trim()) {
        throw new Error('text is required and cannot be empty');
      }
      let job =
        resolveJob(state, input.job_id) ||
        state.jobs.find((j) => j.date === localDate()) ||
        null;
      let jobs = state.jobs;
      if (!job) {
        job = {
          id: makeId(),
          date: localDate(),
          created: new Date().toISOString(),
          customer: '',
          site: '',
          job_number: '',
          equipment: { id: '', brand: '', model: '', serial: '' },
        };
        jobs = [...jobs, job];
      }
      const equipmentId =
        input.equipment_id !== undefined
          ? String(input.equipment_id).trim()
          : job.equipment?.id || '';
      const now = new Date().toISOString();
      const record = {
        id: makeId(),
        source_id: `src-${makeId()}`,
        job_id: job.id,
        customer: job.customer,
        site: job.site,
        equipment_id: equipmentId,
        equipment: { ...job.equipment, id: equipmentId },
        time: input.time || now,
        updated_at: now,
        deleted_at: null,
        text,
        image: null,
        audio: null,
        media: [],
        gps: input.gps || null,
        tags: Array.isArray(input.tags) ? input.tags.map(String) : [],
        ai_status: 'local',
      };
      const nextState = {
        ...state,
        jobs,
        records: [...state.records, record],
        currentJobId: job.id,
        log: null,
      };
      return { state: nextState, mutated: true, result: { entry: record } };
    }

    case 'update_entry': {
      const existing = state.records.find((r) => r.id === input.record_id);
      if (!existing) {
        throw new Error(`Entry not found: ${input.record_id}`);
      }
      const nextText = input.text !== undefined ? String(input.text) : existing.text;
      const updated = {
        ...existing,
        text: nextText,
        updated_at: new Date().toISOString(),
        tags: Array.isArray(input.tags) ? input.tags.map(String) : existing.tags,
        ai_refined_text:
          input.ai_refined_text !== undefined
            ? String(input.ai_refined_text)
            : nextText === existing.text
              ? existing.ai_refined_text || null
              : null,
        ai_status:
          input.ai_refined_text !== undefined ? 'refined' : existing.ai_status || 'local',
      };
      const nextState = {
        ...state,
        records: state.records.map((r) => (r.id === updated.id ? updated : r)),
        log: state.log?.job_id === updated.job_id ? null : state.log,
      };
      return { state: nextState, mutated: true, result: { entry: updated } };
    }

    case 'delete_entry': {
      const existing = state.records.find((r) => r.id === input.record_id);
      if (!existing) {
        throw new Error(`Entry not found: ${input.record_id}`);
      }
      const trashed = { ...existing, deleted_at: new Date().toISOString() };
      const nextState = {
        ...state,
        records: state.records.filter((r) => r.id !== existing.id),
        trash: [trashed, ...state.trash],
        log: state.log?.job_id === existing.job_id ? null : state.log,
      };
      return { state: nextState, mutated: true, result: { trashed_entry: trashed } };
    }

    case 'restore_entry': {
      const item = state.trash.find((r) => r.id === input.record_id);
      if (!item) {
        throw new Error(`Trashed entry not found: ${input.record_id}`);
      }
      const { deleted_at, ...restored } = item;
      let jobs = state.jobs;
      let currentJobId = state.currentJobId;
      if (!jobs.some((j) => j.id === restored.job_id)) {
        const recreatedJob = {
          id: restored.job_id || makeId(),
          date: localDate(restored.time),
          created: new Date().toISOString(),
          customer: restored.customer || '',
          site: restored.site || '',
          job_number: '',
          equipment: restored.equipment || {
            id: restored.equipment_id || '',
            brand: '',
            model: '',
            serial: '',
          },
        };
        restored.job_id = recreatedJob.id;
        jobs = [...jobs, recreatedJob];
        if (!currentJobId) currentJobId = recreatedJob.id;
      }
      const nextState = {
        ...state,
        jobs,
        records: [...state.records, restored],
        trash: state.trash.filter((r) => r.id !== item.id),
        currentJobId,
        log: null,
      };
      return { state: nextState, mutated: true, result: { restored_entry: restored } };
    }

    case 'generate_work_log': {
      const job = resolveJob(state, input.job_id);
      if (!job) {
        throw new Error('No job selected or found. Create or select a job first.');
      }
      const jobRecords = state.records.filter((r) => r.job_id === job.id);
      const log = generateWorkLog(jobRecords);
      log.job_id = job.id;
      log.job = { ...job, equipment: { ...job.equipment } };
      const nextState = { ...state, currentJobId: job.id, log };
      return { state: nextState, mutated: true, result: { log } };
    }

    case 'resolve_confirmation': {
      if (!state.log) {
        throw new Error('No generated work log found. Run generate_work_log first.');
      }
      const nextLog = structuredClone(state.log);
      const idx =
        input.target_id !== undefined
          ? nextLog.needs_confirmation.findIndex((x) => x.target_id === input.target_id)
          : input.index;

      if (typeof idx !== 'number' || idx < 0 || idx >= nextLog.needs_confirmation.length) {
        throw new Error('Confirmation item not found by target_id or index.');
      }

      const item = nextLog.needs_confirmation[idx];
      const values = nextLog.equipment.flatMap((e) => e[item.field] || []);
      const target =
        values.find((x) => x.entry_id === item.target_id) ||
        (!item.target_id
          ? values.find((x) => item.source_ids?.some((s) => x.source_ids.includes(s)))
          : null);

      if (input.action === 'delete') {
        for (const e of nextLog.equipment) {
          e[item.field] = (e[item.field] || []).filter((x) => x !== target);
        }
      } else if (input.action === 'edit' && target) {
        if (item.field === 'readings') {
          if (!input.unit) {
            throw new Error('unit is required when action="edit" on a reading.');
          }
          target.unit = String(input.unit).trim();
          target.status = 'ok';
        } else {
          if (typeof input.qty !== 'number' || Number.isNaN(input.qty)) {
            throw new Error('numeric qty is required when action="edit" on a part.');
          }
          target.qty = input.qty;
          if (input.model !== undefined) {
            target.model = input.model ? String(input.model).trim() : null;
          }
          target.quantity_basis = 'technician_confirmed';
          delete target.quantity_note;
          delete target.quantity_note_key;
        }
      } else if (input.action === 'confirm_unknown' && target) {
        target.status = 'confirmed';
        target.confirmed_unknown = true;
      } else {
        throw new Error(`Unsupported action or missing target: ${input.action}`);
      }

      nextLog.needs_confirmation.splice(idx, 1);
      nextLog.audit = nextLog.audit || [];
      nextLog.audit.push({
        action: input.action,
        time: new Date().toISOString(),
        item: item.text,
        target_id: item.target_id,
      });
      delete nextLog.confirmed_at;

      const nextState = { ...state, log: nextLog };
      return {
        state: nextState,
        mutated: true,
        result: {
          resolved: item,
          remaining_confirmations: nextLog.needs_confirmation.length,
          log: nextLog,
        },
      };
    }

    case 'confirm_work_log': {
      if (!state.log) {
        throw new Error('No generated work log found. Run generate_work_log first.');
      }
      if (state.log.needs_confirmation?.length) {
        throw new Error(
          `Cannot confirm work log while ${state.log.needs_confirmation.length} item(s) still require confirmation.`
        );
      }
      const nextLog = {
        ...state.log,
        confirmed_at: new Date().toISOString(),
        confirmed_by: String(input.confirmed_by || 'AI Agent').trim(),
      };
      const nextState = { ...state, log: nextLog };
      return { state: nextState, mutated: true, result: { log: nextLog } };
    }

    case 'export_markdown': {
      const job = resolveJob(state, input.job_id);
      if (!job) {
        throw new Error('No job selected or found.');
      }
      const jobRecords = state.records.filter((r) => r.job_id === job.id);
      const log = state.log?.job_id === job.id ? state.log : generateWorkLog(jobRecords);
      const target = input.target === 'notion' ? 'notion' : 'obsidian';
      const lang = input.lang === 'zh' ? 'zh' : 'en';
      const markdown = workLogToMarkdown({
        job,
        records: jobRecords,
        log,
        target,
        lang,
      });
      return {
        state,
        mutated: false,
        result: {
          job_id: job.id,
          target,
          lang,
          markdown,
        },
      };
    }

    case 'export_csv': {
      const job = resolveJob(state, input.job_id);
      if (!job) {
        throw new Error('No job selected or found.');
      }
      const jobRecords = state.records.filter((r) => r.job_id === job.id);
      const log = state.log?.job_id === job.id ? state.log : generateWorkLog(jobRecords);
      const mode = input.mode === 'items' ? 'items' : 'entries';
      const lang = input.lang === 'zh' ? 'zh' : 'en';
      const csv = workLogToCsv({
        job,
        records: jobRecords,
        log,
        mode,
        lang,
      });
      return {
        state,
        mutated: false,
        result: {
          job_id: job.id,
          mode,
          lang,
          csv,
        },
      };
    }

    case 'import_backup': {
      const lang = input.lang === 'zh' ? 'zh' : 'en';
      const validated = validateBackup(input.backup, lang);
      const mode = input.mode === 'replace' ? 'replace' : 'merge';
      const outcome =
        mode === 'replace'
          ? replaceWithBackup(validated)
          : mergeBackup(state, validated);
      return {
        state: outcome.state,
        mutated: true,
        result: {
          mode,
          added_jobs: outcome.addedJobs,
          added_records: outcome.addedRecords,
          skipped_jobs: outcome.skippedJobs,
          skipped_records: outcome.skippedRecords,
        },
      };
    }

    case 'export_backup': {
      return {
        state,
        mutated: false,
        result: toBackupPayload(state),
      };
    }

    default:
      throw new Error(`Unknown SiteMark tool: ${toolName}`);
  }
}
