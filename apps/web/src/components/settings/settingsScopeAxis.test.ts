import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { resolveSettingsScope } from "./settingsScope";
import {
  selectEnvironmentAxis,
  selectProjectAxis,
  selectSingleEnvironmentScope,
} from "./settingsScopeAxis";

describe("settings scope axes", () => {
  it("keeps connector settings independent of a stale bot selection", () => {
    const machine = EnvironmentId.make("remote");
    const environments = [
      { environmentId: machine, label: "Remote", connection: { phase: "connected" as const } },
    ];
    for (const search of [
      { project: "removed" },
      { project: "removed", machine, checkout: "missing" },
    ]) {
      const scope = resolveSettingsScope(search, [], environments);
      expect(selectSingleEnvironmentScope(search, scope, environments, null, true)).toEqual({
        machine,
      });
      expect(selectSingleEnvironmentScope(search, scope, environments, null)).toEqual(search);
    }
  });

  it("drops a checkout narrowing from older links when either axis changes", () => {
    const checkout = { project: "app", checkout: "app@first", machine: "first" };
    expect(selectEnvironmentAxis(checkout, "second")).toEqual({
      project: "app",
      machine: "second",
    });
    expect(selectProjectAxis(checkout, "app")).toEqual({ project: "app", machine: "first" });
  });
});
