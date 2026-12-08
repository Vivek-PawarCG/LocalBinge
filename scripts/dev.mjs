import { spawn } from 'node:child_process';
import http from 'node:http';

function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Timed out waiting for ${url}`));
        } else {
          setTimeout(check, 300);
        }
      });
    };
    check();
  });
}

function runCommand(cmd, args, env = process.env) {
  return spawn(cmd, args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env,
  });
}

async function main() {
  // 1. Compile electron TypeScript
  const tsc = runCommand('npx', ['tsc', '-p', 'tsconfig.electron.json']);
  await new Promise((resolve, reject) => {
    tsc.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`tsc exited with code ${code}`));
    });
  });

  // 2. Start Vite dev server
  const vite = runCommand('npx', ['vite', '--host', '127.0.0.1', '--port', '5173']);

  await waitForServer('http://127.0.0.1:5173');

  // 3. Launch Electron
  const electronEnv = {
    ...process.env,
    VITE_DEV_SERVER_URL: 'http://127.0.0.1:5173',
  };
  delete electronEnv.ELECTRON_RUN_AS_NODE;
  const electron = runCommand('npx', ['electron', '.'], electronEnv);

  const cleanup = () => {
    vite.kill();
    electron.kill();
    process.exit(0);
  };

  electron.on('exit', () => {
    vite.kill();
    process.exit(0);
  });

  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
