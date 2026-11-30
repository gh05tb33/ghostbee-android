// Metro: Expo's default config handles the pnpm (hoisted) monorepo. React must be a singleton:
// `react` / `react/*` imported from anywhere under packages/ resolves as if imported by this app
// (same rule as apps/mobile/metro.config.js).
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

const packagesDir = path.resolve(__dirname, '../../packages') + path.sep;
const appOrigin = path.join(__dirname, 'package.json');

config.resolver.resolveRequest = (context, moduleName, platform) => {
  const isReact = moduleName === 'react' || moduleName.startsWith('react/');
  if (isReact && context.originModulePath.startsWith(packagesDir)) {
    return context.resolveRequest(
      { ...context, originModulePath: appOrigin },
      moduleName,
      platform,
    );
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
