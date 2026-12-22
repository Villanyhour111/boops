import type { BotRow } from "@t3tools/client-runtime/state/bot-list";
import type { HomeFeedCardContent, HomeFeedTone } from "@t3tools/contracts";
import { furLookFor } from "@t3tools/shared/furAvatar";
import { useState } from "react";
import { Pressable, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useNowMinuteMs } from "../../lib/clock";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useAllArtifacts } from "../../state/artifacts";
import type { EnvironmentHomeFeedCard } from "../../state/homeFeed";
import { ArtifactThumbnail } from "../artifacts/ArtifactThumbnail";
import { BotAvatarSlot } from "../bots/BotAvatarSlot";
import { CardMenu, type CardActions } from "./CardMenu";
import { feedAge, linkDomain } from "./homeFeedPresentation";
import { SwipeRow } from "./SwipeRow";

const TONES: Record<HomeFeedTone, { readonly icon: AppSymbolName; readonly tint: string } | null> =
  {
    info: null,
    warning: { icon: "exclamationmark.triangle", tint: "accent-warning-foreground" },
    success: { icon: "checkmark.circle", tint: "accent-adaptive-emerald-600-400" },
    celebrate: { icon: "sparkles", tint: "accent-adaptive-violet-600-400" },
  };

const openUrl = (url: string) => void tryOpenExternalUrl(url, "markdown-link");

/** Something to read, said by its bot: a note, a link, or a digest. */
export function NoteRow(props: {
  readonly item: EnvironmentHomeFeedCard;
  readonly bot: BotRow | null;
  readonly actions: CardActions;
}) {
  const { item, bot } = props;
  const { content } = item.card;
  const now = useNowMinuteMs();
  const tone = content.type === "note" && content.tone ? TONES[content.tone] : null;
  const url = content.type === "link" ? content.url : null;
  const body = "body" in content ? content.body : undefined;
  return (
    <SwipeRow item={item} actions={props.actions}>
      <View className="flex-row gap-3 px-5 py-2.5">
        {bot ? (
          <BotAvatarSlot
            avatar={bot.avatar}
            name={bot.name}
            status="idle"
            size={36}
            animate={false}
          />
        ) : (
          <View className="size-9 rounded-full bg-foreground/8" />
        )}
        <View className="min-w-0 flex-1">
          <CardMenu item={item} bot={bot} actions={props.actions} longPress>
            <Pressable
              accessibilityRole={url === null ? "button" : "link"}
              className="active:opacity-70"
              onPress={() => {
                if (url !== null) openUrl(url);
                else if (bot) props.actions.openBot(bot);
              }}
            >
              <View className="flex-row gap-1.5">
                {tone ? (
                  <View className="pt-[3px]">
                    <SymbolView name={tone.icon} size={16} tintColorClassName={tone.tint} />
                  </View>
                ) : null}
                <Text className="min-w-0 flex-1 font-t3-semibold leading-snug">
                  {content.title}
                </Text>
              </View>
              {body ? (
                <Text textRole="footnote" className="mt-0.5 text-foreground/75">
                  {body}
                </Text>
              ) : null}
              <Text textRole="label" numberOfLines={1} className="mt-1 text-foreground-muted">
                {[
                  bot?.name ?? "A bot",
                  feedAge(item.card.updatedAt, now),
                  url === null ? null : linkDomain(url),
                ]
                  .filter((part) => part !== null)
                  .join(" · ")}
              </Text>
            </Pressable>
          </CardMenu>
          {content.type === "digest" ? <DigestEntries content={content} /> : null}
        </View>
      </View>
    </SwipeRow>
  );
}

function DigestEntries(props: {
  readonly content: Extract<HomeFeedCardContent, { type: "digest" }>;
}) {
  return (
    <View className="mt-1">
      {props.content.entries.map(({ title, body, url }) => (
        <Pressable
          key={`${title}:${url ?? ""}`}
          accessibilityRole={url ? "link" : undefined}
          accessibilityLabel={[title, body].filter(Boolean).join(", ")}
          disabled={!url}
          className="min-h-11 flex-row items-center gap-2 border-t border-foreground/8 py-2 active:opacity-60"
          onPress={() => {
            if (url) openUrl(url);
          }}
        >
          <View className="min-w-0 flex-1">
            <Text textRole="footnote" className="font-t3-medium">
              {title}
            </Text>
            {body ? (
              <Text textRole="label" className="text-foreground/75">
                {body}
              </Text>
            ) : null}
          </View>
          {url ? (
            <SymbolView name="arrow.up.right" size={12} tintColorClassName="accent-icon-muted" />
          ) : null}
        </Pressable>
      ))}
    </View>
  );
}

