const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

// The Focus state machine, types and decoders live in the web app and are platform-free; share them as `atlas-focus/*`.
const focus = path.resolve(__dirname, "../web/lib/focus");
config.watchFolders = [...(config.watchFolders ?? []), focus];
config.resolver.extraNodeModules = { ...config.resolver.extraNodeModules, "atlas-focus": focus };

module.exports = config;
