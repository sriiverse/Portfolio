/**
 * Stop accepting connections, let in-flight requests finish, then close resources.
 * A second call is ignored. The timeout closes leftover connections and still
 * closes the database before exiting.
 */
export function createShutdownController({
  server,
  closeResources,
  timeoutMs,
  exit = (code) => process.exit(code),
  log = console.error,
}) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) {
    throw new Error('Shutdown timeout must be a positive integer.');
  }
  let started = false;
  let finished = false;
  let timedOut = false;

  function finish(code) {
    if (finished) return;
    finished = true;
    try {
      closeResources();
    } catch {
      /* The database may already be closed. Exit anyway. */
    }
    exit(code);
  }

  function shutdown(signal = 'shutdown') {
    if (started) return;
    started = true;
    log(JSON.stringify({ event: 'shutdown', signal }));
    const timer = setTimeout(() => {
      timedOut = true;
      try { server.closeAllConnections(); } catch { /* not listening */ }
      finish(1);
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    try { server.closeIdleConnections(); } catch { /* not listening */ }
    server.close(() => {
      clearTimeout(timer);
      finish(timedOut ? 1 : 0);
    });
  }

  return { shutdown };
}
