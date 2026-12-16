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
