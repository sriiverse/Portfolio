import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Production persistence check for a Render disk.
 * DATA_DIR must be its own mount point. A directory that merely exists
 * on the container root filesystem does not pass.
 */
export function readProcMounts() {
  return readFileSync('/proc/mounts', 'utf8');
}

export function parseMountPoints(table) {
  if (typeof table !== 'string') return [];
  const points = [];
  for (const line of table.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const fields = trimmed.split(/\s+/);
    if (fields.length < 2) continue;
    points.push(normalizeMountPath(unescapeMountField(fields[1])));
  }
  return points;
}

export function verifyRenderDiskMount(dataDir, readMounts = readProcMounts) {
  if (typeof dataDir !== 'string' || !path.isAbsolute(dataDir)) {
    throw new Error('Production storage verification requires an absolute DATA_DIR.');
  }
  const expected = normalizeMountPath(dataDir);
  if (expected === path.parse(expected).root) {
    throw new Error(
      'Production storage verification failed. DATA_DIR must be a dedicated Render disk mount, not the container root.',
    );
  }
  let table;
  try {
    table = readMounts();
  } catch {
    throw new Error(
      'Production storage verification could not read the mount table. Refusing to start.',
    );
  }
  if (typeof table !== 'string' || !table.trim()) {
    throw new Error(
      'Production storage verification could not read the mount table. Refusing to start.',
    );
  }
  const mounted = parseMountPoints(table);
  if (!mounted.includes(expected)) {
    throw new Error(
      'Production storage verification failed. DATA_DIR must be the Render disk mount path. An ordinary directory is not persistent storage.',
    );
  }
}

function normalizeMountPath(value) {
  return path.resolve(value);
}

function unescapeMountField(value) {
  return value.replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(Number.parseInt(octal, 8)));
}
