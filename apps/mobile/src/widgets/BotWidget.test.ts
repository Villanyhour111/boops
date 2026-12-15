import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo-widgets", () => ({ createWidget: () => ({}) }));

import { botWidgetLayout } from "./BotWidget";
import type { BotWidgetEntry, BotWidgetProps } from "./botWidgetProps";

interface Node {
  readonly type: unknown;
  readonly props: Record<string, unknown>;
}

const COMPONENTS = [
  "Chart",
  "Divider",
  "Gauge",
  "HStack",
  "Image",
  "Link",
  "Button",
  "ProgressView",
  "Spacer",
  "Text",
  "VStack",
  "ZStack",
];
const MODIFIERS = [
  "accessibilityLabel",
  "buttonStyle",
  "clipShape",
  "font",
  "foregroundStyle",
  "frame",
  "gaugeStyle",
  "layoutPriority",
  "lineLimit",
  "minimumScaleFactor",
  "multilineTextAlignment",
  "opacity",
  "progressViewStyle",
  "resizable",
  "strikethrough",
  "tint",
  "widgetURL",
];

/** Evaluates the layout the way the widget extension does: its source alone, against globals. */
function extensionLayout() {
  const source: unknown = botWidgetLayout;
  expect(typeof source).toBe("string");
  const element = (type: unknown, config: Record<string, unknown>) => ({ type, props: config });
  const scope: Record<string, unknown> = {
    _jsx: element,
    _jsxs: element,
    _Fragment: "Fragment",
    ...Object.fromEntries(COMPONENTS.map((name) => [name, name])),
    ...Object.fromEntries(
      MODIFIERS.map((name) => [name, (...args: unknown[]) => ({ modifier: name, args })]),
    ),
  };
  const names = Object.keys(scope);
  return new Function(...names, `return (${String(source)});`)(
    ...names.map((name) => scope[name]),
  ) as (props: BotWidgetProps, environment: Record<string, unknown>) => Node;
}

const nodes = (node: unknown): Node[] =>
  Array.isArray(node)
    ? node.flatMap(nodes)
    : node !== null && typeof node === "object" && "type" in node
      ? [node as Node, ...nodes((node as Node).props.children)]
      : [];
const texts = (root: Node) =>
  nodes(root).flatMap((node) =>
    node.type === "Text" && typeof node.props.children === "string" ? [node.props.children] : [],
  );

const entry = (overrides: Partial<BotWidgetEntry>): BotWidgetEntry => ({
  title: "Groceries",
  bot: "Chef",
  layouts: {},
  data: null,
  updatedAt: Date.parse("2026-12-15T10:00:00Z"),
  url: "boops://threads/env/main",
  promptUrl: "boops://threads/env/main?prompt=",
  ...overrides,
});

describe("bot widget layout", () => {
  it("runs from its source alone, fills placeholders and falls back to the nearest size", () => {
    const layout = extensionLayout();
    const props: BotWidgetProps = {
      order: ["env/w1"],
      widgets: {
        "env/w1": entry({
          data: { score: { us: 7, them: "Ana" } },
          layouts: {
            small: { type: "metric", value: "{score.us}", label: "Us vs {score.them}" },
          },
        }),
      },
    };
    const medium = layout(props, { widgetFamily: "systemMedium" });
    expect(texts(medium)).toEqual(["Us vs Ana", "7"]);
    const inline = layout(props, { widgetFamily: "accessoryInline" });
    expect(texts(inline)).toEqual(["Groceries"]);
    // A placement the user pointed at a deleted widget says so instead of showing another one.
    const removed = layout(props, {
      widgetFamily: "systemSmall",
      configuration: { widget: "env/gone" },
    });
    expect(texts(removed)).toEqual(["Widget removed", "Edit this widget to pick another."]);
    for (const widget of ["Newest", "newest"]) {
      const newest = layout(props, { widgetFamily: "systemSmall", configuration: { widget } });
      expect(texts(newest)).toEqual(["Us vs Ana", "7"]);
    }
  });

  it("a checklist tap returns the toggled data and queues the tap for the app", () => {
    const layout = extensionLayout();
    const props: BotWidgetProps = {
      order: ["env/w1"],
      widgets: {
        "env/w1": entry({
          data: {
            tasks: [
              { text: "Milk", done: false },
              { text: "Eggs", done: false },
            ],
          },
          layouts: { small: { type: "checklist", items: "{tasks}" } },
        }),
      },
    };
    const root = layout(props, {
      widgetFamily: "systemSmall",
      configuration: { widget: "env/w1" },
    });
    const eggs = nodes(root).filter((node) => node.type === "Button")[1]!;
    const patch = (eggs.props.onPress as () => BotWidgetProps)();
    expect((patch.widgets["env/w1"]!.data as { tasks: unknown }).tasks).toEqual([
      { text: "Milk", done: false },
      { text: "Eggs", done: true },
    ]);
    expect(patch.pending).toMatchObject([{ ref: "env/w1", path: "tasks", index: 1, done: true }]);
  });

  it("a ring's percentage survives the extension and a line chart spans its own range", () => {
    const layout = extensionLayout();
    const props: BotWidgetProps = {
      order: ["env/w1"],
      widgets: {
        "env/w1": entry({
          data: { spent: 69, btc: [90, 100, 95] },
          layouts: {
            medium: {
              type: "row",
              children: [
                { type: "progress", value: "{spent}", total: 100, style: "ring" },
                { type: "chart", points: "{btc}" },
                { type: "chart", points: "{btc}", style: "bar" },
              ],
            },
          },
        }),
      },
    };
    const root = layout(props, { widgetFamily: "systemMedium" });
    // The extension renders Gauge without its label slots, so the percentage must be a plain child.
    expect(texts(root)).toContain("69%");
    const [line, bar] = nodes(root)
      .filter((node) => node.type === "Chart")
      .map((node) => (node.props.data as Array<{ y: number }>).map((point) => point.y));
    expect(line).toEqual([1.5, 11.5, 6.5]);
    expect(bar).toEqual([90, 100, 95]);
  });
});
