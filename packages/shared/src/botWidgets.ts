/**
 * Pure helpers for bot widget specs: `{path}` placeholders, pruning the data a phone receives,
 * the structural limits the schema cannot express, and the text preview bots check their work with.
 *
 * The widget extension's renderer cannot import this module; keep placeholder semantics in step
 * with `apps/mobile/src/widgets/BotWidget.tsx`.
 */
import {
  BOT_WIDGET_MAX_ARRAY_ITEMS,
  BOT_WIDGET_MAX_BLOCKS,
  BOT_WIDGET_MAX_DEPTH,
  BOT_WIDGET_MAX_INLINE_DATA_CHARS,
  BOT_WIDGET_MAX_SPEC_CHARS,
  BOT_WIDGET_SPEC_VERSION,
  type BotWidgetBlock,
  type BotWidgetFamily,
  type BotWidgetSpec,
} from "@t3tools/contracts";

const PLACEHOLDER = /\{([A-Za-z_][\w-]*(?:\.[\w-]+)*)\}/g;
const WHOLE_PLACEHOLDER = /^\{([A-Za-z_][\w-]*(?:\.[\w-]+)*)\}$/;

const BOT_WIDGET_FAMILIES: ReadonlyArray<BotWidgetFamily> = [
  "small",
  "medium",
  "large",
  "rectangular",
  "circular",
  "inline",
];

/** The path of a value that is exactly one placeholder, which reads the raw value. */
function wholePlaceholderPath(value: string): string | null {
  return WHOLE_PLACEHOLDER.exec(value)?.[1] ?? null;
}

export function readPath(data: unknown, path: string): unknown {
  let current = data;
  for (const segment of path.split(".")) {
    if (Array.isArray(current) && /^\d+$/.test(segment)) {
      current = current[Number(segment)];
    } else if (current !== null && typeof current === "object" && !Array.isArray(current)) {
      current = (current as Record<string, unknown>)[segment];
    } else {
      return undefined;
    }
  }
  return current;
}

const display = (value: unknown): string =>
  value === undefined || value === null
    ? ""
    : typeof value === "string"
      ? value
      : typeof value === "number" || typeof value === "boolean"
        ? String(value)
        : JSON.stringify(value);

/** A string with `{path}` placeholders filled from `data`; missing paths become empty. */
function resolveText(value: string, data: unknown): string {
  return value.replace(PLACEHOLDER, (_, path: string) => display(readPath(data, path)));
}

/** A value that may be a whole placeholder: the raw data value, else the resolved string. */
export function resolveValue(value: string | number | ReadonlyArray<unknown>, data: unknown) {
  if (typeof value !== "string") return value;
  const path = wholePlaceholderPath(value);
  return path === null ? resolveText(value, data) : readPath(data, path);
}

function blockChildren(block: BotWidgetBlock): ReadonlyArray<BotWidgetBlock> {
  return block.type === "stack" || block.type === "row" ? block.children : [];
}

function* walk(block: BotWidgetBlock): Generator<BotWidgetBlock> {
  yield block;
  for (const child of blockChildren(block)) yield* walk(child);
}

function* stringsOf(block: BotWidgetBlock): Generator<string> {
  for (const value of Object.values(block)) {
    if (typeof value === "string") yield value;
  }
  if (block.type === "list" && typeof block.items !== "string") {
    for (const item of block.items) yield* Object.values(item).filter((v) => typeof v === "string");
  }
}

function layoutsOf(spec: BotWidgetSpec): ReadonlyArray<[BotWidgetFamily, BotWidgetBlock]> {
  return BOT_WIDGET_FAMILIES.flatMap((family) => {
    const layout = spec.layouts[family];
    return layout === undefined ? [] : [[family, layout] as [BotWidgetFamily, BotWidgetBlock]];
  });
}

/** Every data path the spec's placeholders read. */
export function placeholderPaths(spec: BotWidgetSpec): ReadonlyArray<string> {
  const paths = new Set<string>();
  for (const [, layout] of layoutsOf(spec)) {
    for (const block of walk(layout)) {
      for (const text of stringsOf(block)) {
        for (const match of text.matchAll(PLACEHOLDER)) paths.add(match[1]!);
      }
    }
  }
  return [...paths];
}

const setPath = (target: Record<string, unknown>, path: string, value: unknown) => {
  const segments = path.split(".");
  let current: Record<string, unknown> = target;
  for (const segment of segments.slice(0, -1)) {
    const next = current[segment];
    if (next === null || typeof next !== "object") current[segment] = {};
    current = current[segment] as Record<string, unknown>;
  }
  current[segments.at(-1)!] = value;
};

const capArrays = (value: unknown): unknown =>
  Array.isArray(value) ? value.slice(0, BOT_WIDGET_MAX_ARRAY_ITEMS) : value;

/**
 * Only the values the spec reads, with arrays cut short, so a large artifact does not fill the
 * widget extension's memory. Array indices are kept, so a checklist tap names the right item.
 * Numeric segments are written as object keys, which `readPath` reads back the same way.
 */
export function pruneData(data: unknown, paths: ReadonlyArray<string>): unknown {
  if (data === null || typeof data !== "object") return data;
  const pruned: Record<string, unknown> = {};
  const kept: Array<string> = [];
  // Shorter paths first: `tasks` copies the whole array, so `tasks.0.text` is already covered.
  for (const path of [...paths].sort((a, b) => a.split(".").length - b.split(".").length)) {
    if (kept.some((prefix) => path.startsWith(`${prefix}.`))) continue;
    const value = readPath(data, path);
    if (value === undefined) continue;
    setPath(pruned, path, capArrays(value));
    kept.push(path);
  }
  return pruned;
}

