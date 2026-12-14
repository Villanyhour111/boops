/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = () => ({
  type: "watch",
  name: "BoopsWatch",
  displayName: "Boops",
  // Embedded in the iPhone app; watchOS requires the companion's bundle id as the prefix.
  bundleIdentifier: ".watchkitapp",
  deploymentTarget: "11.0",
  icon: "../../../../assets/prod/black-ios-1024.png",
  frameworks: ["SwiftUI", "AVFAudio", "CallKit", "WatchConnectivity"],
});
