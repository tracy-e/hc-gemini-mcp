import { accessSync, constants } from 'node:fs';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { homedir } from 'node:os';

export const env = { ...process.env };
// A client launched inside a Herdr terminal should still use the desktop session.
delete env.HC_TERMINAL_ID;
delete env.HC_TERMINAL_SOCKET;
delete env.HC_SCOPE;

const home = homedir();
export const cwd = env.HC_GEMINI_CWD || home;
const configRoot = env.XDG_CONFIG_HOME || join(home, '.config');
export const configHome = join(configRoot, 'hc-gemini-mcp');
export const appSocket = resolve(cwd, env.HERDR_APP_HOME || join(configRoot, 'herdr-app'), 'herdr-app.sock');
const executableDirs = [...new Set([
  ...((env.PATH || '').split(delimiter).filter(isAbsolute)),
  dirname(process.execPath),
  join(home, '.local', 'bin'),
  join(home, '.pi', 'agent', 'bin'),
  join(home, '.npm-global', 'bin'),
  join(home, 'Library', 'pnpm'),
  join(home, '.volta', 'bin'),
  join(home, '.local', 'share', 'mise', 'shims'),
  join(home, '.asdf', 'shims'),
  join(home, '.bun', 'bin'),
  join(home, '.cargo', 'bin'),
  '/opt/homebrew/bin',
  '/usr/local/bin',
  '/usr/bin',
])];

export function findExecutable(name) {
  for (const dir of executableDirs) {
    const path = join(dir, name);
    try {
      accessSync(path, constants.X_OK);
      return path;
    } catch (error) {
      if (!['ENOENT', 'EACCES', 'EPERM', 'ENOTDIR', 'ELOOP'].includes(error.code)) throw error;
    }
  }
}

export const hc = env.HC_GEMINI_HC || findExecutable('hc');
export const app = env.HC_GEMINI_APP || findExecutable('herdr-app');
export const selectedEnvironment = [
  'HC_SOCKET', 'HC_SESSION', 'HERDR_APP_HOME', 'HC_GEMINI_CONFIG', 'HC_GEMINI_CWD', 'HC_GEMINI_DEFAULT_SPACE',
  'XDG_CONFIG_HOME', 'XDG_STATE_HOME', 'XDG_RUNTIME_DIR', 'XDG_DATA_HOME', 'XDG_CACHE_HOME',
];

export function requireCore() {
  if (!hc) throw new Error('hc was not found. Install Herdr App or Herdr Core, then run setup again.');
  return hc;
}

export function requireApp() {
  if (!app) throw new Error('herdr-app was not found. Install Herdr App to use its window tools.');
  return app;
}
