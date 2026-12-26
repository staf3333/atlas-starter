const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

// The Focus and Life state machines, types and decoders live in the web app and are platform-free; share them as
// `atlas-focus/*`, `atlas-life/*`, `atlas-drills/*`, `atlas-learn/*`, `atlas-finance/*` and, for top-level modules such as `review`, `atlas-lib/*`. Life imports Focus analytics by relative path, so the whole lib/ tree is watched.
const lib = path.resolve(__dirname, "../web/lib");
config.watchFolders = [...(config.watchFolders ?? []), lib];
config.resolver.extraNodeModules = {
  ...config.resolver.extraNodeModules,
  "atlas-focus": path.join(lib, "focus"),
  "atlas-life": path.join(lib, "life"),
  "atlas-drills": path.join(lib, "drills"),
  "atlas-learn": path.join(lib, "learn"),
  "atlas-finance": path.join(lib, "finance"),
  "atlas-lib": lib
};

module.exports = config;
