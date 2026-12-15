import { assert, it } from "@effect/vitest";
import {
  HOME_FEED_MAX_LIVE_CARDS_PER_BOT,
  HOME_FEED_MAX_NEW_CARDS_PER_DAY,
  type HomeFeedCardContent,
  HomeFeedCardKey,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as HomeFeed from "./HomeFeed.ts";

const bot = ProjectId.make("bot-1");
const archivedBot = ProjectId.make("bot-2");
const mainThread = ThreadId.make("main-1");
const key = (value: string) => HomeFeedCardKey.make(value);
const note = (title: string): HomeFeedCardContent => ({ type: "note", title });
const START = Date.parse("2026-12-10T12:00:00Z");

interface Sent {
  readonly threadId: string;
  readonly text: string;
  readonly createdBy: string;
  readonly rollover: boolean;
}

/** A check-in time one hour after `START` in the machine's zone, where the service reads it. */
const hourAfterStart = () => {
  const parts = DateTime.toParts(
    DateTime.setZone(DateTime.makeUnsafe(START + 60 * 60 * 1000), DateTime.zoneMakeLocal()),
  );
  return `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
};

const run = <A, E>(
  body: (ctx: {
    readonly sent: Ref.Ref<ReadonlyArray<Sent>>;
    readonly created: Ref.Ref<ReadonlyArray<string>>;
    readonly tick: Effect.Effect<void>;
  }) => Effect.Effect<A, E, HomeFeed.HomeFeed>,
) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(START);
    const sent = yield* Ref.make<ReadonlyArray<Sent>>([]);
    const created = yield* Ref.make<ReadonlyArray<string>>([]);
    const tick = yield* Ref.make<Effect.Effect<void>>(Effect.void);
    const threads = new Set<string>([mainThread]);
    const shells = [
      { id: bot, title: "Bot", archivedAt: null, mainThreadId: mainThread },
      { id: archivedBot, title: "Old", archivedAt: "2026-01-01T00:00:00.000Z", mainThreadId: null },
    ];
    const layer = HomeFeed.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          SqlitePersistence.layerMemory,
          SecureRandom.layerWebCrypto,
          // Capture the poll pass so the test drives the schedule directly.
          Layer.mock(Scheduler.Scheduler)({
            register: (_name, work) =>
              Effect.context<Effect.Services<typeof work>>().pipe(
                Effect.flatMap((context) =>
                  Ref.set(tick, work.pipe(Effect.provideContext(context), Effect.orDie)),
                ),
              ),
          }),
          Layer.mock(ServerSettings.ServerSettingsService)({
            getSettings: Effect.succeed({ homeFeedRefreshTimes: [hourAfterStart()] } as never),
            streamChanges: Stream.never,
          }),
          Layer.mock(ProjectService.ProjectService)({
            listShells: () => Effect.succeed(shells as never),
            getShell: (projectId) =>
              Effect.succeed(
                Option.fromNullishOr(shells.find((shell) => shell.id === projectId) as never),
              ),
          }),
          Layer.mock(ThreadManagementService.ThreadManagementService)({
            getThreadShell: (threadId) =>
              Effect.succeed(
                threads.has(threadId)
                  ? ({
                      id: threadId,
                      projectId: bot,
                      deletedAt: null,
                      modelSelection: {},
                      runtimeMode: "full-access",
                      interactionMode: "default",
                    } as never)
                  : null,
              ),
            dispatch: (command) =>
              Effect.sync(() => {
                if (command.type === "thread.create") threads.add(command.threadId);
              }).pipe(
                Effect.andThen(
                  Ref.update(created, (all) =>
                    command.type === "thread.create" ? [...all, command.threadId] : all,
                  ),
                ),
                Effect.as({} as never),
              ),
            sendToThread: (input) =>
              Ref.update(sent, (all) => [
                ...all,
                {
                  threadId: input.threadId,
                  text: input.text,
                  createdBy: input.createdBy,
                  rollover: input.sessionRollover !== undefined,
                },
              ]).pipe(Effect.as({ delivery: "queued" } as never)),
          }),
        ),
      ),
    );
    return yield* body({ sent, created, tick: Effect.flatten(Ref.get(tick)) }).pipe(
      Effect.provide(layer),
    );
  });

it.effect("caps open cards per bot, but updating a card by its key is always allowed", () =>
  run(() =>
    Effect.gen(function* () {
      const feed = yield* HomeFeed.HomeFeed;
      const keys = Array.from({ length: HOME_FEED_MAX_LIVE_CARDS_PER_BOT }, (_, i) => key(`k${i}`));
      yield* feed.post({
        projectId: bot,
        cards: keys.map((k) => ({ key: k, content: note(k) })),
      });
      const overflow = yield* Effect.flip(
        feed.post({ projectId: bot, cards: [{ key: key("extra"), content: note("extra") }] }),
      );
      assert.include(overflow.message, "open cards");
      const [updated] = yield* feed.post({
        projectId: bot,
        cards: [{ key: keys[0]!, content: note("changed") }],
      });
      assert.strictEqual(updated?.content.title, "changed");
      assert.lengthOf(yield* feed.listForBot(bot), HOME_FEED_MAX_LIVE_CARDS_PER_BOT);
      // Posting the same card again renews it without moving it up the feed.
      yield* TestClock.adjust("30 hours");
      const [renewed] = yield* feed.post({
        projectId: bot,
        cards: [{ key: keys[0]!, content: note("changed") }],
      });
      assert.strictEqual(renewed?.updatedAt, updated?.updatedAt);
      assert.isAbove(Date.parse(renewed!.expiresAt), Date.parse(updated!.expiresAt));
    }),
  ),
);

it.effect("limits new cards a day, even when the bot removes them to make room", () =>
  run(() =>
    Effect.gen(function* () {
      const feed = yield* HomeFeed.HomeFeed;
      for (let i = 0; i < HOME_FEED_MAX_NEW_CARDS_PER_DAY; i++) {
        yield* feed.post({ projectId: bot, cards: [{ key: key(`c${i}`), content: note("x") }] });
        yield* feed.remove({ projectId: bot, keys: [key(`c${i}`)] });
      }
      const error = yield* Effect.flip(
        feed.post({ projectId: bot, cards: [{ key: key("late"), content: note("x") }] }),
      );
      assert.include(error.message, "limit");
      yield* TestClock.adjust("25 hours");
      yield* feed.post({ projectId: bot, cards: [{ key: key("late"), content: note("x") }] });
    }),
  ),
);

it.effect("a dismissed card cannot be reposted, and restore brings it back", () =>
  run(() =>
    Effect.gen(function* () {
      const feed = yield* HomeFeed.HomeFeed;
      const [card] = yield* feed.post({
        projectId: bot,
        cards: [{ key: key("rain"), content: note("Rain at 5") }],
      });
      yield* feed.update({ cardId: card!.id, change: { type: "dismiss" } });
      const error = yield* Effect.flip(
        feed.post({ projectId: bot, cards: [{ key: key("rain"), content: note("Rain at 6") }] }),
      );
      assert.include(error.message, "dismissed");
      const hidden = yield* feed.subscribe.pipe(Stream.runHead);
      assert.lengthOf(Option.getOrThrow(hidden).cards, 0);
      yield* feed.update({ cardId: card!.id, change: { type: "restore" } });
      const shown = yield* feed.subscribe.pipe(Stream.runHead);
      assert.deepStrictEqual(
        Option.getOrThrow(shown).cards.map((c) => c.key),
        ["rain"],
      );
    }),
  ),
);

it.effect("answering a question tells the bot's conversation once and records the answer", () =>
  run(({ sent }) =>
    Effect.gen(function* () {
      const feed = yield* HomeFeed.HomeFeed;
      const [card] = yield* feed.post({
        projectId: bot,
        cards: [
          {
            key: key("dinner"),
            content: { type: "question", title: "Dinner tonight?", options: ["Pasta", "Tacos"] },
          },
        ],
      });
      const wrongType = yield* Effect.flip(
        feed.update({
          cardId: card!.id,
          change: { type: "respond", response: { type: "decision", accepted: true } },
        }),
      );
      assert.include(wrongType.message, "does not fit");
      const answer = { type: "respond", response: { type: "answer", text: "Tacos" } } as const;
      yield* feed.update({ cardId: card!.id, change: answer });
      const again = yield* Effect.flip(feed.update({ cardId: card!.id, change: answer }));
      assert.include(again.message, "already answered");
      const messages = yield* Ref.get(sent);
      assert.lengthOf(messages, 1);
      assert.strictEqual(messages[0]?.threadId, mainThread);
      assert.strictEqual(messages[0]?.createdBy, "user");
      assert.include(messages[0]?.text, "Dinner tonight?");
      assert.include(messages[0]?.text, "Tacos");
      const [stored] = yield* feed.listForBot(bot);
      assert.deepStrictEqual(stored?.response, { type: "answer", text: "Tacos" });
      const shown = yield* feed.subscribe.pipe(Stream.runHead);
      assert.lengthOf(Option.getOrThrow(shown).cards, 0);
      // An answered card no longer takes one of the bot's slots.
      yield* feed.post({
        projectId: bot,
        cards: [1, 2, 3].map((i) => ({ key: key(`n${i}`), content: note("n") })),
      });
    }),
  ),
);

it.effect("an event card comes off the feed when it ends, and an ended one is refused", () =>
  run(() =>
    Effect.gen(function* () {
      const feed = yield* HomeFeed.HomeFeed;
      const at = (hours: number) =>
        DateTime.formatIso(DateTime.makeUnsafe(START + hours * 60 * 60 * 1000));
      const [withEnd, withoutEnd] = yield* feed.post({
        projectId: bot,
        cards: [
          {
            key: key("dentist"),
            content: { type: "event", title: "Dentist", at: at(2), endsAt: at(3) },
          },
          { key: key("call"), content: { type: "event", title: "Call", at: at(2) } },
        ],
      });
      assert.strictEqual(withEnd?.expiresAt, at(3));
      assert.strictEqual(withoutEnd?.expiresAt, at(3));
      const ended = yield* Effect.flip(
        feed.post({
          projectId: bot,
          cards: [{ key: key("past"), content: { type: "event", title: "Past", at: at(-2) } }],
        }),
      );
      assert.include(ended.message, "already ended");
    }),
  ),
);

it.effect("check-ins ping each active bot at the set time in a fresh background session", () =>
  run(({ sent, created, tick }) =>
    Effect.gen(function* () {
      const feed = yield* HomeFeed.HomeFeed;
      // The first pass only records a starting point, so an upgrade never pings every bot at once.
      yield* tick;
      assert.lengthOf(yield* Ref.get(sent), 0);
      // That starting point is not a check-in, so it never blocks the user's first refresh.
      yield* TestClock.adjust("3 minutes");
      assert.strictEqual((yield* feed.refresh("manual")).pinged, 1);
      yield* TestClock.adjust("27 minutes");
      yield* tick;
      assert.lengthOf(yield* Ref.get(sent), 1);
      yield* TestClock.adjust("31 minutes");
      yield* tick;
      const pings = yield* Ref.get(sent);
      const feedThread = HomeFeed.homeFeedThreadId(bot);
      assert.deepStrictEqual(yield* Ref.get(created), [feedThread]);
      const ping = {
        threadId: feedThread,
        text: HomeFeed.HOME_FEED_CHECK_IN_PROMPT,
        createdBy: "system",
        rollover: true,
      };
      assert.deepStrictEqual(pings, [ping, ping]);
      yield* tick;
      assert.strictEqual((yield* feed.refresh("manual")).pinged, 0);
      assert.lengthOf(yield* Ref.get(sent), 2);
      yield* TestClock.adjust("11 minutes");
      assert.strictEqual((yield* feed.refresh("manual")).pinged, 1);
    }),
  ),
);
