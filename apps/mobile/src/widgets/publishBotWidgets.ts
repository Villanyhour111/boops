import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { BotWidgetId, type EnvironmentId } from "@t3tools/contracts";
import * as Linking from "expo-linking";

import { appAtomRegistry } from "../state/atom-registry";
import { botWidgetEnvironment } from "../state/botWidgets";
import {
  type BotWidgetPendingToggle,
  type BotWidgetProps,
  botWidgetEntry,
  botWidgetTimelineDates,
  buildBotWidgetProps,
  type EnvironmentBotWidget,
  parseBotWidgetRef,
  pendingTogglesOf,
  withPendingToggles,
} from "./botWidgetProps";
import { botWidgetImageFiles, syncBotWidgetImages } from "./botWidgetImages";

/** Taps the server refused for a while are dropped, so a gone item does not retry forever. */
const PENDING_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Where a bot widget opens: the bot's conversation, else its profile. */
export function botWidgetUrl(
  projects: ReadonlyArray<EnvironmentProject>,
  item: EnvironmentBotWidget,
): { readonly botName: string | null; readonly url: string } {
  const project = projects.find(
    (candidate) =>
      candidate.environmentId === item.environmentId && candidate.id === item.widget.projectId,
  );
  return {
    botName: project?.title ?? null,
    url:
      project?.mainThreadId != null
        ? Linking.createURL(`threads/${item.environmentId}/${project.mainThreadId}`)
        : Linking.createURL(`bots/${item.environmentId}/${item.widget.projectId}`),
  };
}

export interface BotWidgetPublishInput {
  readonly widgets: ReadonlyArray<EnvironmentBotWidget>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
}

let latest: BotWidgetPublishInput | null = null;
let running = false;
let rerun = false;
let lastWritten: string | null = null;
let lastOptions: string | null = null;

/** Saves taps made on the Home Screen; resolves the ones still waiting. */
async function flushPending(
  pending: ReadonlyArray<BotWidgetPendingToggle>,
): Promise<ReadonlyArray<BotWidgetPendingToggle>> {
  const waiting: BotWidgetPendingToggle[] = [];
  for (const toggle of pending) {
    const ref = parseBotWidgetRef(toggle.ref);
    if (ref === null) continue;
    const result = await runAtomCommand(
      appAtomRegistry,
      botWidgetEnvironment.toggle,
      {
        environmentId: ref.environmentId as EnvironmentId,
        input: {
          widgetId: BotWidgetId.make(ref.widgetId),
          path: toggle.path,
          index: toggle.index,
          done: toggle.done,
        },
      },
      { reportFailure: false },
    );
    if (result._tag !== "Success" && Date.now() - toggle.at < PENDING_MAX_AGE_MS) {
      waiting.push(toggle);
    }
  }
  return waiting;
}

async function publish(input: BotWidgetPublishInput) {
  const { default: widget } = await import("./BotWidget");
  const timeline = await widget.getTimeline().catch(() => []);
  const pending = await flushPending(pendingTogglesOf(timeline));
  const urls = input.widgets.flatMap((item) =>
    Object.values(item.widget.spec.layouts).flatMap(
      (layout) => JSON.stringify(layout ?? null).match(/https:\/\/[^"\s]+/g) ?? [],
    ),
  );
  await syncBotWidgetImages(urls);
  const images = botWidgetImageFiles();
  const props: BotWidgetProps = withPendingToggles(
    buildBotWidgetProps(input.widgets, (item) => {
      const used = Object.fromEntries(
        urls.flatMap((url) => {
          const file = images.get(url);
          return file === undefined ? [] : [[url, file]];
        }),
      );
      return botWidgetEntry(item, { ...botWidgetUrl(input.projects, item), images: used });
    }),
    pending,
  );
  // What Edit Widget lists: the newest, then each widget with its bot.
  const options = [
    { name: "Newest", value: "newest" },
    ...props.order.map((ref) => ({
      name: props.widgets[ref]!.title,
      value: ref,
      subtitle: props.widgets[ref]!.bot,
    })),
  ];
  const optionsJson = JSON.stringify(options);
  if (optionsJson !== lastOptions) {
    widget.setConfigurationParameterEnum("widget", options);
    lastOptions = optionsJson;
  }
  const json = JSON.stringify(props);
  // Each write reloads the widget, and background reloads come from a daily budget.
  if (json === lastWritten) return;
  widget.updateTimeline(botWidgetTimelineDates(props, Date.now()).map((date) => ({ date, props })));
  lastWritten = json;
}

/** Publishes bot widgets to the Home Screen, one run at a time, always with the latest input. */
export function requestBotWidgetPublish(input?: BotWidgetPublishInput) {
  if (input !== undefined) latest = input;
  if (latest === null) return;
  if (running) {
    rerun = true;
    return;
  }
  running = true;
  const current = latest;
  void publish(current)
    .catch((error: unknown) => console.warn("Could not update bot widgets", error))
    .finally(() => {
      running = false;
      if (rerun) {
        rerun = false;
        requestBotWidgetPublish();
      }
    });
}

/** Forces the next publish to write, after a Home Screen tap changed the stored props. */
export function invalidateBotWidgetPublish() {
  lastWritten = null;
}
