import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { coalescePhoneRefreshes } from "./BotWidgetPhoneRefresh.ts";

it.effect("coalesces widget changes into one push per gap, with one trailing push", () =>
  Effect.gen(function* () {
    const changes = yield* Queue.unbounded<number>();
    const pushed = yield* Ref.make<ReadonlyArray<number>>([]);
    yield* coalescePhoneRefreshes(Stream.fromQueue(changes)).pipe(
      Stream.runForEach((change) => Ref.update(pushed, (all) => [...all, change])),
      Effect.forkChild,
    );
    // The initial snapshot is not a change.
    yield* Queue.offer(changes, 0);
    yield* TestClock.adjust("1 minute");
    assert.deepStrictEqual(yield* Ref.get(pushed), []);
    // A burst settles into one push.
    yield* Queue.offerAll(changes, [1, 2, 3]);
    yield* TestClock.adjust("30 seconds");
    assert.deepStrictEqual(yield* Ref.get(pushed), [3]);
    // Changes inside the gap wait for one push when it ends; the phone fetches the latest data.
    yield* Queue.offer(changes, 4);
    yield* TestClock.adjust("30 seconds");
    yield* Queue.offer(changes, 5);
    yield* TestClock.adjust("2 minutes");
    assert.deepStrictEqual(yield* Ref.get(pushed), [3]);
    yield* TestClock.adjust("10 minutes");
    assert.strictEqual((yield* Ref.get(pushed)).length, 2);
  }),
);
