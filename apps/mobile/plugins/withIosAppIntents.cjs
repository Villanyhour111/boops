"use strict";

// Compiles the Swift in plugins/app-intents into the main app target. Siri and Shortcuts only
// discover App Intents in the app target, an extension, or an `AppIntentsPackage` framework, not
// in the CocoaPods libraries local Expo modules build into. The T3AppIntents module carries the
// JS side.

const fs = require("fs");
const path = require("path");
const {
  IOSConfig,
  withDangerousMod,
  withInfoPlist,
  withXcodeProject,
} = require("expo/config-plugins");

const SOURCE_DIRECTORY = path.join(__dirname, "app-intents");
const SWIFT_FILES = fs.readdirSync(SOURCE_DIRECTORY).filter((file) => file.endsWith(".swift"));

/**
 * @param {import('expo/config').ExpoConfig} config
 * @param {{ appGroupId?: string }} props Without an App Group the bot list stays in the app's own container.
 */
module.exports = function withIosAppIntents(config, props = {}) {
  if (props.appGroupId) {
    config = withInfoPlist(config, (cfg) => {
      cfg.modResults.BoopsAppGroup = props.appGroupId;
      return cfg;
    });
  }
  config = withDangerousMod(config, [
    "ios",
    (cfg) => {
      const directory = path.join(cfg.modRequest.platformProjectRoot, cfg.modRequest.projectName);
      for (const file of SWIFT_FILES) {
        fs.copyFileSync(path.join(SOURCE_DIRECTORY, file), path.join(directory, file));
      }
      return cfg;
    },
  ]);
  return withXcodeProject(config, (cfg) => {
    const projectName = cfg.modRequest.projectName;
    // Debug builds otherwise move app code into <App>.debug.dylib, and Shortcuts then fails with
    // "Couldn't find AppShortcutsProvider" because it only looks in the main executable.
    const target = IOSConfig.XcodeUtils.getApplicationNativeTarget({
      project: cfg.modResults,
      projectName,
    });
    for (const [, configuration] of IOSConfig.XcodeUtils.getBuildConfigurationsForListId(
      cfg.modResults,
      target.target.buildConfigurationList,
    )) {
      configuration.buildSettings.ENABLE_DEBUG_DYLIB = "NO";
    }
    for (const file of SWIFT_FILES) {
      const filepath = `${projectName}/${file}`;
      if (cfg.modResults.hasFile(filepath)) continue;
      IOSConfig.XcodeUtils.addBuildSourceFileToGroup({
        filepath,
        groupName: projectName,
        project: cfg.modResults,
      });
    }
    return cfg;
  });
};
