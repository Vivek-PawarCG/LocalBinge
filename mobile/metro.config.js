const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);

const emptyShim = path.resolve(__dirname, 'src/empty-shim.js');

config.resolver.extraNodeModules = {
  ...config.resolver.extraNodeModules,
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

module.exports = config;
