/* eslint-disable @typescript-eslint/no-require-imports -- Metro loads this file as CommonJS. */
const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, "../..");

const config = getDefaultConfig(projectRoot);
config.watchFolders = [workspaceRoot];
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  path.resolve(workspaceRoot, "node_modules"),
];
// pnpm keeps Expo's own dependencies beside the package inside .pnpm.
// Hierarchical lookup is what finds those, including @ungap/structured-clone.
config.resolver.unstable_enableSymlinks = true;

// Node and the type tests import TypeScript source with its emitted `.js`
// specifier. Metro resolves that specifier only when the `.js` file exists.
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const typescriptSpecifier = typescriptSourceSpecifier(context, moduleName);
  return context.resolveRequest(context, typescriptSpecifier ?? moduleName, platform);
};

function typescriptSourceSpecifier(context, moduleName) {
  if (!moduleName.startsWith(".") || !moduleName.endsWith(".js")) {
    return null;
  }
  const requested = path.resolve(path.dirname(context.originModulePath), moduleName);
  if (context.doesFileExist(requested)) {
    return null;
  }
  const stem = requested.slice(0, -".js".length);
  const specifierStem = moduleName.slice(0, -".js".length);
  if (context.doesFileExist(`${stem}.ts`)) {
    return `${specifierStem}.ts`;
  }
  if (context.doesFileExist(`${stem}.tsx`)) {
    return `${specifierStem}.tsx`;
  }
  return null;
}

module.exports = config;
