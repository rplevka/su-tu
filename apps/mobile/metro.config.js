const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname, {
  // Enable CSS support if needed
  isCSSEnabled: true,
});

// pnpm keeps real package files under node_modules/.pnpm, outside the app
// folder. Metro must watch the workspace store or resolution fails.
const workspaceRoot = path.resolve(__dirname, "../..");
config.watchFolders = [
  path.resolve(__dirname, "node_modules"),
  path.resolve(workspaceRoot, "node_modules"),
  path.resolve(workspaceRoot, "packages"),
];
config.resolver.nodeModulesPaths = [
  path.resolve(__dirname, "node_modules"),
  path.resolve(workspaceRoot, "node_modules"),
];

module.exports = config;
