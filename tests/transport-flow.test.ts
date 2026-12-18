/**
 * SOT: transport-flow-assertions, gate-assertions, keyed-runner-assertions, backoff-assertions
 * WHAT   Plain assertions for the flow control every bus verb now runs through: the rpc gate
 *        (bounded concurrency, bounded wait line, refusal past it), the consumer runner
 *        (bounded concurrency, one key in order, other keys beside it), and the redelivery
 *        backoff. Run with `tsx --conditions=react-server tests/transport-flow.test.ts` -
 *        no test runner, no NATS, no database.
 * WHY    Each of these replaced a behaviour that failed silently under load. An unbounded rpc
 *        subscription queued a burst inside the database pool where nothing could refuse it;
 *        a serial consumer pulled a hundred messages ahead and timed out the tail of the
 *        batch before it ran; a flat two-second retry burned every delivery inside ten
 *        seconds of an outage. None of that shows up until production traffic does. Each
 *        property is one assertion here.
 * HOW    The primitives are pure (packages/transport/src/flow.ts), so the tests drive them
 *        with hand-resolved promises and count what is running at each step.
 * WHERE  packages/transport/src/flow.ts, packages/transport/src/serve.ts
 */
import assert from "node:assert/strict";

import {
  createGate,
  createKeyedRunner,
  type Release,
  redeliveryDelay,
  settlesWithin,
} from "../packages/transport/src/flow";

type Check = { name: string; run: () => void | Promise<void> };

/** A promise this file resolves by hand, so a test decides exactly when work finishes. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Lets every already-queued continuation run. */
async function flush(): Promise<void> {
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
}

