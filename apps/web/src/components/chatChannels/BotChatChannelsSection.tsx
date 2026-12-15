import { useAtomValue } from "@effect/atom-react";
import { connectorFailureMessage } from "@t3tools/client-runtime/connectors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { useId, useState } from "react";

import { chatChannelEnvironment, useChatChannelLinks } from "../../state/chatChannels";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { toastManager } from "../ui/toast";

/** Puts the bot in outside messengers, where anyone in a chat with it can talk to it. */
export function BotChatChannelsSection(props: {
  readonly bot: EnvironmentProject;
  /** Names the machine when the bot has checkouts on several. */
  readonly environmentLabel?: string | null;
}) {
  const { bot } = props;
  const { links, loaded, error } = useChatChannelLinks(bot.environmentId);
  const allowed = useAtomValue(chatChannelEnvironment.link.permissionAtom(bot.environmentId));
  const unlink = useAtomCommand(chatChannelEnvironment.unlink, { reportFailure: false });
  const [connecting, setConnecting] = useState(false);
  const telegram = links.find((link) => link.projectId === bot.id && link.channel === "telegram");

  const disconnect = async () => {
    const result = await unlink({
      environmentId: bot.environmentId,
      input: { projectId: bot.id, channel: "telegram" },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add({
        type: "error",
        title: "Could not disconnect Telegram",
        description: connectorFailureMessage(squashAtomCommandFailure(result)),
      });
    }
  };

  return (
    <SettingsSection
      title={props.environmentLabel ? `Chat apps on ${props.environmentLabel}` : "Chat apps"}
    >
      {!loaded ? (
        <SettingsRow title={error ?? "Loading chat apps…"} />
      ) : (
        <SettingsRow
          title={
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="min-w-0 truncate">Telegram</span>
              {telegram === undefined ? null : (
                <Badge variant={telegram.status === "connected" ? "success" : "error"}>
                  {telegram.status === "connected" ? telegram.accountLabel : "Error"}
                </Badge>
              )}
            </span>
          }
          description={
            telegram === undefined
              ? `Add ${bot.title} to Telegram chats. Anyone in a chat can talk to it; in groups it answers when named or replied to. Each chat gets its own conversation, sandboxed to its home folder, with only shared connectors.`
              : telegram.status === "error"
                ? (telegram.statusDetail ?? "Telegram stopped answering.")
                : `Add ${telegram.accountLabel} to a group, or message it directly.`
          }
          control={
            telegram === undefined ? (
              <Button
                size="xs"
                variant="outline"
                disabled={!allowed}
                onClick={() => setConnecting(true)}
              >
                Connect
              </Button>
            ) : (
              <div className="flex items-center gap-1">
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={!allowed}
                  onClick={() => setConnecting(true)}
                >
                  Change token
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={!allowed}
                  onClick={() => void disconnect()}
                >
                  Disconnect
                </Button>
              </div>
            )
          }
        />
      )}
      {connecting ? <TelegramTokenDialog bot={bot} onClose={() => setConnecting(false)} /> : null}
    </SettingsSection>
  );
}

function TelegramTokenDialog(props: {
  readonly bot: EnvironmentProject;
  readonly onClose: () => void;
}) {
  const formId = useId();
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const link = useAtomCommand(chatChannelEnvironment.link, { reportFailure: false });
  const trimmed = token.trim();

  const save = async () => {
    if (trimmed.length === 0 || busy) return;
    setBusy(true);
    const result = await link({
      environmentId: props.bot.environmentId,
      input: { projectId: props.bot.id, channel: "telegram", token: trimmed },
    });
    setBusy(false);
    if (result._tag === "Success") {
      toastManager.add({
        type: "success",
        title: `${props.bot.title} is on Telegram as ${result.value.accountLabel}`,
      });
      props.onClose();
    } else if (!isAtomCommandInterrupted(result)) {
      setError(connectorFailureMessage(squashAtomCommandFailure(result)));
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) props.onClose();
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>Connect {props.bot.title} to Telegram</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <form
            id={formId}
            className="grid gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <p className="text-sm text-muted-foreground">
              In Telegram, message{" "}
              <a
                className="underline"
                href="https://t.me/BotFather"
                target="_blank"
                rel="noreferrer"
              >
                @BotFather
              </a>
              , send /newbot and paste the token it gives you. The token stays on this machine.
            </p>
            <Label htmlFor={`${formId}-token`}>Bot token</Label>
            <Input
              id={`${formId}-token`}
              type="password"
              autoComplete="off"
              value={token}
              placeholder="123456789:AA…"
              onChange={(event) => setToken(event.target.value)}
              disabled={busy}
              autoFocus
            />
            {error !== null ? (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            ) : null}
          </form>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="outline" disabled={busy} onClick={props.onClose}>
            Cancel
          </Button>
          <Button type="submit" form={formId} disabled={busy || trimmed.length === 0}>
            Connect
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
