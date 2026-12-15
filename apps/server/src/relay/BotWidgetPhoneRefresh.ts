import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import * as BotWidgets from "../botWidgets/BotWidgets.ts";
import { readRelayConnection } from "../cloud/config.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import { makeRelayEnvironmentClient } from "./relayEnvironmentClient.ts";

/** Lets a routine's burst of writes settle into one push. */
const PHONE_REFRESH_QUIET = Duration.seconds(20);
/** iOS throttles silent pushes; more than a few an hour only get dropped. */
const PHONE_REFRESH_MIN_GAP = Duration.minutes(10);

/**
 * One refresh after changes settle, then at most one per gap, however many changes wait. The
 * first element is the current state, not a change.
 */
export const coalescePhoneRefreshes = <A, E, R>(changes: Stream.Stream<A, E, R>) =>
  changes.pipe(
    Stream.drop(1),
    Stream.debounce(PHONE_REFRESH_QUIET),
    Stream.buffer({ capacity: 1, strategy: "sliding" }),
    Stream.throttle({ cost: () => 1, units: 1, duration: PHONE_REFRESH_MIN_GAP }),
  );

const refreshPhones = Effect.fn("BotWidgetPhoneRefresh.refresh")(function* () {
  const connection = yield* readRelayConnection;
  if (connection === null) return;
  const environmentId = yield* (yield* ServerEnvironment.ServerEnvironment).getEnvironmentId;
  const client = yield* makeRelayEnvironmentClient(connection);
  const { sent } = yield* client.server.refreshBotWidgets({ params: { environmentId } });
  yield* Effect.annotateCurrentSpan({ "relay.bot_widgets.sent": sent });
});

/** Wakes linked iPhones through Boops Connect when bot widgets or the data they read change. */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const widgets = yield* BotWidgets.BotWidgets;
    const refresh = Effect.gen(function* () {
      // Phones without a widget build have nothing to reload.
      if (!(yield* widgets.supported)) return;
      yield* refreshPhones();
    }).pipe(
      Effect.timeout("10 seconds"),
      Effect.catchCause((cause) =>
        Effect.logWarning("Could not ask Boops Connect to refresh bot widgets", { cause }),
      ),
    );
    yield* coalescePhoneRefreshes(widgets.observe).pipe(
      Stream.runForEach(() => refresh),
      Effect.retry(Schedule.spaced("1 minute")),
      Effect.forkScoped,
    );
  }),
);
