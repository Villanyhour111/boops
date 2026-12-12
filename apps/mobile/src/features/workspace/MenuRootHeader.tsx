import { useRoute } from "@react-navigation/native";
import { useState } from "react";

import { Toolbar } from "../../components/ui/Toolbar";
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

/** The menu button in Back's place, and the menu it opens. */
export function MenuRootButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Toolbar placement="left">
        <Toolbar.Button
          identifier="workspace-menu"
          accessibilityLabel="Menu"
          icon="line.3.horizontal"
          onPress={() => setOpen(true)}
        />
      </Toolbar>
      <WorkspaceMenu open={open} onOpen={() => setOpen(true)} onClose={() => setOpen(false)} />
    </>
  );
}
