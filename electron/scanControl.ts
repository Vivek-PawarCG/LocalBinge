let paused = false;
let stopped = false;

export function resetScanControl(): void {
  paused = false;
  stopped = false;
}

export function pauseScan(): void {
  paused = true;
}

export function resumeScan(): void {
  paused = false;
}

export function stopScan(): void {
  stopped = true;
  paused = false;
}

export function isScanPaused(): boolean {
  return paused;
}

export function isScanStopped(): boolean {
  return stopped;
}

export async function waitIfPaused(): Promise<boolean> {
  while (paused && !stopped) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return !stopped;
}
