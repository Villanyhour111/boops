import type { BotWidget, BotWidgetLayouts, EnvironmentId } from "@t3tools/contracts";

/** One bot widget as the Home Screen widget reads it. */
export interface BotWidgetEntry {
  readonly title: string;
  readonly bot: string;
  readonly layouts: BotWidgetLayouts;
  readonly data: unknown;
  readonly accent?: string;
  readonly staleAfterMinutes?: number;
  /** Epoch ms of the last change to the spec or its data. */
  readonly updatedAt: number;
  /** Opens the bot's conversation. */
  readonly url: string;
  /** `url` with `?prompt=`, to which a button appends its drafted text. */
  readonly promptUrl: string;
  /** Downloaded image files by their spec URL. */
  readonly images?: Readonly<Record<string, string>>;
}

/** A checklist tap made on the Home Screen, waiting for the app to save it. */
export interface BotWidgetPendingToggle {
  readonly ref: string;
  readonly path: string;
  readonly index: number;
  readonly done: boolean;
  readonly at: number;
}

export interface BotWidgetProps {
  readonly widgets: Readonly<Record<string, BotWidgetEntry>>;
  /** Newest first: an unconfigured widget shows the first. */
  readonly order: ReadonlyArray<string>;
  readonly pending?: ReadonlyArray<BotWidgetPendingToggle>;
}

export interface EnvironmentBotWidget {
  readonly environmentId: EnvironmentId;
  readonly widget: BotWidget;
}

/** A widget's id across every environment this phone connects to. */
export const botWidgetRef = (environmentId: string, widgetId: string) =>
  `${environmentId}/${widgetId}`;

export function parseBotWidgetRef(ref: string) {
  const slash = ref.indexOf("/");
  return slash <= 0
    ? null
    : { environmentId: ref.slice(0, slash) as EnvironmentId, widgetId: ref.slice(slash + 1) };
}

const parseData = (json: string | null): unknown => {
  if (json === null) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
};

export function botWidgetEntry(
  item: EnvironmentBotWidget,
  context: {
    readonly botName: string | null;
    /** The bot's conversation, or its profile when it has none. */
    readonly url: string;
    readonly images?: Readonly<Record<string, string>>;
  },
): BotWidgetEntry {
  const { spec } = item.widget;
  return {
    title: spec.title,
    bot: context.botName ?? "Your bot",
    layouts: spec.layouts,
    data: parseData(item.widget.dataJson),
    ...(spec.accent === undefined ? {} : { accent: spec.accent }),
    ...(spec.staleAfterMinutes === undefined ? {} : { staleAfterMinutes: spec.staleAfterMinutes }),
    updatedAt: Date.parse(item.widget.updatedAt),
    url: context.url,
    promptUrl: `${context.url}${context.url.includes("?") ? "&" : "?"}prompt=`,
    ...(context.images === undefined ? {} : { images: context.images }),
  };
}

export function buildBotWidgetProps(
  widgets: ReadonlyArray<EnvironmentBotWidget>,
  entry: (item: EnvironmentBotWidget) => BotWidgetEntry,
): BotWidgetProps {
  const sorted = [...widgets].sort(
    (a, b) => Date.parse(b.widget.updatedAt) - Date.parse(a.widget.updatedAt),
  );
  return {
    widgets: Object.fromEntries(
      sorted.map((item) => [botWidgetRef(item.environmentId, item.widget.id), entry(item)]),
    ),
    order: sorted.map((item) => botWidgetRef(item.environmentId, item.widget.id)),
  };
}

const MAX_TIMELINE_ENTRIES = 8;

/** Entry dates: now, then each time a widget turns stale, so it dims without the app running. */
export function botWidgetTimelineDates(props: BotWidgetProps, nowMs: number): ReadonlyArray<Date> {
  const boundaries = Object.values(props.widgets).flatMap((entry) => {
    if (entry.staleAfterMinutes === undefined) return [];
    const staleAt = entry.updatedAt + entry.staleAfterMinutes * 60_000 + 1_000;
    return staleAt > nowMs ? [staleAt] : [];
  });
  return [nowMs, ...[...new Set(boundaries)].sort((a, b) => a - b)]
    .slice(0, MAX_TIMELINE_ENTRIES)
    .map((ms) => new Date(ms));
}

const withDone = (data: unknown, path: string, index: number, done: boolean): unknown => {
  const next: unknown = JSON.parse(JSON.stringify(data ?? null));
  let list: unknown = next;
  for (const segment of path.split(".")) {
    list =
      list !== null && typeof list === "object"
        ? (list as Record<string, unknown>)[segment]
        : undefined;
  }
  if (!Array.isArray(list)) return data;
  const item: unknown = list[index];
  if (item === null || typeof item !== "object") return data;
  list[index] = { ...item, done };
  return next;
};

/** Shows taps that are not saved yet, so a fresh snapshot does not undo them on screen. */
export function withPendingToggles(
  props: BotWidgetProps,
  pending: ReadonlyArray<BotWidgetPendingToggle>,
): BotWidgetProps {
  if (pending.length === 0) return props;
  const widgets = { ...props.widgets };
  for (const toggle of pending) {
    const entry = widgets[toggle.ref];
    if (entry === undefined) continue;
    widgets[toggle.ref] = {
      ...entry,
      data: withDone(entry.data, toggle.path, toggle.index, toggle.done),
    };
  }
  return { ...props, widgets, pending };
}

/** Taps from every timeline entry, oldest first, each once. */
export function pendingTogglesOf(
  timeline: ReadonlyArray<{ readonly props: Partial<BotWidgetProps> }>,
): ReadonlyArray<BotWidgetPendingToggle> {
  const byKey = new Map<string, BotWidgetPendingToggle>();
  for (const entry of timeline) {
    for (const toggle of entry.props.pending ?? []) {
      byKey.set(`${toggle.ref}|${toggle.path}|${toggle.index}|${toggle.at}`, toggle);
    }
  }
  return [...byKey.values()].sort((a, b) => a.at - b.at);
}
