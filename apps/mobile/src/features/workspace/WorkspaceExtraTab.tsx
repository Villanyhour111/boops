import { NativeStackScreenOptions } from "../../native/StackHeader";
import { ArtifactsTabScreen } from "../artifacts/ArtifactsTabScreen";
import { HomeFeedScreen } from "../home-feed/HomeFeedScreen";
import { UsageRouteScreen } from "../usage/UsageRouteScreen";
import type { WorkspaceTab } from "./workspace-tabs-state";

export function WorkspaceExtraTab(props: { tab: Exclude<WorkspaceTab, "threads"> }) {
  return (
    <>
      <NativeStackScreenOptions options={{ headerSearchBarOptions: undefined }} />
      {props.tab === "artifacts" ? (
        <ArtifactsTabScreen />
      ) : props.tab === "feed" ? (
        <HomeFeedScreen />
      ) : (
        <UsageRouteScreen workspace />
      )}
    </>
  );
}
