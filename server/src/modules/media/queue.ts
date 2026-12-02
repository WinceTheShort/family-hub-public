/**
 * Runs jobs a few at a time, in the order they were asked for.
 *
 * - Asking for a `key` that's already waiting or running shares that job.
 * - A waiting job is dropped if everyone who asked for it has given up, as their
 *   signals tell. It then answers undefined. A job that has started finishes.
 */
export function createQueue<T>(limit: number) {
  interface Job {
    key: string;
    run: () => Promise<T>;
    signals: AbortSignal[];
    result: Promise<T | undefined>;
    resolve: (value: T | undefined) => void;
    reject: (reason: unknown) => void;
  }

  /** Every job that's waiting or running. */
  const jobs = new Map<string, Job>();
  const waiting: Job[] = [];
  let running = 0;

  function startNext() {
    while (running < limit) {
      const job = waiting.shift();
      if (!job) return;
      if (job.signals.every((signal) => signal.aborted)) {
        jobs.delete(job.key);
        job.resolve(undefined);
        continue;
      }
      running++;
      // Through `then`, so that a job that throws at once only fails itself.
      void Promise.resolve()
        .then(job.run)
        .then(job.resolve, job.reject)
        .finally(() => {
          running--;
          jobs.delete(job.key);
          startNext();
        });
    }
  }

  return function enqueue(
    key: string,
    signal: AbortSignal,
    run: () => Promise<T>,
  ): Promise<T | undefined> {
    const same = jobs.get(key);
    if (same) {
      same.signals.push(signal);
      return same.result;
    }

    const job = { key, run, signals: [signal] } as unknown as Job;
    job.result = new Promise((resolve, reject) => {
      job.resolve = resolve;
      job.reject = reject;
    });
    jobs.set(key, job);
    waiting.push(job);
    startNext();
    return job.result;
  };
}
