/** Caps in-flight generateResponse calls. Callers that cannot get a slot are rejected. */
export function createConcurrencyGate(max) {
  let active = 0;
  return {
    tryAcquire() {
      if (active >= max) return null;
      active += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        active -= 1;
      };
    },
    active() {
      return active;
    },
  };
}

/**
 * One generation at a time per session id.
 * The returned function runs after earlier work for that id has released.
 */
export function createSessionLocks() {
  const tails = new Map();
  return function lock(sessionId) {
    const previous = tails.get(sessionId) || Promise.resolve();
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    tails.set(sessionId, tail);
    tail.finally(() => {
      if (tails.get(sessionId) === tail) tails.delete(sessionId);
    });
    return previous.then(() => release);
  };
}
