const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

// The Focus and Life state machines, types and decoders live in the web app and are platform-free; share them as
// `atlas-focus/*` and `atlas-life/*`. Life imports Focus analytics by relative path, so the whole lib/ tree is watched.
const lib = path.resolve(__dirname, "../web/lib");
config.watchFolders = [...(config.watchFolders ?? []), lib];
config.resolver.extraNodeModules = {
  ...config.resolver.extraNodeModules,
  "atlas-focus": path.join(lib, "focus"),
  "atlas-life": path.join(lib, "life")
};

module.exports = config;
