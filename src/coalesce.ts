// Keeps the number of `ledger` processes under control.
//
// Every ledger CLI run parses the whole file; on a large ledger that is several
// seconds and >2 GB of RAM per process. Several features re-run ledger whenever
// the file changes (diagnostics, the balance report, the reconcile view), and an
// external tool rewriting the file many times in a row used to fan out into
// dozens of concurrent processes and exhaust memory.

/**
 * Runs an async task with at most one execution in flight. Requests that arrive
 * while it is running are merged into a single follow-up run, so a burst of N
 * triggers costs at most two executions and the result always reflects the
 * latest trigger.
 */
export class CoalescingTask {
  private current: Promise<void> | undefined;
  private next: Promise<void> | undefined;

  constructor(private readonly task: () => Promise<void>) {}

  request(): Promise<void> {
    if (!this.current) {
      this.current = this.task().finally(() => {
        this.current = undefined;
      });
      return this.current;
    }
    if (!this.next) {
      // Chain exactly one rerun after the current run settles (success or failure).
      this.next = this.current
        .catch(() => undefined)
        .then(() => {
          this.next = undefined;
          return this.request();
        });
    }
    return this.next;
  }
}

/** Limits how many callbacks run concurrently; the rest wait in FIFO order. */
export class ConcurrencyGate {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(readonly limit: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active < this.limit) {
      this.active++;
    } else {
      await new Promise<void>((resolve) => this.waiters.push(resolve));
      // The releasing caller handed its slot to us; `active` already counts it.
    }
    try {
      return await fn();
    } finally {
      const next = this.waiters.shift();
      if (next) {
        next();
      } else {
        this.active--;
      }
    }
  }
}

/** Shared gate for every spawn of the ledger binary in this extension. */
export const ledgerProcessGate = new ConcurrencyGate(2);
