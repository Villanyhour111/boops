import { createFileRoute } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";

import { BotListPanel } from "../components/bots/BotSidebar";
import { openCreateBotDialog } from "../components/CreateBotDialog";
import { HomeFeed } from "../components/homeFeed/HomeFeed";
import { HostedEmptyState } from "../components/HostedEmptyState";
import { Button } from "../components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset, useSidebar } from "../components/ui/sidebar";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { isElectron } from "../env";
import { useBotRows } from "../hooks/useBotRows";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import { useAllEnvironmentShellsBootstrapped } from "../state/entities";
import { useEnvironments } from "../state/environments";

function ChatIndexRouteView() {
  const { authGateState } = Route.useRouteContext();
  const { environments, isReady } = useEnvironments();

  if (authGateState.status === "hosted-static") {
    if (!isReady) return null;
    if (environments.length === 0) return <HostedEmptyState />;
  }

  return <BotHome />;
}

/** The home feed; narrow layouts have no room for the sidebar, so they switch to the bot list here. */
function BotHome() {
  const { isMobile } = useSidebar();
  const hasBots = useBotRows().length > 0;
  // A pending environment cannot prove there are no bots.
  const bootstrapped = useAllEnvironmentShellsBootstrapped();
  const [mobileView, setMobileView] = useState<"feed" | "bots">("feed");
  const showBotList = isMobile && hasBots && mobileView === "bots";
  const contentArea = workspaceAreaProps("home", 1, "Home");
  return (
    <SidebarInset
      {...contentArea}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron}>
        {isMobile ? (
          <>
            {hasBots ? (
              <ToggleGroup
                aria-label="Home view"
                value={[mobileView]}
                onValueChange={(next) => {
                  const value = next[0];
                  if (value === "feed" || value === "bots") setMobileView(value);
                }}
              >
                <Toggle value="feed">Feed</Toggle>
                <Toggle value="bots">Bots</Toggle>
              </ToggleGroup>
            ) : (
              <h1 className="min-w-0 truncate text-sm font-medium">Bots</h1>
            )}
            <div className="flex-1" />
            {/* With no bots, the empty state below offers it. */}
            {showBotList ? (
              <Button size="sm" variant="outline" onClick={openCreateBotDialog}>
                <PlusIcon className="size-4" />
                Add bot
              </Button>
            ) : null}
          </>
        ) : null}
      </WorkspacePageHeader>
      {showBotList ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          <BotListPanel />
        </div>
      ) : hasBots ? (
        <HomeFeed />
      ) : bootstrapped ? (
        <Empty className="flex-1">
          <EmptyHeader>
            <EmptyTitle>No bots yet</EmptyTitle>
            <EmptyDescription>
              Add a bot to start talking to it from any of your devices.
            </EmptyDescription>
            <div className="mt-5 flex justify-center">
              <Button size="sm" onClick={openCreateBotDialog}>
                <PlusIcon className="size-4" />
                Add bot
              </Button>
            </div>
          </EmptyHeader>
        </Empty>
      ) : null}
    </SidebarInset>
  );
}

export const Route = createFileRoute("/_chat/")({
  component: ChatIndexRouteView,
});
