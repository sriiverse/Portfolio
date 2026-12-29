/**
 * The session store uses the built-in node:sqlite module.
 * DatabaseSync is available in Node.js 22.13 and newer.
 */

export function nodeVersionOk(version = process.versions.node) {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(String(version));
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  if (major > 22) return true;
  if (major < 22) return false;
  return minor >= 13;
}

export async function assertNodeSqlite() {
  if (!nodeVersionOk()) {
    throw new Error(
      `Node.js 22.13 or newer is required for node:sqlite. Current version is ${process.versions.node}.`,
    );
  }
  const sqlite = await import('node:sqlite');
  if (typeof sqlite.DatabaseSync !== 'function') {
    throw new Error('node:sqlite DatabaseSync is unavailable. Node.js 22.13 or newer is required.');
  }
  const probe = new sqlite.DatabaseSync(':memory:');
  probe.exec('CREATE TABLE node_compat_check (ok INTEGER)');
  probe.close();
  return process.versions.node;
}
