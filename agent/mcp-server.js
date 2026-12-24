#!/usr/bin/env node
/**
 * SiteMark Model Context Protocol (MCP) Server (stdio, JSON-RPC 2.0)
 *
 * Zero external dependencies. Works with Claude Desktop, Claude Code,
 * Cursor, Windsurf, Antigravity, and any standard MCP client.
 *
 * Usage:
 *   node agent/mcp-server.js [--data /path/to/sitemark-data.json]
 *   SITEMARK_DATA=/path/to/sitemark-data.json node agent/mcp-server.js
 */

import readline from 'node:readline';
import { AGENT_TOOLS, executeAgentTool } from '../src/lib/agentEngine.js';
import { loadFileState, resolveDataPath, saveFileState } from './store.js';

function parseDataArg(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--data' && argv[i + 1]) {
      return argv[i + 1];
    }
    if (argv[i].startsWith('--data=')) {
      return argv[i].slice('--data='.length);
    }
  }
  return null;
}

const DATA_PATH = resolveDataPath(parseDataArg(process.argv.slice(2)));

const RESOURCES = [
  {
    uri: 'sitemark://overview',
    name: 'SiteMark Overview',
    description: 'Workspace summary, active job, and pending confirmation count',
    mimeType: 'application/json',
  },
  {
    uri: 'sitemark://jobs',
    name: 'SiteMark Jobs',
    description: 'All maintenance jobs and entry counts',
    mimeType: 'application/json',
  },
  {
    uri: 'sitemark://backup',
    name: 'SiteMark Full Backup JSON',
    description: 'Complete workspace state in native sitemark-backup.json format',
    mimeType: 'application/json',
  },
];

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function sendResult(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message, data) {
  const err = { code, message };
  if (data !== undefined) err.data = data;
  send({ jsonrpc: '2.0', id, error: err });
}

function handleRequest(req) {
  const { id, method, params = {} } = req;

  // Notifications have no id and must not receive a response
  if (id === undefined || id === null) {
    return;
  }

  try {
    switch (method) {
      case 'initialize': {
        sendResult(id, {
          protocolVersion: params.protocolVersion || '2024-11-05',
          capabilities: {
            tools: {},
            resources: {},
          },
          serverInfo: {
            name: 'sitemark',
            version: '0.1.0',
          },
        });
        return;
      }

      case 'ping': {
        sendResult(id, {});
        return;
      }

      case 'tools/list': {
        sendResult(id, { tools: AGENT_TOOLS });
        return;
      }

      case 'tools/call': {
        const toolName = params.name;
        const toolArgs = params.arguments || {};
        try {
          const state = loadFileState(DATA_PATH);
          const { state: nextState, result, mutated } = executeAgentTool(
            state,
            toolName,
            toolArgs
          );
          if (mutated) {
            saveFileState(DATA_PATH, nextState);
          }
          sendResult(id, {
            content: [
              {
                type: 'text',
                text: JSON.stringify(result, null, 2),
              },
            ],
            isError: false,
          });
        } catch (err) {
          sendResult(id, {
            content: [
              {
                type: 'text',
                text: JSON.stringify({ error: err.message }),
              },
            ],
            isError: true,
          });
        }
        return;
      }

      case 'resources/list': {
        sendResult(id, { resources: RESOURCES });
        return;
      }

      case 'resources/read': {
        const uri = params.uri;
        const state = loadFileState(DATA_PATH);
        let payload;
        if (uri === 'sitemark://overview') {
          payload = executeAgentTool(state, 'get_overview').result;
        } else if (uri === 'sitemark://jobs') {
          payload = executeAgentTool(state, 'list_jobs').result;
        } else if (uri === 'sitemark://backup') {
          payload = executeAgentTool(state, 'export_backup').result;
        } else {
          sendError(id, -32602, `Unknown resource URI: ${uri}`);
          return;
        }
        sendResult(id, {
          contents: [
            {
              uri,
              mimeType: 'application/json',
              text: JSON.stringify(payload, null, 2),
            },
          ],
        });
        return;
      }

      default:
        sendError(id, -32601, `Method not found: ${method}`);
    }
  } catch (err) {
    sendError(id, -32603, err.message || 'Internal error');
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    sendError(null, -32700, `Parse error: ${err.message}`);
    return;
  }
  handleRequest(parsed);
});