/** Problems the schema cannot express. Empty when the spec is fine. */
export function specProblems(spec: BotWidgetSpec): ReadonlyArray<string> {
  const problems: Array<string> = [];
  if (spec.v > BOT_WIDGET_SPEC_VERSION) {
    problems.push(`v must be ${BOT_WIDGET_SPEC_VERSION}.`);
  }
  const layouts = layoutsOf(spec);
  if (layouts.length === 0) {
    problems.push(
      "Add at least one layout: small, medium, large, rectangular, circular or inline.",
    );
  }
  if (spec.artifactId !== undefined && spec.data !== undefined) {
    problems.push("Pass artifactId or data, not both.");
  }
  if (
    spec.data !== undefined &&
    JSON.stringify(spec.data).length > BOT_WIDGET_MAX_INLINE_DATA_CHARS
  ) {
    problems.push(
      `Inline data is over ${BOT_WIDGET_MAX_INLINE_DATA_CHARS} characters; bind an artifact instead.`,
    );
  }
  const { data: _, ...rest } = spec;
  if (JSON.stringify(rest).length > BOT_WIDGET_MAX_SPEC_CHARS) {
    problems.push(`The spec is over ${BOT_WIDGET_MAX_SPEC_CHARS} characters; simplify it.`);
  }
  for (const [family, layout] of layouts) {
    let blocks = 0;
    const visit = (block: BotWidgetBlock, depth: number) => {
      blocks += 1;
      if (depth > BOT_WIDGET_MAX_DEPTH) {
        problems.push(`${family}: nest stacks and rows at most ${BOT_WIDGET_MAX_DEPTH} deep.`);
        return;
      }
      if (block.type === "checklist" && wholePlaceholderPath(block.items) === null) {
        problems.push(
          `${family}: checklist items must be one {path} to an array of {"text","done"} in the data, so taps can save.`,
        );
      }
      for (const child of blockChildren(block)) visit(child, depth + 1);
    };
    visit(layout, 1);
    if (blocks > BOT_WIDGET_MAX_BLOCKS) {
      problems.push(`${family}: use at most ${BOT_WIDGET_MAX_BLOCKS} blocks.`);
    }
  }
  const hasChecklist = layouts.some(([, layout]) =>
    [...walk(layout)].some((block) => block.type === "checklist"),
  );
  if (hasChecklist && spec.artifactId === undefined && spec.data === undefined) {
    problems.push("A checklist needs data: pass data or artifactId.");
  }
  return [...new Set(problems)];
}

/** Placeholders whose path is missing from the data, for the bot to fix before the user sees blanks. */
export function missingPaths(spec: BotWidgetSpec, data: unknown): ReadonlyArray<string> {
  return placeholderPaths(spec).filter((path) => readPath(data, path) === undefined);
}

const numberOf = (value: unknown) =>
  typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;

function previewLines(block: BotWidgetBlock, data: unknown, indent: string): Array<string> {
  const text = (value: string) => resolveText(value, data);
  switch (block.type) {
    case "stack":
    case "row":
      return [
        `${indent}${block.type}:`,
        ...block.children.flatMap((child) => previewLines(child, data, `${indent}  `)),
      ];
    case "text":
      return [`${indent}${text(block.text)}`];
    case "metric": {
      const value = resolveValue(block.value, data);
      return [
        `${indent}[metric] ${display(value)}${block.unit ? ` ${block.unit}` : ""}${block.label ? ` (${text(block.label)})` : ""}${block.delta ? ` ${text(block.delta)}` : ""}`,
      ];
    }
    case "list":
    case "checklist": {
      const raw = typeof block.items === "string" ? resolveValue(block.items, data) : block.items;
      const items = Array.isArray(raw) ? raw.slice(0, block.max ?? 12) : [];
      if (items.length === 0) return [`${indent}[${block.type}] (empty)`];
      return items.map((item) => {
        if (block.type === "checklist") {
          const entry = item as { text?: unknown; done?: unknown };
          return `${indent}${entry.done === true ? "[x]" : "[ ]"} ${display(entry.text)}`;
        }
        if (typeof item === "string") return `${indent}• ${text(item)}`;
        const entry = item as { title?: unknown; value?: unknown };
        return `${indent}• ${typeof entry.title === "string" ? text(entry.title) : display(entry.title)}${entry.value === undefined ? "" : `  ${typeof entry.value === "string" ? text(entry.value) : display(entry.value)}`}`;
      });
    }
    case "progress": {
      const value = numberOf(resolveValue(block.value, data));
      const total = block.total === undefined ? 1 : numberOf(resolveValue(block.total, data));
      const ratio = Number.isFinite(value / total) ? Math.max(0, Math.min(1, value / total)) : 0;
      return [
        `${indent}[${block.style ?? "bar"}] ${Math.round(ratio * 100)}%${block.label ? ` ${text(block.label)}` : ""}`,
      ];
    }
    case "chart": {
      const points = resolveValue(block.points, data);
      return [
        `${indent}[${block.style ?? "line"} chart] ${Array.isArray(points) ? `${points.length} points` : "no points"}`,
      ];
    }
    case "image":
      return [`${indent}[image] ${block.url}`];
    case "icon":
      return [`${indent}[icon ${block.symbol}]`];
    case "countdown":
      return [
        `${indent}[countdown to ${text(block.to)}]${block.label ? ` ${text(block.label)}` : ""}`,
      ];
    case "button":
      return [`${indent}[button] ${block.label}`];
    case "spacer":
      return [];
    case "divider":
      return [`${indent}---`];
  }
}

/** A text rendering of each layout with the data filled in. */
export function previewText(spec: BotWidgetSpec, data: unknown): string {
  return layoutsOf(spec)
    .map(([family, layout]) => [`${family}:`, ...previewLines(layout, data, "  ")].join("\n"))
    .join("\n\n");
}
