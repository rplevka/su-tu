const { withAppBuildGradle } = require("@expo/config-plugins");

const DEV_SIGNING_BLOCK = `        dev {
            storeFile rootProject.file('../plugins/dev.keystore')
            storePassword 'android'
            keyAlias 'sutu-dev'
            keyPassword 'android'
        }
`;

const DEV_BUILD_TYPE_BLOCK = `        dev {
            initWith debug
            applicationIdSuffix ".dev"
            versionNameSuffix "-dev"
            signingConfig signingConfigs.dev
            matchingFallbacks = ['debug']
            resValue "string", "app_name", "su-tu dev"
        }
`;

/**
 * Adds a dev-only Android build type that coexists with the release app:
 * package cz.sutu.app.dev, label "su-tu dev", and a separate dev signing key.
 * Run with Gradle `assembleDev`; release remains `assembleRelease` (cz.sutu.app).
 */
module.exports = function withDevVariant(config) {
  return withAppBuildGradle(config, (config) => {
    if (config.modResults.language !== "groovy") {
      throw new Error("withDevVariant requires a Groovy app/build.gradle");
    }
    let source = config.modResults.contents;
    if (source.includes('applicationIdSuffix ".dev"')) {
      config.modResults.contents = source;
      return config;
    }

    const signingStart = source.indexOf("    signingConfigs {\n");
    const debugKeyEnd = "            keyPassword 'android'\n        }\n";
    const signingEnd = source.indexOf(debugKeyEnd, signingStart);
    if (signingStart < 0 || signingEnd < 0) {
      throw new Error("withDevVariant could not find debug signingConfigs block");
    }
    const signingInsertAt = signingEnd + debugKeyEnd.length;
    source =
      source.slice(0, signingInsertAt) +
      DEV_SIGNING_BLOCK +
      source.slice(signingInsertAt);

    const buildTypesStart = source.indexOf("    buildTypes {\n");
    const debugBlock = "            signingConfig signingConfigs.debug\n        }\n";
    const debugEnd = source.indexOf(debugBlock, buildTypesStart);
    if (buildTypesStart < 0 || debugEnd < 0) {
      throw new Error("withDevVariant could not find debug buildType block");
    }
    const buildTypeInsertAt = debugEnd + debugBlock.length;
    source =
      source.slice(0, buildTypeInsertAt) +
      DEV_BUILD_TYPE_BLOCK +
      source.slice(buildTypeInsertAt);

    config.modResults.contents = source;
    return config;
  });
};
