import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  type ArtifactShareVisibility,
  CommandId,
  ComposerContextId,
  EnvironmentId,
  MessageId,
  type ElementContextRecord,
  type ThreadId,
} from "@t3tools/contracts";
import {
  type ArtifactPointPick,
  artifactPointContextRecord,
  artifactPointMessageText,
  artifactPointThreadId,
} from "@t3tools/shared/artifactPoint";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { useState } from "react";
import { Platform, Share, View } from "react-native";
import { useResolveClassNames } from "uniwind";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar, type AppBarAction, type AppBarMenu } from "../../components/ui/AppBar";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { uuidv4 } from "../../lib/uuid";
import {
  useArtifacts,
  useDeleteArtifact,
  useOpenSharedArtifact,
  useSetArtifactPinned,
  useSetArtifactSharing,
} from "../../state/artifacts";
import { useProject, useThreadShell } from "../../state/entities";
import { enqueueThreadOutboxMessage } from "../../state/thread-outbox";
import { HtmlRenderPage } from "../threads/HtmlRenderWebView";
import { Toolbar } from "../../components/ui/Toolbar";
import { ArtifactPointSheet } from "./ArtifactPointSheet";

type ArtifactRouteScreenProps = StaticScreenProps<{
  readonly environmentId: string;
  readonly projectId: string;
  readonly artifactId: string;
  /** The version to open first; the latest when absent. */
  readonly version?: string;
}>;

/** Leaves model and modes unset so the thread's own settings apply. */
function queuePointMessage(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  record: ElementContextRecord,
  comment: string,
) {
  return enqueueThreadOutboxMessage({
    environmentId,
    threadId,
    messageId: MessageId.make(uuidv4()),
    commandId: CommandId.make(uuidv4()),
    text: artifactPointMessageText(record, comment),
    context: { version: 1, records: [record] },
    attachments: [],
    dispatchMode: "queue",
    createdAt: new Date().toISOString(),
  });
}

