import { EnvironmentId } from "@t3tools/contracts";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useState } from "react";
import { Platform, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar, type AppBarAction, type AppBarMenu } from "../../components/ui/AppBar";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { useArtifacts, useDeleteArtifact, useSetArtifactPinned } from "../../state/artifacts";
import { HtmlRenderPage } from "../threads/HtmlRenderWebView";
import { Toolbar } from "../../components/ui/Toolbar";

type ArtifactRouteScreenProps = StaticScreenProps<{
  readonly environmentId: string;
  readonly projectId: string;
  readonly artifactId: string;
  /** The version to open first; the latest when absent. */
  readonly version?: string;
}>;

/** One artifact, full screen, at a version the viewer picks. */
export function ArtifactRouteScreen(props: ArtifactRouteScreenProps) {
  const navigation = useNavigation();
  const params = props.route.params;
  const environmentId = EnvironmentId.make(params.environmentId);
  const { artifacts, loaded } = useArtifacts(environmentId);
  const artifact = artifacts.find((candidate) => candidate.id === params.artifactId) ?? null;
  const remove = useDeleteArtifact(environmentId);
  const setPinned = useSetArtifactPinned(environmentId);
  const [picked, setPicked] = useState<number | null>(
    params.version === undefined ? null : Number.parseInt(params.version, 10) || null,
  );
  const [deleting, setDeleting] = useState(false);
  const goBack = () => {
    if (navigation.canGoBack()) navigation.goBack();
  };

  const versions = artifact?.versions ?? [];
  const latest = versions.at(-1);
  const shown = versions.find((candidate) => candidate.version === picked) ?? latest;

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

  const menus: AppBarMenu[] =
    versions.length > 1 && shown !== undefined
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
          },
        ]
      : [];
  const pinned = artifact?.pinnedAt != null;
  const actions: AppBarAction[] = [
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
        />
      )}
    </View>
  );
}
