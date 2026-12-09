import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { promisify } from 'node:util';
import { appSocket, cwd, env, requireApp } from './local.mjs';

const run = promisify(execFile);
const maxReply = 2_000_000;
const uncertain = 'Herdr App did not confirm the request. Check the window before retrying.';

async function appCli(args, { signal } = {}) {
  try {
    const { stdout } = await run(requireApp(), args, { cwd, env, signal, timeout: 15_000, maxBuffer: maxReply });
    return stdout.trim() ? JSON.parse(stdout) : null;
  } catch (error) {
    if (error.killed || signal?.aborted) throw new Error(uncertain);
    throw new Error(error.stderr?.trim() || error.stdout?.trim() || error.message);
  }
}

function parseCommands(value) {
  if (!Array.isArray(value) || !value.length || value.some(command => typeof command?.name !== 'string')) {
    throw new Error('Herdr App returned an invalid command list.');
  }
  return value;
}

export async function captureAppCommands(opts) {
  return parseCommands(await appCli(['commands'], opts));
}

export async function listAppCommands(opts) {
  const file = env.HC_GEMINI_APP_COMMANDS;
  if (!file) return captureAppCommands(opts);
  return parseCommands(JSON.parse(await readFile(file, { encoding: 'utf8', signal: opts?.signal })));
}

// Herdr's window control endpoint exchanges one JSON line per connection.
function sendToWindow(request, { signal } = {}) {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ path: appSocket, signal });
    let connected = false;
    let response = '';
    socket.setTimeout(15_000, () => socket.destroy(new Error(uncertain)));
    socket.setEncoding('utf8');
    socket.once('connect', () => {
      connected = true;
      socket.end(`${JSON.stringify(request)}\n`);
    });
    // Keep the original connection error only before any request was sent.
    socket.once('error', error => reject(connected ? new Error(uncertain) : error));
    socket.once('close', () => reject(new Error(uncertain)));
    socket.on('data', chunk => {
      response += chunk;
      if (response.length > maxReply) {
        socket.destroy(new Error(uncertain));
        return;
      }
      const newline = response.indexOf('\n');
      if (newline === -1) return;
      try {
        const result = JSON.parse(response.slice(0, newline));
        if (result?.error) reject(new Error(String(result.error)));
        else resolve(result);
      } catch {
        reject(new Error(uncertain));
      } finally {
        socket.destroy();
      }
    });
  });
}

export async function appCall(request, cliArgs, opts) {
  try {
    return await sendToWindow(request, opts);
  } catch (error) {
    if (['ENOENT', 'ECONNREFUSED'].includes(error.code)) {
      if (!env.HC_GEMINI_APP_COMMANDS) return appCli(cliArgs, opts);
      throw new Error('Could not find the Herdr App window. Open Herdr App and try again.');
    }
    if (['EACCES', 'EPERM'].includes(error.code)) {
      throw new Error('Gemini cannot reach the Herdr App control socket. Grant access to the Herdr App data folder in this MCP connection’s sandbox settings.');
    }
    throw error;
  }
}
