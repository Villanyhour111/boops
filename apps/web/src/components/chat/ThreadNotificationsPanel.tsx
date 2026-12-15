import { BellIcon } from "lucide-react";
import { useState } from "react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import {
  desktopNotificationsSupported,
  hasDesktopNotifications,
  requestDesktopNotifications,
} from "../../threadNotifications";
import { Switch } from "../ui/switch";
import { ThreadDetailsSection } from "./ThreadDetailsSection";
import {
  THREAD_DETAILS_PANEL_ICON_CLASS,
  THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS,
  THREAD_DETAILS_PANEL_ROW_TEXT_CLASS,
} from "./threadDetailsPanelStyles";

/**
 * System alerts for this device. They are not per bot, so the row says so; Settings keeps the
 * sound choices.
 */
export function ThreadNotificationsPanel() {
  const mode = useClientSettings((settings) => settings.notificationMode);
  const [requesting, setRequesting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  if (!desktopNotificationsSupported()) return null;
  // Read at render: a denied or revoked permission turns the row off even when the setting is on.
  const enabled = hasDesktopNotifications(mode) && Notification.permission === "granted";

  const toggle = async (on: boolean) => {
    setProblem(null);
    if (!on) {
      updateClientSettings({
        notificationMode: mode === "notifications-and-sound" ? "sound" : "off",
      });
      return;
    }
    setRequesting(true);
    const reason = await requestDesktopNotifications();
    setRequesting(false);
    if (reason !== null) {
      setProblem(reason);
      return;
    }
    updateClientSettings({
      notificationMode:
        mode === "sound" || mode === "notifications-and-sound"
          ? "notifications-and-sound"
          : "notifications",
    });
  };

  return (
    <ThreadDetailsSection headingId="thread-details-notifications-heading" title="Notifications">
      <label
        className={cn(
          "flex min-h-8 cursor-pointer items-center py-1",
          THREAD_DETAILS_PANEL_ROW_TEXT_CLASS,
          THREAD_DETAILS_PANEL_ROW_CONTENT_CLASS,
        )}
      >
        <BellIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} aria-hidden />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate">Desktop notifications</span>
          <span className="truncate text-2xs font-normal text-muted-foreground">
            All bots, on this device
          </span>
        </span>
        <Switch checked={enabled} disabled={requesting} onCheckedChange={(on) => void toggle(on)} />
      </label>
      {/* Kept last: the details card treats a section whose last child is empty as empty. */}
      {problem !== null ? (
        <p className="px-2.5 py-1.5 text-2xs text-muted-foreground">{problem}</p>
      ) : null}
    </ThreadDetailsSection>
  );
}