/** A number or a page at a glance, two to a row. */
export function NewsTile(props: {
  readonly item: EnvironmentHomeFeedCard;
  readonly bot: BotRow | null;
  readonly actions: CardActions;
  readonly onOpenArtifact: (item: EnvironmentHomeFeedCard, artifactId: string) => void;
}) {
  const { item, bot } = props;
  const { content } = item.card;
  if (content.type !== "metric" && content.type !== "artifact") return null;
  return (
    <CardMenu item={item} bot={bot} actions={props.actions} longPress fill>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[
          content.title,
          content.type === "metric" ? content.value : null,
          content.type === "metric" ? content.change : null,
          bot?.name,
        ]
          .filter(Boolean)
          .join(", ")}
        className="min-h-[150px] flex-1 rounded-[22px] bg-grouped-card p-3.5 active:opacity-80"
        onPress={() => {
          if (content.type === "artifact") props.onOpenArtifact(item, content.artifactId);
          else if (bot) props.actions.openBot(bot);
        }}
      >
        {content.type === "metric" ? (
          <>
            <Text textRole="label" numberOfLines={2} className="font-t3-medium text-foreground/75">
              {content.title}
            </Text>
            <Text
              textRole="largeTitle"
              numberOfLines={1}
              adjustsFontSizeToFit
              className="mt-0.5 font-t3-bold tabular-nums"
            >
              {content.value}
            </Text>
            {content.points && content.points.length > 1 ? (
              <Sparkline
                points={content.points}
                color={bot ? furLookFor(bot.avatar, bot.name).coat : "#888888"}
              />
            ) : null}
            <TileFoot bot={bot} text={content.change ?? content.body ?? ""} />
          </>
        ) : (
          <>
            <TileThumbnail item={item} artifactId={content.artifactId} />
            <TileFoot bot={bot} text={content.title} strong />
          </>
        )}
      </Pressable>
    </CardMenu>
  );
}

function TileFoot(props: {
  readonly bot: BotRow | null;
  readonly text: string;
  readonly strong?: boolean;
}) {
  return (
    <View className="mt-auto flex-row items-end gap-2 pt-2.5">
      <Text
        textRole="label"
        numberOfLines={3}
        className={
          props.strong
            ? "min-w-0 flex-1 font-t3-semibold"
            : "min-w-0 flex-1 text-foreground/75 tabular-nums"
        }
      >
        {props.text}
      </Text>
      {props.bot ? (
        <BotAvatarSlot
          avatar={props.bot.avatar}
          name={props.bot.name}
          status="idle"
          size={28}
          animate={false}
        />
      ) : null}
    </View>
  );
}

function TileThumbnail(props: {
  readonly item: EnvironmentHomeFeedCard;
  readonly artifactId: string;
}) {
  const { artifacts } = useAllArtifacts();
  const artifact = artifacts.find(
    (candidate) =>
      candidate.environmentId === props.item.environmentId &&
      candidate.artifact.id === props.artifactId,
  )?.artifact;
  return (
    <ArtifactThumbnail
      environmentId={props.item.environmentId}
      thumbnails={artifact?.versions.at(-1)?.thumbnails}
      iconSize={20}
      className="w-full rounded-xl"
    />
  );
}

const SPARK_HEIGHT = 30;

function Sparkline(props: { readonly points: ReadonlyArray<number>; readonly color: string }) {
  const [width, setWidth] = useState(0);
  const min = Math.min(...props.points);
  const range = Math.max(...props.points) - min || 1;
  const last = props.points.length - 1;
  const line = props.points
    .map((value, index) => {
      const x = 2 + (index / last) * Math.max(0, width - 4);
      const y = 3 + (1 - (value - min) / range) * (SPARK_HEIGHT - 6);
      return `${index === 0 ? "M" : "L"}${x},${y}`;
    })
    .join(" ");
  return (
    <View
      className="mt-2"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ height: SPARK_HEIGHT }}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      {width > 0 ? (
        <Svg width={width} height={SPARK_HEIGHT}>
          <Path
            d={line}
            fill="none"
            stroke={props.color}
            strokeWidth={2.4}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </Svg>
      ) : null}
    </View>
  );
}
