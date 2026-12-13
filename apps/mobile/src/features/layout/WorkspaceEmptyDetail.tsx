import { SymbolView } from "../../components/ui/AppSymbol";
import { Platform, Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { AddBotButton } from "../../components/AddBotButton";
import { FloatingActionButton } from "../../components/ui/FloatingActionButton";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenContent } from "../../components/ui/ScreenContent";
import type { WorkspaceTab } from "../workspace/workspace-tabs-state";

export function WorkspaceEmptyDetail(props: {
  readonly tab?: WorkspaceTab | "settings";
  readonly onAddBot?: () => void;
  readonly onAddConnection?: () => void;
}) {
  const settings = props.tab === "settings";
  if (props.tab === "usage" || props.tab === "artifacts" || props.tab === "feed")
    return <View className="flex-1 bg-screen" />;
  return (
    <ScreenContent surface="screen">
      <View
        className={
          Platform.OS === "android"
            ? "flex-1 items-center justify-center px-10"
            : "flex-1 items-center justify-center bg-screen px-10"
        }
      >
        {props.onAddConnection ? (
          <View className="w-full max-w-[430px]">
            <EmptyState
              title="No environments connected"
              detail="Add an environment to load the bots running on it."
              variant="plain"
              action={
                <FloatingActionButton
                  label="Add environment"
                  icon="plus"
                  variant="extended"
                  tone="primary"
                  onPress={props.onAddConnection}
                />
              }
            />
          </View>
        ) : (
          <View className="max-w-[360px] items-center gap-3">
            <SymbolView
              name="sidebar.left"
              size={34}
              tintColorClassName="accent-icon-subtle"
              type="hierarchical"
            />
            <Text className="text-center text-xl font-t3-bold">
              {settings ? "Select a setting" : "Select a bot"}
            </Text>
            <Text className="text-center text-base text-foreground-muted">
              {settings ? "Choose a page from the sidebar." : "Choose a bot from the sidebar."}
            </Text>
            {props.onAddBot && !settings ? (
              Platform.OS === "android" ? (
                <AddBotButton extended className="mt-2" onPress={props.onAddBot} />
              ) : (
                <Pressable
                  accessibilityRole="button"
                  className="mt-2 flex-row items-center gap-2 rounded-full bg-primary px-5 py-3 active:opacity-70"
                  onPress={props.onAddBot}
                >
                  <Text className="text-base font-t3-bold text-primary-foreground">Add bot</Text>
                </Pressable>
              )
            ) : null}
          </View>
        )}
      </View>
    </ScreenContent>
  );
}
