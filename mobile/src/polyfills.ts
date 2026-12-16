import 'react-native-get-random-values';
import { Buffer } from 'buffer';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const processPolyfill = require('process');

const g = globalThis as Record<string, unknown>;
if (!g.Buffer) g.Buffer = Buffer;
if (!g.process) g.process = processPolyfill;

const proc = g.process as Record<string, unknown>;
if (!proc.version) proc.version = 'v20.0.0';
if (!proc.env) proc.env = {};
if (!proc.nextTick) {
  proc.nextTick = (fn: (...args: unknown[]) => void, ...args: unknown[]) =>
    setTimeout(() => fn(...args), 0);
}

// GramJS checks window.location.protocol and window.addEventListener("offline")
if (typeof window !== 'undefined') {
  const win = window as unknown as Record<string, unknown>;
  if (!win.location) {
    win.location = { protocol: 'https:', href: 'https://localhost/' };
  }
  if (typeof win.addEventListener !== 'function') win.addEventListener = () => {};
  if (typeof win.removeEventListener !== 'function') win.removeEventListener = () => {};
}
