#!/usr/bin/env node
/**
 * SiteMark Agent-Friendly CLI
 *
 * Designed for Codex, AutoGPT, shell-capable AI agents, and automation scripts.
 * Reads/writes a native sitemark-backup.json file so data moves seamlessly
 * between AI agents and the SiteMark mobile PWA.
 */

import fs from 'node:fs';
import { AGENT_TOOLS, executeAgentTool } from '../src/lib/agentEngine.js';
import { loadFileState, resolveDataPath, saveFileState } from './store.js';

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      if (eq !== -1) {
        flags[token.slice(2, eq)] = token.slice(eq + 1);
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        if (next && !next.startsWith('--')) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

function printHelp() {
  const help = `SiteMark CLI (Agent & Automation Interface)

Usage:
  sitemark <command> [options]

Global Options:
  --data <path>          Path to SiteMark JSON data file (default: $SITEMARK_DATA or ./sitemark-data.json)

Commands:
  overview               Show workspace overview and active job status
  jobs                   List all jobs with entry counts
  create-job             Create a job (--customer --site --job-number --equipment-id --date)
  select-job <job_id>    Switch active job
  entries                List entries (--job-id <id|*>)
  add-entry <text>       Add a work log entry (--job-id --tags "零件,故障" --equipment-id)
  generate               Run local deterministic extraction on current or --job-id job
  resolve                Resolve a needs_confirmation item (--target-id|--index --action edit|confirm_unknown|delete --unit --qty --model)
  confirm                Confirm the generated work log (--by "Name")
  export-md              Export Markdown (--target obsidian|notion --lang en|zh --out file.md)
  export-csv             Export Worksheet CSV (--mode entries|items --lang en|zh --out file.csv)
  import-backup <file>   Import a PWA sitemark-backup.json (--mode merge|replace)
  export-backup          Output full native sitemark-backup.json (--out file.json)
  call <tool> [json]     Invoke any engine tool directly with a JSON payload
  tools                  Print OpenAI/MCP-compatible JSON tool schemas
`;
  process.stdout.write(help);
}

function runTool(dataPath, toolName, args) {
  const state = loadFileState(dataPath);
  const { state: nextState, result, mutated } = executeAgentTool(state, toolName, args);
  if (mutated) {
    saveFileState(dataPath, nextState);
  }
  return result;
}

function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const cmd = positional[0];

  if (!cmd || cmd === 'help' || flags.help) {
    printHelp();
    return;
  }

  const dataPath = resolveDataPath(flags.data);

  if (cmd === 'tools') {
    process.stdout.write(JSON.stringify(AGENT_TOOLS, null, 2) + '\n');
    return;
  }

  if (cmd === 'call') {
    const toolName = positional[1];
    if (!toolName) {
      throw new Error('Usage: sitemark call <tool_name> [json_args]');
    }
    const rawJson = positional[2] || '{}';
    const parsedArgs = JSON.parse(rawJson);
    const result = runTool(dataPath, toolName, parsedArgs);
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return;
  }

  let result;
  switch (cmd) {
    case 'overview':
      result = runTool(dataPath, 'get_overview', {});
      break;
    case 'jobs':
      result = runTool(dataPath, 'list_jobs', {});
      break;
    case 'create-job':
      result = runTool(dataPath, 'create_job', {
        date: flags.date,
        customer: flags.customer,
        site: flags.site,
        job_number: flags['job-number'] ?? flags.job_number,
        equipment_id: flags['equipment-id'] ?? flags.equipment_id,
        brand: flags.brand,
        model: flags.model,
        serial: flags.serial,
      });
      break;
    case 'select-job':
      result = runTool(dataPath, 'select_job', {
        job_id: positional[1] || flags['job-id'] || flags.job_id,
      });
      break;
    case 'entries':
      result = runTool(dataPath, 'list_entries', {
        job_id: flags['job-id'] || flags.job_id,
      });
      break;
    case 'add-entry': {
      const text = positional.slice(1).join(' ') || flags.text;
      const tags = flags.tags
        ? String(flags.tags)
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
      result = runTool(dataPath, 'add_entry', {
        job_id: flags['job-id'] || flags.job_id,
        text,
        tags,
        equipment_id: flags['equipment-id'] ?? flags.equipment_id,
      });
      break;
    }
    case 'generate':
      result = runTool(dataPath, 'generate_work_log', {
        job_id: flags['job-id'] || flags.job_id,
      });
      break;
    case 'resolve':
      result = runTool(dataPath, 'resolve_confirmation', {
        target_id: flags['target-id'] || flags.target_id,
        index: flags.index !== undefined ? Number(flags.index) : undefined,
        action: flags.action,
        unit: flags.unit,
        qty: flags.qty !== undefined ? Number(flags.qty) : undefined,
        model: flags.model,
      });
      break;
    case 'confirm':
      result = runTool(dataPath, 'confirm_work_log', {
        confirmed_by: flags.by || flags.confirmed_by || 'AI Agent',
      });
      break;
    case 'export-md': {
      result = runTool(dataPath, 'export_markdown', {
        job_id: flags['job-id'] || flags.job_id,
        target: flags.target || 'obsidian',
        lang: flags.lang || 'en',
      });
      if (flags.out) {
        fs.writeFileSync(flags.out, result.markdown, 'utf8');
        process.stdout.write(
          JSON.stringify({ written: flags.out, target: result.target, lang: result.lang }, null, 2) +
            '\n'
        );
        return;
      }
      if (flags.raw) {
        process.stdout.write(result.markdown + '\n');
        return;
      }
      break;
    }
    case 'export-csv': {
      result = runTool(dataPath, 'export_csv', {
        job_id: flags['job-id'] || flags.job_id,
        mode: flags.mode || 'entries',
        lang: flags.lang || 'en',
      });
      if (flags.out) {
        fs.writeFileSync(flags.out, result.csv, 'utf8');
        process.stdout.write(
          JSON.stringify({ written: flags.out, mode: result.mode, lang: result.lang }, null, 2) +
            '\n'
        );
        return;
      }
      if (flags.raw) {
        process.stdout.write(result.csv);
        return;
      }
      break;
    }
    case 'import-backup': {
      const file = positional[1] || flags.file;
      if (!file) throw new Error('Usage: sitemark import-backup <file.json> [--mode merge|replace]');
      const backup = JSON.parse(fs.readFileSync(file, 'utf8'));
      result = runTool(dataPath, 'import_backup', {
        backup,
        mode: flags.mode || 'merge',
        lang: flags.lang || 'en',
      });
      break;
    }
    case 'export-backup': {
      result = runTool(dataPath, 'export_backup', {});
      if (flags.out) {
        fs.writeFileSync(flags.out, JSON.stringify(result, null, 2) + '\n', 'utf8');
        process.stdout.write(JSON.stringify({ written: flags.out }, null, 2) + '\n');
        return;
      }
      break;
    }
    default:
      throw new Error(`Unknown command: ${cmd}. Run "sitemark --help" for usage.`);
  }

  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}

try {
  main();
} catch (err) {
  process.stderr.write(JSON.stringify({ error: err.message }) + '\n');
  process.exit(1);
}
