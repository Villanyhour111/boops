import {
  Chart,
  Divider,
  Gauge,
  HStack,
  Image,
  Link,
  Button,
  ProgressView,
  Spacer,
  Text,
  VStack,
  ZStack,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  clipShape,
  font,
  foregroundStyle,
  frame,
  gaugeStyle,
  layoutPriority,
  lineLimit,
  minimumScaleFactor,
  multilineTextAlignment,
  opacity,
  progressViewStyle,
  resizable,
  strikethrough,
  tint,
  widgetURL,
} from "@expo/ui/swift-ui/modifiers";
import { createWidget, type WidgetEnvironment } from "expo-widgets";

import type { BotWidgetProps } from "./botWidgetProps";

export type BotWidgetConfiguration = { widget?: string };

export type BotWidgetEnvironment = WidgetEnvironment<BotWidgetConfiguration> & {
  /** In-app previews: render this widget and send checklist taps here instead of a patch. */
  preview?: {
    readonly ref: string;
    readonly onToggle?: (path: string, index: number, done: boolean) => void;
  };
};

/**
 * Renders a bot's widget spec with native blocks. The widget extension evaluates this function's
 * source on its own, without this module: everything it uses must be inside it or one of the
 * `@expo/ui` names imported above, and it may not use object spread or rest, which compile to
 * module-scope helpers. Keep placeholder semantics in step with `@t3tools/shared/botWidgets`.
 */