const checks: Check[] = [
  /* ── the rpc gate ─────────────────────────────────────────────────────── */
  {
    name: "the gate admits up to its limit at once and queues the next",
    run: async () => {
      const gate = createGate(2, 2);
      const first = gate.enter();
      const second = gate.enter();
      assert.ok(first !== null && second !== null);
      await first;
      await second;
      assert.equal(gate.active, 2);
      const third = gate.enter();
      assert.ok(third !== null, "the line has room, so the third request waits, not refused");
      assert.equal(gate.waiting, 1);
    },
  },
  {
    name: "the gate refuses outright once the wait line is full - the cue for SERVICE_UNAVAILABLE",
    run: () => {
      const gate = createGate(1, 1);
      assert.ok(gate.enter() !== null);
      assert.ok(gate.enter() !== null);
      assert.equal(
        gate.enter(),
        null,
        "past the limit AND the line, the request must be refused now rather than queued " +
          "behind work its caller will have given up on",
      );
    },
  },
  {
    name: "a released slot goes to the oldest waiter, in arrival order",
    run: async () => {
      const gate = createGate(1, 5);
      const holder = await gate.enter();
      const order: string[] = [];
      const waiters = ["a", "b", "c"].map((name) => {
        const entering = gate.enter();
        assert.ok(entering !== null);
        return entering.then((release) => {
          order.push(name);
          return release;
        });
      });
      holder?.();
      const a = await waiters[0];
      a?.();
      const b = await waiters[1];
      b?.();
      await waiters[2];
      assert.deepEqual(order, ["a", "b", "c"]);
    },
  },
  {
    name: "releasing twice gives back one slot, not two",
    run: async () => {
      const gate = createGate(1, 0);
      const release: Release | undefined = await gate.enter();
      assert.ok(release !== undefined);
      release();
      release();
      assert.equal(gate.active, 0);
      const again = gate.enter();
      assert.ok(again !== null);
      await again;
      assert.equal(gate.active, 1, "a double release must not mint a phantom free slot");
      assert.equal(gate.enter(), null);
    },
  },

  /* ── the consumer runner ──────────────────────────────────────────────── */
  {
    name: "the runner never has more than `concurrency` tasks running",
    run: async () => {
      const runner = createKeyedRunner(2);
      let running = 0;
      let peak = 0;
      const gates = [deferred(), deferred(), deferred(), deferred()];
      const admitted: Promise<void>[] = [];
      for (const [index, gate] of gates.entries()) {
        admitted.push(
          runner.run(`row-${String(index)}`, async () => {
            running += 1;
            peak = Math.max(peak, running);
            await gate.promise;
            running -= 1;
          }),
        );
      }
      await flush();
      assert.equal(running, 2);
      for (const gate of gates) gate.resolve();
      await Promise.all(admitted);
      await runner.idle();
      assert.equal(peak, 2);
      assert.equal(running, 0);
    },
  },
  {
    name: "run() resolves on admission, so a loop awaiting it stops pulling while slots are full",
    run: async () => {
      const runner = createKeyedRunner(1);
      const hold = deferred();
      await runner.run(null, () => hold.promise);
      let secondAdmitted = false;
      const second = runner
        .run(null, () => Promise.resolve())
        .then(() => {
          secondAdmitted = true;
        });
      await flush();
      assert.equal(
        secondAdmitted,
        false,
        "with the only slot busy the second message must not be admitted - that wait is " +
          "what keeps the client from pulling a batch it cannot run inside ack_wait",
      );
      hold.resolve();
      await second;
      assert.equal(secondAdmitted, true);
      await runner.idle();
    },
  },
  {
    name: "messages with one key run one at a time, in the order they arrived",
    run: async () => {
      const runner = createKeyedRunner(4);
      const order: string[] = [];
      const slowFirst = deferred();
      await runner.run("order-1", async () => {
        await slowFirst.promise;
        order.push("order-1 first");
      });
      await runner.run("order-1", () => {
        order.push("order-1 second");
        return Promise.resolve();
      });
      await flush();
      assert.deepEqual(order, [], "the second event for a row must wait for the first");
      slowFirst.resolve();
      await runner.idle();
      assert.deepEqual(order, ["order-1 first", "order-1 second"]);
    },
  },
  {
    name: "a different key is not held up behind a slow one",
    run: async () => {
      const runner = createKeyedRunner(4);
      const order: string[] = [];
      const slow = deferred();
      await runner.run("order-1", async () => {
        await slow.promise;
        order.push("order-1");
      });
      await runner.run("order-2", () => {
        order.push("order-2");
        return Promise.resolve();
      });
      await flush();
      assert.deepEqual(order, ["order-2"]);
      slow.resolve();
      await runner.idle();
      assert.deepEqual(order, ["order-2", "order-1"]);
    },
  },
  {
    name: "a task that throws does not stall the next task on its key",
    run: async () => {
      const runner = createKeyedRunner(1);
      let ranAfter = false;
      await runner.run("row", () => Promise.reject(new Error("handler failed")));
      await runner.run("row", () => {
        ranAfter = true;
        return Promise.resolve();
      });
      await runner.idle();
      assert.equal(ranAfter, true);
    },
  },

  /* ── backoff ──────────────────────────────────────────────────────────── */
  {
    name: "redelivery doubles from the base and stops at the cap",
    run: () => {
      const options = { baseMs: 1_000, capMs: 60_000, jitter: () => 0 };
      assert.deepEqual(
        [1, 2, 3, 4, 5, 6, 7, 8].map((attempt) => redeliveryDelay(attempt, options)),
        [1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000],
      );
    },
  },
  {
    name: "jitter adds at most a fifth and never passes the cap",
    run: () => {
      const most = { baseMs: 1_000, capMs: 60_000, jitter: () => 1 };
      assert.equal(redeliveryDelay(1, most), 1_200);
      assert.equal(redeliveryDelay(3, most), 4_800);
      assert.equal(redeliveryDelay(9, most), 60_000);
      for (let attempt = 1; attempt <= 12; attempt += 1) {
        const delay = redeliveryDelay(attempt, { baseMs: 1_000, capMs: 60_000 });
        assert.ok(
          delay >= 1_000 && delay <= 60_000,
          `attempt ${String(attempt)}: ${String(delay)}`,
        );
      }
    },
  },

  /* ── bounded waiting ──────────────────────────────────────────────────── */
  {
    name: "settlesWithin reports work that finished, failed, or ran out of time",
    run: async () => {
      assert.equal(await settlesWithin(1_000, Promise.resolve()), true);
      assert.equal(
        await settlesWithin(1_000, Promise.reject(new Error("failed"))),
        true,
        "a stopper that fails has still finished - shutdown must not wait out the grace for it",
      );
      assert.equal(await settlesWithin(10, new Promise(() => undefined)), false);
    },
  },
];

let failed = 0;
for (const check of checks) {
  try {
    await check.run();
    console.log(`PASS  ${check.name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL  ${check.name}`);
    console.error(error instanceof Error ? error.message : error);
  }
}
console.log(`\n${checks.length - failed}/${checks.length} passed`);
if (failed > 0) process.exit(1);
