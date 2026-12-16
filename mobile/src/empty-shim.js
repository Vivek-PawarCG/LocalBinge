// Safe callable stubs for Node core modules referenced by GramJS / dependencies
function assert(value, message) {
  if (!value) {
    throw new Error(message || 'Assertion failed');
  }
}
assert.ok = assert;
assert.strictEqual = function (a, b, msg) {
  if (a !== b) throw new Error(msg || `Expected ${a} === ${b}`);
};
assert.equal = function (a, b, msg) {
  if (a != b) throw new Error(msg || `Expected ${a} == ${b}`);
};

module.exports = assert;
module.exports.default = assert;
module.exports.assert = assert;

// path stubs
module.exports.join = (...parts) => parts.filter(Boolean).join('/').replace(/\/+/g, '/');
module.exports.resolve = (...parts) => '/' + parts.filter(Boolean).join('/').replace(/\/+/g, '/');
module.exports.dirname = (p) => String(p || '').split('/').slice(0, -1).join('/') || '/';
module.exports.basename = (p) => String(p || '').split('/').pop() || '';
module.exports.extname = (p) => {
  const b = String(p || '').split('/').pop() || '';
  const i = b.lastIndexOf('.');
  return i > 0 ? b.slice(i) : '';
};
module.exports.sep = '/';

// os stubs
module.exports.platform = () => 'android';
module.exports.type = () => 'Linux';
module.exports.release = () => '14.0';
module.exports.arch = () => 'arm64';
module.exports.homedir = () => '/';
module.exports.tmpdir = () => '/tmp';

// fs stubs
module.exports.existsSync = () => false;
module.exports.readFileSync = () => '';
module.exports.writeFileSync = () => {};
module.exports.mkdirSync = () => {};
module.exports.statSync = () => ({ isDirectory: () => false, isFile: () => false });
module.exports.promises = {
  readFile: async () => '',
  writeFile: async () => {},
  mkdir: async () => {},
};

// net / tls / http / zlib stubs
module.exports.Socket = class Socket {};
module.exports.connect = () => ({});
module.exports.createConnection = () => ({});
module.exports.deflateSync = (b) => b;
module.exports.inflateSync = (b) => b;
module.exports.O_RDONLY = 0;