export function botWidgetLayout(props: BotWidgetProps, environment: BotWidgetEnvironment) {
  "widget";
  const family = environment.widgetFamily;
  const nowMs = Math.max(environment.date ? environment.date.getTime() : 0, Date.now());
  const refs = props.order || [];
  const configured = environment.preview
    ? environment.preview.ref
    : environment.configuration
      ? environment.configuration.widget
      : undefined;
  // "newest" and older placements without a choice show the newest; a picked widget stays put.
  const picked = configured !== undefined && configured !== null && configured.indexOf("/") > 0;
  const ref = picked ? configured : refs[0];
  const entry = ref && props.widgets ? props.widgets[ref] : undefined;
  const monochrome =
    environment.widgetRenderingMode !== undefined &&
    environment.widgetRenderingMode !== "fullColor";
  const lockScreen =
    family === "accessoryRectangular" ||
    family === "accessoryCircular" ||
    family === "accessoryInline";
  const size = family === "systemSmall" ? "small" : family === "systemMedium" ? "medium" : "large";

  if (!entry) {
    if (family === "accessoryInline") return <Text>Boops widget</Text>;
    return (
      <VStack alignment="leading" spacing={4}>
        <Text modifiers={[font({ textStyle: "headline" })]}>
          {picked ? "Widget removed" : "No bot widgets yet"}
        </Text>
        {lockScreen ? null : (
          <Text modifiers={[font({ textStyle: "caption" }), foregroundStyle("secondary")]}>
            {picked ? "Edit this widget to pick another." : "Ask a bot in Boops to make you one."}
          </Text>
        )}
      </VStack>
    );
  }

  const data = entry.data;
  const accent = entry.accent || "#0A84FF";
  const toneColor = (tone: string | undefined, fallback: string) =>
    monochrome && tone !== "secondary"
      ? "primary"
      : tone === "secondary"
        ? "secondary"
        : tone === "accent"
          ? accent
          : tone === "positive"
            ? "#34C759"
            : tone === "negative"
              ? "#FF3B30"
              : tone === "warning"
                ? "#FF9500"
                : tone === "primary"
                  ? "primary"
                  : fallback;

  const readPath = (path: string): unknown => {
    let current: unknown = data;
    for (const segment of path.split(".")) {
      if (current === null || typeof current !== "object") return undefined;
      current = (current as Record<string, unknown>)[segment];
    }
    return current;
  };
  const display = (value: unknown) =>
    value === undefined || value === null
      ? ""
      : typeof value === "string"
        ? value
        : typeof value === "number" || typeof value === "boolean"
          ? String(value)
          : JSON.stringify(value);
  const placeholder = /\{([A-Za-z_][\w-]*(?:\.[\w-]+)*)\}/g;
  const wholePath = (value: string) => {
    const match = /^\{([A-Za-z_][\w-]*(?:\.[\w-]+)*)\}$/.exec(value);
    return match && match[1] !== undefined ? match[1] : null;
  };
  const text = (value: unknown) =>
    typeof value === "string"
      ? value.replace(placeholder, (_, path: string) => display(readPath(path)))
      : display(value);
  const raw = (value: unknown): unknown => {
    if (typeof value !== "string") return value;
    const path = wholePath(value);
    return path === null ? text(value) : readPath(path);
  };
  const numberOf = (value: unknown) => {
    const resolved = raw(value);
    const parsed = typeof resolved === "number" ? resolved : Number(resolved);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const items = (value: unknown, max: number | undefined, fallback: number) => {
    const resolved = raw(value);
    const list = Array.isArray(resolved) ? resolved : [];
    return list.slice(0, Math.min(max || fallback, fallback));
  };
  const rowLimit = size === "small" ? 3 : size === "medium" ? 4 : 8;

  type Block = Record<string, unknown> & { type: string };
  let key = 0;
  const nextKey = () => `b${(key += 1)}`;

  const renderText = (block: Block) => {
    const style = block.style as string | undefined;
    const textStyle =
      style === "title"
        ? "title3"
        : style === "headline"
          ? "headline"
          : style === "caption"
            ? "caption"
            : style === "footnote"
              ? "caption2"
              : "subheadline";
    const align = block.align as string | undefined;
    return (
      <Text
        key={nextKey()}
        modifiers={[
          font({
            textStyle,
            weight: style === "title" ? "bold" : style === "headline" ? "semibold" : "regular",
          }),
          foregroundStyle(
            toneColor(
              block.tone as string | undefined,
              style === "caption" || style === "footnote" ? "secondary" : "primary",
            ),
          ),
          lineLimit((block.lines as number | undefined) || (style === "title" ? 2 : 3)),
          minimumScaleFactor(0.8),
          multilineTextAlignment(
            align === "center" ? "center" : align === "trailing" ? "trailing" : "leading",
          ),
        ]}
      >
        {text(block.text)}
      </Text>
    );
  };

  const renderMetric = (block: Block) => {
    const trend = block.trend as string | undefined;
    const trendTone =
      block.tone !== undefined
        ? (block.tone as string)
        : trend === "up"
          ? "positive"
          : trend === "down"
            ? "negative"
            : "secondary";
    const compact = lockScreen || size === "small";
    return (
      <VStack key={nextKey()} alignment="leading" spacing={0}>
        {block.label !== undefined ? (
          <Text
            modifiers={[font({ textStyle: "caption" }), foregroundStyle("secondary"), lineLimit(1)]}
          >
            {text(block.label)}
          </Text>
        ) : null}
        <HStack alignment="firstTextBaseline" spacing={3}>
          <Text
            modifiers={[
              font({ size: compact ? 30 : 38, weight: "bold", design: "rounded" }),
              foregroundStyle(toneColor(block.tone as string | undefined, "primary")),
              lineLimit(1),
              minimumScaleFactor(0.4),
              layoutPriority(1),
            ]}
          >
            {text(block.value)}
          </Text>
          {block.unit !== undefined ? (
            <Text
              modifiers={[
                font({ textStyle: "caption", weight: "semibold" }),
                foregroundStyle("secondary"),
                lineLimit(1),
              ]}
            >
              {text(block.unit)}
            </Text>
          ) : null}
        </HStack>
        {block.delta !== undefined ? (
          <HStack spacing={2}>
            {trend !== undefined ? (
              <Image
                systemName={
                  trend === "up"
                    ? "arrow.up.right"
                    : trend === "down"
                      ? "arrow.down.right"
                      : "arrow.right"
                }
                size={10}
                modifiers={[foregroundStyle(toneColor(trendTone, "secondary"))]}
              />
            ) : null}
            <Text
              modifiers={[
                font({ textStyle: "caption", weight: "medium" }),
                foregroundStyle(toneColor(trendTone, "secondary")),
                lineLimit(1),
              ]}
            >
              {text(block.delta)}
            </Text>
          </HStack>
        ) : null}
      </VStack>
    );
  };

  const renderList = (block: Block) => {
    const rows = items(block.items, block.max as number | undefined, rowLimit);
    return (
      <VStack key={nextKey()} alignment="leading" spacing={size === "large" ? 6 : 3}>
        {rows.length === 0 ? (
          <Text modifiers={[font({ textStyle: "caption" }), foregroundStyle("secondary")]}>
            Nothing yet
          </Text>
        ) : (
          rows.map((row) => {
            const item = (typeof row === "object" && row !== null ? row : { title: row }) as Record<
              string,
              unknown
            >;
            return (
              <HStack key={nextKey()} spacing={6}>
                {typeof item.symbol === "string" ? (
                  <Image
                    systemName={item.symbol as never}
                    size={12}
                    modifiers={[foregroundStyle(monochrome ? "primary" : accent)]}
                  />
                ) : null}
                <VStack alignment="leading" spacing={0}>
                  <Text modifiers={[font({ textStyle: "subheadline" }), lineLimit(1)]}>
                    {text(item.title)}
                  </Text>
                  {item.detail !== undefined && size !== "small" ? (
                    <Text
                      modifiers={[
                        font({ textStyle: "caption2" }),
                        foregroundStyle("secondary"),
                        lineLimit(1),
                      ]}
                    >
                      {text(item.detail)}
                    </Text>
                  ) : null}
                </VStack>
                <Spacer />
                {item.value !== undefined ? (
                  <Text
                    modifiers={[
                      font({ textStyle: "subheadline", weight: "semibold" }),
                      lineLimit(1),
                      layoutPriority(1),
                    ]}
                  >
                    {text(item.value)}
                  </Text>
                ) : null}
              </HStack>
            );
          })
        )}
      </VStack>
    );
  };

  const toggled = (path: string, index: number, done: boolean) => {
    const widgets: Record<string, unknown> = Object.assign({}, props.widgets);
    const nextData = JSON.parse(JSON.stringify(data === undefined ? null : data)) as unknown;
    let list: unknown = nextData;
    for (const segment of path.split(".")) {
      list =
        list !== null && typeof list === "object"
          ? (list as Record<string, unknown>)[segment]
          : undefined;
    }
    if (Array.isArray(list) && list[index] !== null && typeof list[index] === "object") {
      list[index] = Object.assign({}, list[index], { done });
    }
    widgets[ref as string] = Object.assign({}, entry, { data: nextData });
    return {
      widgets,
      pending: (props.pending || []).concat([
        { ref: ref as string, path, index, done, at: Date.now() },
      ]),
    };
  };

  const renderChecklist = (block: Block) => {
    const path = wholePath(block.items as string);
    const rows = path === null ? [] : items(block.items, block.max as number | undefined, rowLimit);
    return (
      <VStack key={nextKey()} alignment="leading" spacing={size === "large" ? 6 : 3}>
        {rows.length === 0 ? (
          <Text modifiers={[font({ textStyle: "caption" }), foregroundStyle("secondary")]}>
            All clear
          </Text>
        ) : (
          rows.map((row, index) => {
            const item = (typeof row === "object" && row !== null ? row : { text: row }) as Record<
              string,
              unknown
            >;
            const done = item.done === true;
            return (
              <Button
                key={nextKey()}
                onPress={() => {
                  if (environment.preview) {
                    if (environment.preview.onToggle)
                      environment.preview.onToggle(path as string, index, !done);
                    return undefined;
                  }
                  return toggled(path as string, index, !done);
                }}
                modifiers={[
                  // Widgets default to a bordered capsule that truncates rows in the small size.
                  buttonStyle("plain"),
                  accessibilityLabel(`${text(item.text)}, ${done ? "done" : "not done"}`),
                ]}
              >
                <HStack spacing={6}>
                  <Image
                    systemName={done ? "checkmark.circle.fill" : "circle"}
                    size={15}
                    modifiers={[
                      foregroundStyle(done ? (monochrome ? "secondary" : accent) : "secondary"),
                    ]}
                  />
                  <Text
                    modifiers={[
                      font({ textStyle: "subheadline" }),
                      foregroundStyle(done ? "secondary" : "primary"),
                      lineLimit(1),
                      strikethrough({ isActive: done, pattern: "solid" }),
                    ]}
                  >
                    {text(item.text)}
                  </Text>
                  <Spacer />
                </HStack>
              </Button>
            );
          })
        )}
      </VStack>
    );
  };

  const renderProgress = (block: Block) => {
    const total = block.total === undefined ? 1 : numberOf(block.total);
    const ratio = total > 0 ? Math.max(0, Math.min(1, numberOf(block.value) / total)) : 0;
    const color = toneColor(block.tone as string | undefined, accent);
    const label = block.label === undefined ? undefined : text(block.label);
    if (block.style === "ring" || family === "accessoryCircular") {
      // The widget extension drops Gauge label slots, so the percentage is overlaid instead.
      return (
        <ZStack key={nextKey()}>
          <Gauge value={ratio} modifiers={[gaugeStyle("circularCapacity"), tint(color)]}>
            {label === undefined ? null : <Text>{label}</Text>}
          </Gauge>
          <Text
            modifiers={[font({ size: 13, weight: "bold", design: "rounded" })]}
          >{`${Math.round(ratio * 100)}%`}</Text>
        </ZStack>
      );
    }
    return (
      <VStack key={nextKey()} alignment="leading" spacing={3}>
        <HStack>
          {label === undefined ? null : (
            <Text
              modifiers={[
                font({ textStyle: "caption" }),
                foregroundStyle("secondary"),
                lineLimit(1),
              ]}
            >
              {label}
            </Text>
          )}
          <Spacer />
          <Text modifiers={[font({ textStyle: "caption", weight: "semibold" }), lineLimit(1)]}>
            {`${Math.round(ratio * 100)}%`}
          </Text>
        </HStack>
        <ProgressView value={ratio} modifiers={[progressViewStyle("linear"), tint(color)]} />
      </VStack>
    );
  };

  const renderChart = (block: Block) => {
    const color = toneColor(block.tone as string | undefined, accent);
    const values = items(block.points, 60, 60).map((value) =>
      typeof value === "number" ? value : Number(value) || 0,
    );
    if (values.length === 0) return null;
    const line = block.style !== "bar";
    // Charts always include zero and axes are hidden, so lift a line's floor to its own range.
    const low = Math.min.apply(null, values);
    const floor = line ? low - (Math.max.apply(null, values) - low) * 0.15 : 0;
    const points = values.map((y, index) => ({ x: index, y: y - floor, color }));
    return (
      <Chart
        key={nextKey()}
        data={points}
        type={line ? "line" : "bar"}
        showGrid={false}
        lineStyle={{ width: 2, color }}
        barStyle={{ cornerRadius: 2 }}
        modifiers={[
          frame({ maxWidth: Infinity, minHeight: 24, maxHeight: size === "large" ? 120 : 60 }),
        ]}
      />
    );
  };

  const renderCountdown = (block: Block) => {
    const target = Date.parse(text(block.to));
    if (!Number.isFinite(target)) return null;
    return (
      <VStack key={nextKey()} alignment="leading" spacing={0}>
        {block.label !== undefined ? (
          <Text
            modifiers={[font({ textStyle: "caption" }), foregroundStyle("secondary"), lineLimit(1)]}
          >
            {text(block.label)}
          </Text>
        ) : null}
        <Text
          date={new Date(target)}
          dateStyle={block.style === "timer" ? "timer" : "relative"}
          modifiers={[
            font({
              size: lockScreen || size === "small" ? 22 : 28,
              weight: "bold",
              design: "rounded",
            }),
            foregroundStyle(toneColor(block.tone as string | undefined, "primary")),
            lineLimit(1),
            minimumScaleFactor(0.5),
          ]}
        />
      </VStack>
    );
  };

  const renderImage = (block: Block) => {
    const file = entry.images ? entry.images[block.url as string] : undefined;
    if (!file) return null;
    return (
      <Image
        key={nextKey()}
        uiImage={file}
        modifiers={[
          resizable(),
          frame({ height: (block.height as number | undefined) || 80 }),
          frame({ maxWidth: Infinity }),
          clipShape("roundedRectangle", 8),
          opacity(monochrome ? 0.8 : 1),
        ]}
      />
    );
  };

  const renderButton = (block: Block) => {
    const destination =
      typeof block.text === "string" && block.text.length > 0
        ? `${entry.promptUrl}${encodeURIComponent(text(block.text))}`
        : entry.url;
    return (
      <Link key={nextKey()} destination={destination}>
        <HStack spacing={4}>
          {typeof block.symbol === "string" ? (
            <Image systemName={block.symbol as never} size={12} />
          ) : null}
          <Text modifiers={[font({ textStyle: "caption", weight: "semibold" }), lineLimit(1)]}>
            {text(block.label)}
          </Text>
        </HStack>
      </Link>
    );
  };

  const render = (block: Block | undefined): React.ReactNode => {
    if (!block) return null;
    switch (block.type) {
      case "stack":
      case "row": {
        const children = ((block.children as Block[] | undefined) || []).map(render);
        const align = block.align as string | undefined;
        return block.type === "row" ? (
          <HStack
            key={nextKey()}
            spacing={(block.spacing as number | undefined) ?? 8}
            alignment={align === "start" ? "top" : align === "end" ? "bottom" : "center"}
          >
            {children}
          </HStack>
        ) : (
          <VStack
            key={nextKey()}
            spacing={(block.spacing as number | undefined) ?? 6}
            alignment={align === "center" ? "center" : align === "end" ? "trailing" : "leading"}
          >
            {children}
          </VStack>
        );
      }
      case "text":
        return renderText(block);
      case "metric":
        return renderMetric(block);
      case "list":
        return renderList(block);
      case "checklist":
        return renderChecklist(block);
      case "progress":
        return renderProgress(block);
      case "chart":
        return renderChart(block);
      case "countdown":
        return renderCountdown(block);
      case "image":
        return renderImage(block);
      case "icon":
        return (
          <Image
            key={nextKey()}
            systemName={block.symbol as never}
            size={(block.size as number | undefined) || 20}
            modifiers={[foregroundStyle(toneColor(block.tone as string | undefined, accent))]}
          />
        );
      case "button":
        return renderButton(block);
      case "spacer":
        return <Spacer key={nextKey()} />;
      case "divider":
        return <Divider key={nextKey()} />;
      default:
        return null;
    }
  };

  const layouts = entry.layouts as Record<string, Block | undefined>;
  const pick = (order: string[]) => {
    for (const name of order) if (layouts[name]) return layouts[name];
    return undefined;
  };
  const layout =
    family === "accessoryInline"
      ? layouts.inline
      : family === "accessoryCircular"
        ? layouts.circular
        : family === "accessoryRectangular"
          ? layouts.rectangular
          : size === "small"
            ? pick(["small", "medium", "large"])
            : size === "medium"
              ? pick(["medium", "small", "large"])
              : pick(["large", "medium", "small"]);

  if (family === "accessoryInline") {
    return (
      <Text modifiers={[widgetURL(entry.url)]}>{layout ? text(layout.text) : entry.title}</Text>
    );
  }
  if (!layout) {
    return (
      <VStack alignment="leading" spacing={2} modifiers={[widgetURL(entry.url)]}>
        {family === "accessoryCircular" ? (
          <Image systemName="square.grid.2x2" size={20} />
        ) : (
          <Text modifiers={[font({ textStyle: "headline" }), lineLimit(1)]}>{entry.title}</Text>
        )}
        {family === "accessoryCircular" ? null : (
          <Text
            modifiers={[font({ textStyle: "caption" }), foregroundStyle("secondary"), lineLimit(2)]}
          >
            {`${entry.bot} made this widget for other sizes.`}
          </Text>
        )}
      </VStack>
    );
  }

  const staleAfterMs = entry.staleAfterMinutes ? entry.staleAfterMinutes * 60_000 : 0;
  const stale = staleAfterMs > 0 && nowMs - entry.updatedAt > staleAfterMs;
  return (
    <VStack
      alignment="leading"
      spacing={4}
      modifiers={[
        widgetURL(entry.url),
        frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: "topLeading" }),
      ]}
    >
      <VStack alignment="leading" spacing={0} modifiers={[opacity(stale ? 0.55 : 1)]}>
        {render(layout)}
      </VStack>
      {stale && !lockScreen ? (
        <HStack spacing={3}>
          <Spacer />
          <Image
            systemName="clock.arrow.circlepath"
            size={9}
            modifiers={[foregroundStyle("secondary")]}
          />
          <Text
            date={new Date(entry.updatedAt)}
            dateStyle="relative"
            modifiers={[font({ size: 10 }), foregroundStyle("secondary"), lineLimit(1)]}
          />
        </HStack>
      ) : null}
    </VStack>
  );
}

export default createWidget<BotWidgetProps, BotWidgetConfiguration>("BotWidget", botWidgetLayout);
