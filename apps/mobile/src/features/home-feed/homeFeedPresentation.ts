import { relativeTime } from "../../lib/time";

type CheckInSchedule = "off" | "morning" | "twice" | "custom";

export const CHECK_IN_SCHEDULES: ReadonlyArray<{
  readonly schedule: Exclude<CheckInSchedule, "custom">;
  readonly label: string;
  readonly times: ReadonlyArray<string>;
}> = [
  { schedule: "off", label: "Off", times: [] },
  { schedule: "morning", label: "Morning (08:00)", times: ["08:00"] },
  { schedule: "twice", label: "Morning and evening (08:00, 18:00)", times: ["08:00", "18:00"] },
];

/** The schedule every environment shares, or custom when they differ or match no preset. */
export function checkInSchedule(
  timesByEnvironment: ReadonlyArray<ReadonlyArray<string>>,
): CheckInSchedule | null {
  const [first, ...rest] = timesByEnvironment.map((times) => [...times].sort().join(","));
  if (first === undefined) return null;
  if (rest.some((times) => times !== first)) return "custom";
  return (
    CHECK_IN_SCHEDULES.find((preset) => preset.times.join(",") === first)?.schedule ?? "custom"
  );
}

const clockTime = (time: Date) =>
  time.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

const DAY_MS = 24 * 60 * 60_000;

/** A day as said from today: "Today", "Tomorrow", a weekday this week, else the date. */
function dayLabel(time: Date, nowMs: number): string {
  const midnight = (value: Date) =>
    new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  // Rounded, because a day that changes the clocks is not 24 hours long.
  const days = Math.round((midnight(time) - midnight(new Date(nowMs))) / DAY_MS);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return days > 1 && days < 7
    ? time.toLocaleDateString([], { weekday: "long" })
    : time.toLocaleDateString([], { month: "short", day: "numeric" });
}

/** When a task is due: "Overdue", or its day and time. An event that has begun is on "Now". */
export function taskTimeLabel(
  task: { readonly type: string; readonly at: string; readonly endsAt?: string | undefined },
  nowMs: number,
): string {
  const at = new Date(task.at);
  if (at.getTime() <= nowMs) return task.type === "event" ? "Now" : "Overdue";
  const ends = task.endsAt === undefined ? "" : ` – ${clockTime(new Date(task.endsAt))}`;
  return `${dayLabel(at, nowMs)} ${clockTime(at)}${ends}`;
}

/** The next check-in as the end of a sentence: "at 18:00" or "tomorrow at 08:00". */
export function nextCheckInLabel(at: string, nowMs: number): string {
  const time = new Date(at);
  const day = dayLabel(time, nowMs);
  return day === "Today" ? `at ${clockTime(time)}` : `${day.toLowerCase()} at ${clockTime(time)}`;
}

/** Names in a sentence; past two, the rest become a count. */
export function workingLabel(names: ReadonlyArray<string>): string | null {
  const [first, second] = names;
  if (first === undefined) return null;
  if (second === undefined) return `${first} is working`;
  return names.length === 2
    ? `${first} and ${second} are working`
    : `${first} and ${names.length - 1} more are working`;
}

/** Home's title: how many bots wait on the user, by name when it is one. */
export function homeHeadline(waiting: ReadonlyArray<string>): string {
  const [only] = waiting;
  if (only === undefined) return "All caught up";
  return waiting.length === 1 ? `${only} needs you` : `${waiting.length} need you`;
}

// React Native's URL does not implement `hostname`.
export function linkDomain(url: string): string {
  const host = url.replace(/^[a-z]+:\/\//i, "").split(/[/?#]/)[0] ?? "";
  return host
    .replace(/^[^@]*@/, "")
    .replace(/:\d+$/, "")
    .replace(/^www\./, "");
}

/** A card's age for its byline: "now" under a minute, then "5m", "3h", "2d". */
export function feedAge(timestamp: string, nowMs: number): string {
  const age = relativeTime(timestamp, nowMs);
  return age === "<1m" ? "now" : age;
}
