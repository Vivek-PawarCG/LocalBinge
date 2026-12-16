const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);

const emptyShim = path.resolve(__dirname, 'src/empty-shim.js');
const wsShim = path.resolve(__dirname, 'src/websocket-shim.js');
const promisedWsRn = path.resolve(__dirname, 'src/promised-ws-rn.js');

config.resolver.extraNodeModules = {
  ...config.resolver.extraNodeModules,
  websocket: wsShim,
  crypto: require.resolve('crypto-browserify'),
  stream: require.resolve('stream-browserify'),
  events: require.resolve('events'),
  buffer: require.resolve('buffer'),
  process: require.resolve('process'),
  util: require.resolve('util'),
  assert: emptyShim,
  constants: emptyShim,
  zlib: emptyShim,
  http: emptyShim,
  https: emptyShim,
  net: emptyShim,
  tls: emptyShim,
  fs: emptyShim,
  path: emptyShim,
  os: emptyShim,
  vm: emptyShim,
};

const defaultResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (
    moduleName.endsWith('PromisedWebSockets') ||
    moduleName.endsWith('PromisedWebSockets.js')
  ) {
    return {
      filePath: promisedWsRn,
      type: 'sourceFile',
    };
  }
  if (defaultResolveRequest) {
    return defaultResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
