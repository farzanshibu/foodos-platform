/**
 * SOT: flow-control, concurrency-gate, keyed-runner, redelivery-backoff, backpressure
 * WHAT   The three pieces of flow control the bus verbs share: a bounded gate with a bounded
 *        wait line, a runner that keeps one key's work in order while other keys run beside
 *        it, and the redelivery delay for a message that failed.
 * WHY    Every one of these used to be either absent or a constant. An rpc subscription ran
 *        every request it was handed at once, so a burst became a queue inside the database
 *        pool where nothing could see or refuse it. A consumer ran one message at a time and
 *        redelivered a failure after a flat two seconds, so a vendor outage burned every
 *        retry inside ten seconds.
 * HOW    Pure: no bus, no timers left running, no environment. serve.ts decides the numbers;
 *        this file only keeps them. Tested without NATS in tests/transport-flow.test.ts.
 * WHERE  packages/transport/src/serve.ts
 */

/** Gives a slot back. Calling it twice gives back one slot, not two. */
export type Release = () => void;

export type Gate = {
  /**
   * A slot, now or once one frees up - or null when the wait line is already full, which is
   * the caller's cue to refuse rather than queue work nobody will still be waiting for.
   */
  enter(): Promise<Release> | null;
  readonly active: number;
  readonly waiting: number;
};

export function createGate(limit: number, maxWaiting: number): Gate {
  let active = 0;
  const line: ((release: Release) => void)[] = [];

  function releaser(): Release {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = line.shift();
      // Handed straight to the next in line, so `active` never dips and a newcomer cannot
      // jump the queue between the release and the wake-up.
      if (next === undefined) active -= 1;
      else next(releaser());
    };
  }

  return {
    enter() {
      if (active < limit) {
        active += 1;
        return Promise.resolve(releaser());
      }
      if (line.length >= maxWaiting) return null;
      return new Promise<Release>((resolve) => {
        line.push(resolve);
      });
    },
    get active() {
      return active;
    },
    get waiting() {
      return line.length;
    },
  };
}

export type KeyedRunner = {
  /**
   * Resolves once the task has been ADMITTED - when a slot is free - not when it finishes.
   * Awaiting it is the backpressure: a loop that awaits `run` stops pulling new work while
   * every slot is busy. A task sharing a key with one already admitted starts only after
   * that one settles, so one row's history is applied in the order it happened.
   */
  run(key: string | null, task: () => Promise<void>): Promise<void>;
  /** Resolves when everything admitted so far has settled. */
  idle(): Promise<void>;
};

export function createKeyedRunner(concurrency: number): KeyedRunner {
  const gate = createGate(Math.max(1, concurrency), Number.POSITIVE_INFINITY);
  /** The last task admitted for each key. Removed when it settles and nothing followed it. */
  const tails = new Map<string, Promise<void>>();
  const running = new Set<Promise<void>>();

  return {
    async run(key, task) {
      const entering = gate.enter();
      // An unbounded line never refuses; the null branch exists only for the type.
      const release = entering === null ? () => undefined : await entering;
      const before = key === null ? undefined : tails.get(key);
      const settled = (async () => {
        try {
          if (before !== undefined) await before;
          await task();
        } catch {
          // The task owns its own failure handling; a throw here must not stall the key.
        } finally {
          release();
        }
      })();
      if (key !== null) {
        tails.set(key, settled);
        void settled.then(() => {
          if (tails.get(key) === settled) tails.delete(key);
        });
      }
      running.add(settled);
      void settled.then(() => running.delete(settled));
    },
    async idle() {
      while (running.size > 0) await Promise.allSettled([...running]);
    },
  };
}

/**
 * How long to wait before delivering a failed message again: doubling from `baseMs` on each
 * attempt, capped at `capMs`, with up to a fifth added at random so a fleet of consumers that
 * all failed together on one outage do not all come back together and fail again.
 *
 * `attempt` is the delivery that just failed, counted from one.
 */
export function redeliveryDelay(
  attempt: number,
  options: { baseMs: number; capMs: number; jitter?: () => number },
): number {
  const exponent = Math.max(0, attempt - 1);
  const raw = Math.min(options.capMs, options.baseMs * 2 ** exponent);
  const jitter = options.jitter ?? Math.random;
  return Math.round(Math.min(options.capMs, raw + raw * 0.2 * jitter()));
}

/**
 * True when `work` settled within `ms` - fulfilled or rejected, either way it is finished -
 * and false when the clock ran out first.
 */
export async function settlesWithin(ms: number, work: Promise<unknown>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  const finished = work.then(
    () => true,
    () => true,
  );
  try {
    return await Promise.race([finished, expired]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** One line for a log, whatever was thrown. */
export function describeError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