/** One artifact, full screen, at a version the viewer picks. */
export function ArtifactRouteScreen(props: ArtifactRouteScreenProps) {
  const navigation = useNavigation();
  const params = props.route.params;
  const environmentId = EnvironmentId.make(params.environmentId);
  const { artifacts, loaded } = useArtifacts(environmentId);
  const artifact = artifacts.find((candidate) => candidate.id === params.artifactId) ?? null;
  const remove = useDeleteArtifact(environmentId);
  const setPinned = useSetArtifactPinned(environmentId);
  const setSharing = useSetArtifactSharing(environmentId);
  const openShared = useOpenSharedArtifact(environmentId);
  const [picked, setPicked] = useState<number | null>(
    params.version === undefined ? null : Number.parseInt(params.version, 10) || null,
  );
  const [deleting, setDeleting] = useState(false);
  const [pointReady, setPointReady] = useState(false);
  const [pointMode, setPointMode] = useState(false);
  const [pointPick, setPointPick] = useState<ArtifactPointPick | null>(null);
  const { color: primaryColor } = useResolveClassNames("text-primary");
  const goBack = () => {
    if (navigation.canGoBack()) navigation.goBack();
  };

  const versions = artifact?.versions ?? [];
  const latest = versions.at(-1);
  const shown = versions.find((candidate) => candidate.version === picked) ?? latest;
  const project = useProject(
    artifact === null ? null : scopeProjectRef(environmentId, artifact.projectId),
  );
  const versionThread = useThreadShell(
    shown?.threadId == null ? null : scopeThreadRef(environmentId, shown.threadId),
  );
  const pointThreadId = artifactPointThreadId({
    versionThread,
    mainThreadId: project?.mainThreadId ?? null,
  });
  const canPoint = pointReady && pointThreadId !== null;
  const pointing = canPoint && pointMode;

  const sendPoint = async (comment: string): Promise<boolean> => {
    if (artifact === null || shown === undefined || pointThreadId === null || pointPick === null)
      return false;
    const record = artifactPointContextRecord({
      contextId: ComposerContextId.make(uuidv4()),
      artifactId: artifact.id,
      title: artifact.title,
      version: shown.version,
      pick: pointPick,
    });
    try {
      await queuePointMessage(environmentId, pointThreadId, record, comment);
    } catch (error) {
      Dialog.alert("Couldn’t send", error instanceof Error ? error.message : "An error occurred.");
      return false;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setPointPick(null);
    setPointMode(false);
    return true;
  };

  const confirmDelete = () => {
    if (artifact === null || remove === null) return;
    Dialog.confirm({
      title: `Delete “${artifact.title}”?`,
      message: "This deletes all versions, saved data and refresh routines. This can’t be undone.",
      confirmText: "Delete",
      destructive: true,
      onConfirm: () => {
        setDeleting(true);
        void remove({ environmentId, input: { artifactId: artifact.id } }).then((result) => {
          setDeleting(false);
          if (result._tag === "Success") goBack();
        });
      },
    });
  };

  const share = artifact?.share ?? null;
  const shareMenu: AppBarMenu | null =
    artifact === null || setSharing === null
      ? null
      : {
          title: "Share",
          icon:
            share === null
              ? "square.and.arrow.up"
              : share.visibility === "public"
                ? "globe"
                : { ios: "lock", android: "lock" },
          items: [
            {
              id: "visibility",
              title: "Who can open the link",
              inline: true,
              items: (
                [
                  [null, "Not shared"],
                  ["private", "Only you"],
                  ["public", "Anyone with the link"],
                ] as const satisfies ReadonlyArray<
                  readonly [ArtifactShareVisibility | null, string]
                >
              ).map(([visibility, title]) => ({
                id: visibility ?? "off",
                title,
                selected: (share?.visibility ?? null) === visibility,
                onPress: () =>
                  void setSharing({
                    environmentId,
                    input: { artifactId: artifact.id, visibility },
                  }),
              })),
            },
            ...(share === null
              ? []
              : [
                  {
                    id: "link",
                    inline: true,
                    items: [
                      {
                        id: "share-link",
                        title: "Share Link…",
                        icon: "square.and.arrow.up",
                        onPress: () => void Share.share({ message: share.url }),
                      },
                      ...(openShared === null
                        ? []
                        : [
                            {
                              id: "open-browser",
                              title: Platform.OS === "ios" ? "Open in Safari" : "Open in Browser",
                              subtitle: "Signs in that browser; add it to the Home Screen",
                              icon: "safari",
                              onPress: () =>
                                void openShared({
                                  environmentId,
                                  input: { artifactId: artifact.id },
                                }).then((result) => {
                                  if (result._tag === "Success") {
                                    void tryOpenExternalUrl(result.value.url, "html-render");
                                  }
                                }),
                            },
                          ]),
                    ],
                  },
                ]),
          ],
        };
  const menus: AppBarMenu[] = [
    ...(shareMenu === null ? [] : [shareMenu]),
    ...(versions.length > 1 && shown !== undefined
      ? [
          {
            title: "Version",
            icon: "clock",
            items: [...versions].reverse().map((candidate) => ({
              id: String(candidate.version),
              title:
                candidate === latest
                  ? `Version ${candidate.version} (latest)`
                  : `Version ${candidate.version}`,
              selected: candidate === shown,
              onPress: () => setPicked(candidate.version),
            })),
          } satisfies AppBarMenu,
        ]
      : []),
  ];
  const pinned = artifact?.pinnedAt != null;
  const actions: AppBarAction[] = [
    ...(canPoint
      ? ([
          {
            accessibilityLabel: pointMode ? "Stop pointing" : "Point at something",
            icon: pointMode ? "hand.point.up.left.fill" : "hand.point.up.left",
            selected: pointMode,
            ...(pointMode && primaryColor !== undefined ? { tintColor: primaryColor } : {}),
            onPress: () => {
              setPointMode(!pointMode);
              setPointPick(null);
            },
          },
        ] satisfies AppBarAction[])
      : []),
    ...(artifact !== null && setPinned !== null
      ? ([
          {
            accessibilityLabel: pinned ? "Unpin from menu" : "Pin to menu",
            icon: pinned ? "pin.slash" : "pin",
            selected: pinned,
            onPress: () =>
              void setPinned({
                environmentId,
                input: { artifactId: artifact.id, pinned: !pinned },
              }),
          },
        ] satisfies AppBarAction[])
      : []),
    ...(artifact !== null && remove !== null
      ? ([
          {
            accessibilityLabel: "Delete artifact",
            icon: "trash",
            destructive: true,
            loading: deleting,
            disabled: deleting,
            onPress: confirmDelete,
          },
        ] satisfies AppBarAction[])
      : []),
  ];

  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={artifact?.title ?? "Artifact"}
        subtitle={shown === undefined ? null : `Version ${shown.version}`}
        menus={menus}
        actions={actions}
        onBack={Platform.OS === "android" ? goBack : undefined}
      />
      {Platform.OS === "ios" ? (
        // A sheet over whatever opened it, like a browser view: closing returns there.
        <Toolbar placement="left">
          <Toolbar.Button
            identifier="artifact-close"
            accessibilityLabel="Close"
            icon="xmark"
            onPress={goBack}
          />
        </Toolbar>
      ) : null}
      {artifact === null || shown === undefined ? (
        loaded ? (
          <View className="flex-1 items-center justify-center">
            <EmptyState
              title="Artifact not found"
              detail="It may have been deleted, or its machine is offline."
              variant="plain"
            />
          </View>
        ) : (
          <View className="flex-1 items-center justify-center">
            <AppActivityIndicator />
          </View>
        )
      ) : (
        <HtmlRenderPage
          key={shown.attachmentId}
          artifactId={artifact.id}
          environmentId={environmentId}
          attachmentId={shown.attachmentId}
          title={artifact.title}
          nested={false}
          point={{
            mode: pointing,
            picked: pointPick !== null,
            onReady: (ready) => {
              setPointReady(ready);
              if (!ready) setPointPick(null);
            },
            onPick: setPointPick,
          }}
        />
      )}
      <ArtifactPointSheet
        pick={pointing ? pointPick : null}
        onSend={sendPoint}
        onClose={() => setPointPick(null)}
      />
    </View>
  );
}
