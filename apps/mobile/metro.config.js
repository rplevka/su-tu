const { getDefaultConfig } = require("expo/metro-config");

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname, {
  // Enable CSS support if needed
  isCSSEnabled: true,
});

// Support pnpm workspaces / shared package
config.watchFolders = [__dirname, __dirname + "/../../packages"];

module.exports = config;
