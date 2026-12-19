import { useRoute } from "@react-navigation/native";
import { createContext, use, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";

import { withNativeGlassHeaderItem } from "../layout/native-glass-header-items";
import { useWorkspaceMenuNavigation } from "./useSystemWorkspaceTabBar";
import { WorkspaceMenu } from "./WorkspaceMenu";

/** Header options for a page the menu opened: it replaces the stack, so there is no Back. */
export const MENU_ROOT_HEADER_OPTIONS = {
  headerBackVisible: false,
  gestureEnabled: false,
} as const;

/** Whether this page was opened from the phone's menu, which shows the menu in Back's place. */
export function useIsMenuRoot() {
  const params = useRoute().params as { readonly menuRoot?: unknown } | undefined;
  return useWorkspaceMenuNavigation() && params?.menuRoot === "1";
}

const OpenMenuContext = createContext<(() => void) | null>(null);

/** A page the menu opened: swiping right anywhere on it opens the menu. */
export function MenuRootScreen(props: { readonly children: ReactNode }) {
  const menuRoot = useIsMenuRoot();
  const [open, setOpen] = useState(false);
  if (!menuRoot) return props.children;
  return (
    <OpenMenuContext value={() => setOpen(true)}>
      <WorkspaceMenu open={open} onOpen={() => setOpen(true)} onClose={() => setOpen(false)}>
        {props.children}
      </WorkspaceMenu>
    </OpenMenuContext>
  );
}

/** Whether this page sits inside a `MenuRootScreen`, so its header shows the menu button. */
export function useHasMenuButton() {
  return use(OpenMenuContext) !== null;
}

/** The menu button with a count beside it, like the one on Messages' back button. */
function MenuButtonWithCount(props: { readonly count: number; readonly onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Menu, ${props.count} unread`}
      onPress={props.onPress}
      className="h-11 flex-row items-center gap-2 px-2.5 active:opacity-60"
    >
      <SymbolView
        name="line.3.horizontal"
        size={19}
        tintColorClassName="accent-foreground"
        type="monochrome"
      />
      <View className="h-6 min-w-6 items-center justify-center rounded-full bg-foreground px-1.5">
        <Text className="font-t3-bold text-sm text-screen tabular-nums">
          {props.count > 99 ? "99+" : props.count}
        </Text>
      </View>
    </Pressable>
  );
}

/**
 * Header options for a page inside a `MenuRootScreen`, or null outside one: no Back, and the menu
 * button in its place, with `unreadCount` beside it when there is one. They carry the button
 * themselves, so a header re-applying its own left items can't drop it.
 */
export function useMenuRootHeaderOptions(unreadCount = 0) {
  const openMenu = use(OpenMenuContext);
  if (!openMenu) return null;
  return {
    ...MENU_ROOT_HEADER_OPTIONS,
    unstable_headerLeftItems: () => [
      unreadCount > 0
        ? {
            type: "custom" as const,
            identifier: "workspace-menu",
            element: <MenuButtonWithCount count={unreadCount} onPress={openMenu} />,
          }
        : withNativeGlassHeaderItem({
            accessibilityLabel: "Menu",
            icon: { name: "line.3.horizontal", type: "sfSymbol" as const },
            identifier: "workspace-menu",
            onPress: openMenu,
            type: "button" as const,
          }),
    ],
  };
}
