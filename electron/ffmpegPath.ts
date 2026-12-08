import fs from 'node:fs';
import path from 'node:path';

function resolveBinary(name: string): string {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const candidates = [
    path.join(process.resourcesPath || '', 'bin', exe),
    path.join(__dirname, '..', 'bin', exe),
    path.join(process.cwd(), 'bin', exe),
  ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return name;
}

export function getFfmpegPath(): string {
  return resolveBinary('ffmpeg');
}

export function getFfprobePath(): string {
  return resolveBinary('ffprobe');
}
