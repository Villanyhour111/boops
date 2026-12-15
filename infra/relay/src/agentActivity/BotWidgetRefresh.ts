/**
 * Wakes an environment's linked iPhones with a silent push so the app reloads its bot widgets.
 * Best effort and unqueued: iOS throttles background pushes, and the next one or the next app
 * launch catches up, so a dropped push needs no retry.
 */
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as RelayConfiguration from "../Config.ts";
import * as EnvironmentLinks from "../environments/EnvironmentLinks.ts";
import * as Apns from "./ApnsClient.ts";
import * as LiveActivities from "./LiveActivities.ts";

export class BotWidgetRefresh extends Context.Service<
  BotWidgetRefresh,
  {
    /** Resolves how many phones the push went to. */
    readonly refresh: (input: {
      readonly environmentId: string;
      readonly environmentPublicKey: string;
    }) => Effect.Effect<number>;
  }
>()("t3code-relay/agentActivity/BotWidgetRefresh") {}

const make = Effect.gen(function* () {
  const config = yield* RelayConfiguration.RelayConfiguration;
  const apns = yield* Apns.ApnsClient;
  const links = yield* EnvironmentLinks.EnvironmentLinks;
  const liveActivities = yield* LiveActivities.LiveActivities;

  const refresh: BotWidgetRefresh["Service"]["refresh"] = Effect.fn("relay.bot_widgets.refresh")(
    function* (input) {
      const credentials = config.apns;
      if (credentials === null) return 0;
      const users = yield* links.listDeliveryUsersForEnvironment(input);
      const targets = (yield* Effect.forEach(users, (user) =>
        liveActivities.listTargets({ userId: user.userId }),
      )).flat();
      const issuedAtUnixSeconds = Math.floor(DateTime.toEpochMillis(yield* DateTime.now) / 1000);
      const results = yield* Effect.forEach(
        targets.filter((target) => target.platform === "ios" && target.push_token !== null),
        (target) =>
          apns
            .sendPushNotificationRequest({
              credentials: {
                ...credentials,
                ...(target.bundle_id ? { bundleId: target.bundle_id } : {}),
                ...(target.aps_environment ? { environment: target.aps_environment } : {}),
              },
              request: {
                token: target.push_token!,
                priority: "5",
                pushType: "background",
                payload: {
                  aps: { "content-available": 1 },
                  // Expo exposes userInfo.body as the notification's data.
                  body: { kind: "bot-widgets", environmentId: input.environmentId },
                },
              },
              issuedAtUnixSeconds,
            })
            .pipe(
              Effect.map((result) => result.ok),
              Effect.catch((error) =>
                Effect.logWarning("Bot widget refresh push failed", { error }).pipe(
                  Effect.as(false),
                ),
              ),
            ),
        { concurrency: 4 },
      );
      return results.filter(Boolean).length;
    },
    Effect.catch((error) =>
      Effect.logWarning("Could not list phones for a bot widget refresh", { error }).pipe(
        Effect.as(0),
      ),
    ),
  );

  return BotWidgetRefresh.of({ refresh });
});

export const layer = Layer.effect(BotWidgetRefresh, make);
