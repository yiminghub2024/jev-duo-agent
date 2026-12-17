// Start the Vite dev server and open Electron against it with live reload.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const server = await createServer({ configFile: 'vite.config.mjs' });
await server.listen();
const url = server.resolvedUrls.local[0];
const electron = createRequire(import.meta.url)('electron');
const child = spawn(electron, ['.'], {
  stdio: 'inherit',
  env: { ...process.env, JEV_DEV_SERVER: url },
});
child.on('exit', async (code) => {
  await server.close();
  process.exit(code ?? 0);
});
