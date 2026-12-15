import {
  botAttention,
  type BotAttention,
  type BotRow,
} from "@t3tools/client-runtime/state/bot-list";
import {
  addSidebarSection,
  moveSidebarSection,
  organizeSidebar,
  placeSidebarItem,
  removeSidebarSection,
  renameSidebarSection,
  setSidebarSectionCollapsed,
  sidebarBotKey,
  sidebarSectionTitle,
} from "@t3tools/client-runtime/state/sidebar-sections";
import { type SidebarLayout, type SidebarSection, SidebarSectionId } from "@t3tools/contracts";
import type { MenuAction } from "@react-native-menu/menu";
import { createContext, use } from "react";
import { Platform, Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { Menu } from "../../components/ui/Menu";
import { cn } from "../../lib/cn";
import { uuidv4 } from "../../lib/uuid";
import { useSidebarLayout } from "../../state/sidebarLayout";

export interface SidebarSectionsApi {
  readonly layout: SidebarLayout;
  readonly update: (change: (layout: SidebarLayout) => SidebarLayout) => void;
}

export const SidebarSectionsContext = createContext<SidebarSectionsApi | null>(null);

export const ATTENTION_DOT_CLASS: Record<BotAttention, string> = {
  "needs-you": "bg-warning-foreground",
  unread: "bg-primary",
};

/** One row of the bot list: a section header, a bot, or the "Bots" header. */
export type BotSidebarItem =
  | {
      readonly type: "section";
      readonly key: string;
      readonly section: SidebarSection;
      readonly index: number;
      readonly itemCount: number;
      readonly attention: BotAttention | null;
    }
  | { readonly type: "bot"; readonly key: string; readonly row: BotRow }
  | { readonly type: "bots-header"; readonly key: string };

/**
 * The bot list as rows: the viewer's sections with their bots, then the bots in none.
 * A search lists matching bots alone, as before sections.
 */
export function useBotSidebarItems(input: {
  readonly rows: ReadonlyArray<BotRow>;
  readonly listed: ReadonlyArray<BotRow>;
  readonly searchQuery: string;
}) {
  const { layout, update } = useSidebarLayout();
  const api: SidebarSectionsApi = { layout, update };
  const bot = (row: BotRow): BotSidebarItem => ({ type: "bot", key: `bot:${row.key}`, row });
  if (input.searchQuery.trim().length > 0 || layout.sections.length === 0) {
    return { api, items: input.listed.map(bot) };
  }
  const organized = organizeSidebar(
    layout,
    input.rows.map((row) => ({ sidebarKey: sidebarBotKey(row.environmentId, row.projectId), row })),
  );
  const placedKeys = new Set(
    organized.sections.flatMap((entry) => entry.items.map((item) => item.sidebarKey)),
  );
  const unsorted = input.listed.filter(
    (row) => !placedKeys.has(sidebarBotKey(row.environmentId, row.projectId)),
  );
  const items: BotSidebarItem[] = [];
  organized.sections.forEach(({ section, items: entries }, index) => {
    items.push({
      type: "section",
      key: `section:${section.id}`,
      section,
      index,
      itemCount: entries.length,
      attention: sectionAttention(entries.map((entry) => botAttention(entry.row))),
    });
    if (section.collapsed) return;
    for (const entry of entries) {
      items.push({ type: "bot", key: `${section.id}:${entry.sidebarKey}`, row: entry.row });
    }
  });
  if (unsorted.length > 0) items.push({ type: "bots-header", key: "bots-header" });
  items.push(...unsorted.map(bot));
  return { api, items };
}

function sectionAttention(attentions: ReadonlyArray<BotAttention | null>): BotAttention | null {
  if (attentions.includes("needs-you")) return "needs-you";
  return attentions.includes("unread") ? "unread" : null;
}

function promptSectionName(title: string, initialValue: string, onName: (name: string) => void) {
  Dialog.prompt({
    title,
    placeholder: "Section name",
    initialValue,
    confirmText: "Save",
    onConfirm: (value) => {
      const name = sidebarSectionTitle(value);
      if (name !== null) onName(name);
    },
  });
}

/** Asks for a name, then adds a section holding `items`. */
export function createSidebarSection(api: SidebarSectionsApi, items: ReadonlyArray<string> = []) {
  promptSectionName("New section", "", (title) =>
    api.update((layout) =>
      addSidebarSection(layout, { id: SidebarSectionId.make(uuidv4()), title }, items),
    ),
  );
}

const MOVE_NEW = "move-section:new";
const MOVE_NONE = "move-section:none";
const MOVE_PREFIX = "move-section:to:";

/** "Move to section" for a bot's long-press menu; nothing outside the bot list. */
export function useMoveToSectionAction(key: string) {
  const api = use(SidebarSectionsContext);
  if (api === null) return { actions: [] as MenuAction[], handle: (_event: string) => false };
  const current = api.layout.sections.find((section) => section.items.includes(key)) ?? null;
  const subactions: MenuAction[] = [
    ...api.layout.sections.map((section): MenuAction => ({
      id: `${MOVE_PREFIX}${section.id}`,
      title: section.title,
      state: section.id === current?.id ? "on" : "off",
    })),
    {
      id: MOVE_NEW,
      title: "New section…",
      image: Platform.OS === "ios" ? "plus" : "add",
    },
    ...(current === null
      ? []
      : [
          {
            id: MOVE_NONE,
            title: `Remove from ${current.title}`,
            attributes: { destructive: true },
          },
        ]),
  ];
  const actions: MenuAction[] = [
    {
      id: "move-section",
      title: "Move to section",
      image: Platform.OS === "ios" ? "folder" : "folder",
      subactions,
    },
  ];
  const handle = (event: string) => {
    if (event === MOVE_NEW) createSidebarSection(api, [key]);
    else if (event === MOVE_NONE) api.update((layout) => placeSidebarItem(layout, key, null));
    else if (event.startsWith(MOVE_PREFIX)) {
      const sectionId = SidebarSectionId.make(event.slice(MOVE_PREFIX.length));
      api.update((layout) => placeSidebarItem(layout, key, { sectionId, beforeKey: null }));
    } else return false;
    return true;
  };
  return { actions, handle };
}

/** A section's header: tap to fold it, long-press to rename, reorder or delete it. */
export function SidebarSectionHeaderRow(props: {
  readonly item: Extract<BotSidebarItem, { type: "section" }>;
}) {
  const api = use(SidebarSectionsContext);
  const { section, index } = props.item;
  if (api === null) return null;
  const count = api.layout.sections.length;
  const actions: MenuAction[] = [
    { id: "rename", title: "Rename", image: Platform.OS === "ios" ? "pencil" : "edit" },
    ...(index > 0
      ? [{ id: "up", title: "Move up", image: Platform.OS === "ios" ? "arrow.up" : "arrow_upward" }]
      : []),
    ...(index < count - 1
      ? [
          {
            id: "down",
            title: "Move down",
            image: Platform.OS === "ios" ? "arrow.down" : "arrow_downward",
          },
        ]
      : []),
    {
      id: "delete",
      title: "Delete section",
      image: Platform.OS === "ios" ? "trash" : "delete",
      attributes: { destructive: true },
    },
  ];
  return (
    <Menu
      actions={actions}
      shouldOpenOnLongPress
      onPressAction={({ nativeEvent }) => {
        const event = nativeEvent.event;
        if (event === "rename") {
          promptSectionName("Rename section", section.title, (title) =>
            api.update((layout) => renameSidebarSection(layout, section.id, title)),
          );
        }
        if (event === "up")
          api.update((layout) => moveSidebarSection(layout, section.id, index - 1));
        if (event === "down") {
          api.update((layout) => moveSidebarSection(layout, section.id, index + 1));
        }
        if (event === "delete") api.update((layout) => removeSidebarSection(layout, section.id));
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={section.title}
        accessibilityState={{ expanded: !section.collapsed }}
        className="mt-3 min-h-9 flex-row items-center gap-2 rounded-xl pr-2 pl-2 active:opacity-70"
        onPress={() =>
          api.update((layout) => setSidebarSectionCollapsed(layout, section.id, !section.collapsed))
        }
      >
        <Text
          numberOfLines={1}
          className="min-w-0 flex-1 font-t3-bold text-sm text-foreground-muted"
        >
          {section.title}
        </Text>
        {section.collapsed ? (
          <View className="flex-row items-center gap-1.5">
            {props.item.attention === null ? null : (
              <View
                className={cn("size-2 rounded-full", ATTENTION_DOT_CLASS[props.item.attention])}
              />
            )}
            <Text className="text-sm tabular-nums text-foreground-muted">
              {props.item.itemCount}
            </Text>
          </View>
        ) : null}
        <SymbolView
          name={section.collapsed ? "chevron.right" : "chevron.down"}
          size={12}
          tintColorClassName="accent-foreground-muted"
        />
      </Pressable>
    </Menu>
  );
}

/** Over the bots in no section, once there are sections. */
export function BotsHeaderRow() {
  return (
    <View className="mt-3 min-h-9 justify-center pl-2">
      <Text className="font-t3-bold text-sm text-foreground-muted">Bots</Text>
    </View>
  );
}

/** At the end of the list: start a section. */
export function NewSectionRow(props: { readonly searchQuery: string }) {
  const api = use(SidebarSectionsContext);
  // Until the first section exists, a bot's long-press "Move to section" makes one.
  if (api === null || api.layout.sections.length === 0 || props.searchQuery.trim().length > 0) {
    return null;
  }
  return (
    <Pressable
      accessibilityRole="button"
      className="mt-3 min-h-[44px] flex-row items-center gap-2 self-start rounded-xl px-2 active:opacity-70"
      onPress={() => createSidebarSection(api)}
    >
      <SymbolView name="plus" size={14} tintColorClassName="accent-foreground-muted" />
      <Text className="text-sm text-foreground-muted">New section</Text>
    </Pressable>
  );
}
