import fs from 'node:fs';
import path from 'node:path';
import {
  createEmptyState,
  normalizeState,
  toBackupPayload,
} from '../src/lib/agentEngine.js';

export function resolveDataPath(explicitPath) {
  const raw =
    explicitPath ||
    process.env.SITEMARK_DATA ||
    path.resolve(process.cwd(), 'sitemark-data.json');
  return path.resolve(raw);
}

export function loadFileState(filePath) {
  if (!fs.existsSync(filePath)) {
    return createEmptyState();
  }
  const text = fs.readFileSync(filePath, 'utf8').trim();
  if (!text) return createEmptyState();
  const parsed = JSON.parse(text);
  return normalizeState(parsed);
}

export function saveFileState(filePath, state) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const payload = JSON.stringify(toBackupPayload(state), null, 2) + '\n';
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, payload, 'utf8');
  fs.renameSync(tmpPath, filePath);
}
