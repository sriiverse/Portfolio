import { createServer } from 'node:http';
import { createApp } from './app.js';
import { installBootstrapCode } from './auth.js';
import { loadRuntimeConfig } from './config.js';
import { listen } from './listen.js';
import { acquireMaintenanceLock } from './maintenanceLock.js';
import { assertNodeSqlite } from './nodeCompat.js';
import { createShutdownController } from './shutdown.js';
import { verifyRenderDiskMount } from './storageVerify.js';
import { openStore } from './store/open.js';

let maintenance;
try {
  await assertNodeSqlite();
  const config = loadRuntimeConfig(process.env);
  if (config.storageVerify === 'render-disk') {
    verifyRenderDiskMount(config.storage.dataDir);
  }
  if (config.storage.kind === 'sqlite') {
    maintenance = acquireMaintenanceLock(config.storage.dataDir, 'operate');
  }
  const store = openStore(config.storage, maintenance, 'operate');
  installBootstrapCode(store, process.env);
  const app = createApp({
    store,
    corsOrigins: config.corsOrigins,
    trustProxy: config.trustProxy,
    maxConcurrent: config.maxConcurrent,
    limits: { requestTimeoutMs: config.requestTimeoutMs },
  });
  const server = createServer((req, res) => {
    app(req, res);
  });
  const bound = await listen(server, { port: config.port, host: config.host });
  console.error(JSON.stringify({
    event: 'listening',
    host: bound.host,
    port: bound.port,
    storage: config.storage.kind,
  }));
  const { shutdown } = createShutdownController({
    server,
    closeResources() {
      try {
        store.close();
      } finally {
        maintenance?.release();
      }
    },
    timeoutMs: config.shutdownTimeoutMs,
  });
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
} catch (error) {
  try { maintenance?.release(); } catch { /* startup failed before the lock was held */ }
  console.error(error instanceof Error ? error.message : 'Startup failed.');
  process.exit(1);
}
