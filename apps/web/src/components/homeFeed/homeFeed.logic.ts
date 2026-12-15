export const CHECK_IN_SCHEDULES = [
  { id: "off", label: "Off", times: [] },
  { id: "morning", label: "Morning", times: ["08:00"] },
  { id: "twice", label: "Morning and evening", times: ["08:00", "18:00"] },
] as const;

export type CheckInScheduleId = (typeof CHECK_IN_SCHEDULES)[number]["id"] | "custom";

/** The preset every environment shares, or custom when they differ or none fits. */
export function checkInScheduleOf(
  timesByEnvironment: ReadonlyArray<ReadonlyArray<string>>,
): CheckInScheduleId | null {
  const [first, ...rest] = timesByEnvironment.map((times) => times.toSorted().join(","));
  if (first === undefined) return null;
  if (rest.some((times) => times !== first)) return "custom";
  return CHECK_IN_SCHEDULES.find((schedule) => schedule.times.join(",") === first)?.id ?? "custom";
}

/** A sparkline's stroke, the area under it, and its last point, filling a width by height box. */
export function sparkline(
  values: ReadonlyArray<number>,
  width: number,
  height: number,
): {
  readonly line: string;
  readonly area: string;
  readonly end: readonly [number, number];
} | null {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const range = Math.max(...values) - min;
  const step = width / (values.length - 1);
  const points = values.map((value, index) => [
    Number((index * step).toFixed(1)),
    Number((range === 0 ? height / 2 : height - ((value - min) / range) * height).toFixed(1)),
  ]) as ReadonlyArray<readonly [number, number]>;
  const line = points.map(([x, y]) => `${x},${y}`).join(" ");
  return {
    line,
    area: `M0,${height} L${line.replaceAll(" ", " L")} L${width},${height} Z`,
    end: points[points.length - 1]!,
  };
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** "in 5 min", "in 2 h", "in 3 days" until a future time; null once it has passed. */
export function timeUntilLabel(isoDate: string, nowMs: number): string | null {
  const diffMs = Date.parse(isoDate) - nowMs;
  if (!(diffMs > 0)) return null;
  if (diffMs < HOUR_MS) return `in ${Math.max(1, Math.round(diffMs / MINUTE_MS))} min`;
  if (diffMs < DAY_MS) return `in ${Math.round(diffMs / HOUR_MS)} h`;
  const days = Math.round(diffMs / DAY_MS);
  return days === 1 ? "in 1 day" : `in ${days} days`;
}

export function linkDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function questionChoices(content: {
  readonly options?: ReadonlyArray<string> | undefined;
  readonly allowText?: boolean | undefined;
}) {
  const options = content.options ?? [];
  return { options, allowText: content.allowText === true || options.length === 0 };
}

export function suggestionLabels(content: {
  readonly acceptLabel?: string | undefined;
  readonly declineLabel?: string | undefined;
}) {
  return { accept: content.acceptLabel ?? "Do it", decline: content.declineLabel ?? "Not now" };
}
