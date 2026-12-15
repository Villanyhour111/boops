import { useAtomValue } from "@effect/atom-react";
import { connectorFailureMessage } from "@t3tools/client-runtime/connectors";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useState } from "react";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { chatChannelEnvironment, useChatChannelLinks } from "../../state/chatChannels";
import { useAtomCommand } from "../../state/use-atom-command";
import { SettingsSection } from "../settings/components/SettingsSection";

/** Puts the bot in outside messengers, where anyone in a chat with it can talk to it. */
export function BotChatChannelsSection(props: {
  readonly bot: EnvironmentProject;
  /** Names the machine when the bot has checkouts on several. */
  readonly environmentLabel?: string | null;
}) {
  const { bot } = props;
  const { links, loaded, error } = useChatChannelLinks(bot.environmentId);
  const allowed = useAtomValue(chatChannelEnvironment.link.permissionAtom(bot.environmentId));
  const link = useAtomCommand(chatChannelEnvironment.link, { reportFailure: false });
  const unlink = useAtomCommand(chatChannelEnvironment.unlink, { reportFailure: false });
  const [busy, setBusy] = useState(false);
  const telegram = links.find((item) => item.projectId === bot.id && item.channel === "telegram");
  const input = { projectId: bot.id, channel: "telegram" as const };

  const run = async <A, E>(title: string, command: () => Promise<AtomCommandResult<A, E>>) => {
    setBusy(true);
    const result = await command();
    setBusy(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      Dialog.alert(title, connectorFailureMessage(squashAtomCommandFailure(result)));
    }
  };

  const askForToken = () =>
    Dialog.prompt({
      title: "Telegram bot token",
      message:
        "In Telegram, message @BotFather, send /newbot and paste the token it gives you. It stays on the server.",
      placeholder: "123456789:AA…",
      initialValue: "",
      confirmText: "Connect",
      onConfirm: (value) => {
        const token = value.trim();
        if (token.length === 0) return;
        void run("Could not connect Telegram", () =>
          link({ environmentId: bot.environmentId, input: { ...input, token } }),
        );
      },
    });

  const status =
    error ??
    (!loaded
      ? "Loading chat apps…"
      : telegram === undefined
        ? `Add ${bot.title} to Telegram chats. Anyone in a chat can talk to it; in groups it answers when named or replied to. Each chat gets its own conversation, sandboxed to its home folder, with only shared connectors.`
        : telegram.status === "error"
          ? `Telegram: ${telegram.statusDetail ?? "stopped answering"}.`
          : `On Telegram as ${telegram.accountLabel}. Add it to a group, or message it directly.`);

  return (
    <SettingsSection
      title={props.environmentLabel ? `Chat apps on ${props.environmentLabel}` : "Chat apps"}
    >
      <Text
        className={
          telegram?.status === "error"
            ? "p-4 text-base text-danger-foreground"
            : "p-4 text-base text-foreground-muted"
        }
      >
        {status}
      </Text>
      {loaded ? (
        <ListActionRow
          icon="bubble.left.and.bubble.right"
          label={telegram === undefined ? "Connect Telegram" : "Change Telegram token"}
          disabled={!allowed}
          loading={busy}
          onPress={askForToken}
        />
      ) : null}
      {telegram !== undefined ? (
        <ListActionRow
          icon="xmark.circle.fill"
          label="Disconnect Telegram"
          tone="danger"
          disabled={!allowed || busy}
          onPress={() =>
            Dialog.confirm({
              title: `Take ${bot.title} off Telegram?`,
              message: `${telegram.accountLabel} stops answering. Its chats' conversations stay in Boops.`,
              confirmText: "Disconnect",
              destructive: true,
              onConfirm: () =>
                void run("Could not disconnect Telegram", () =>
                  unlink({ environmentId: bot.environmentId, input }),
                ),
            })
          }
        />
      ) : null}
    </SettingsSection>
  );
}
