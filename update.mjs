import manifest from './package.json' with { type: 'json' };

const registry = 'https://registry.npmjs.org/hc-gemini-mcp/latest';
const guidance = {
  current: manifest.version,
  upgrade_command: 'npm install -g hc-gemini-mcp@latest && hc-gemini-mcp --setup',
  reconnect_note: 'After schema changes, reconnect in Gemini Local MCP settings or recreate the connection.',
};

function parseVersion(version) {
  const match = typeof version === 'string' && version.match(
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/,
  );
  if (!match) throw new Error('Invalid npm version.');
  const pre = match[4]?.split('.') ?? [];
  if (pre.some(id => /^0\d+$/.test(id))) throw new Error('Invalid npm prerelease.');
  return { core: match.slice(1, 4), pre };
}

function compareIds(a, b) {
  const numericA = /^\d+$/.test(a);
  const numericB = /^\d+$/.test(b);
  if (numericA !== numericB) return numericA ? -1 : 1;
  if (numericA && a.length !== b.length) return a.length - b.length;
  return a === b ? 0 : a < b ? -1 : 1;
}

function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  for (let i = 0; i < 3; i++) {
    const diff = compareIds(a.core[i], b.core[i]);
    if (diff) return diff;
  }
  // A release outranks all prereleases of the same version.
  if (!a.pre.length || !b.pre.length) return b.pre.length - a.pre.length;
  for (let i = 0; i < Math.min(a.pre.length, b.pre.length); i++) {
    const diff = compareIds(a.pre[i], b.pre[i]);
    if (diff) return diff;
  }
  return a.pre.length - b.pre.length;
}

export async function checkUpdate(signal) {
  const timeout = AbortSignal.timeout(5_000);
  try {
    const response = await fetch(process.env.HC_GEMINI_UPDATE_URL || registry, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`npm registry returned HTTP ${response.status}.`);
    }
    const latest = (await response.json())?.version;
    return { ...guidance, latest, update_available: compareVersions(latest, manifest.version) > 0 };
  } catch (error) {
    let message = typeof error === 'string' ? error : error?.message;
    if (timeout.aborted) message = 'Update check timed out after 5 seconds.';
    else if (signal?.aborted) message = 'Update check cancelled.';
    return { ...guidance, latest: null, update_available: false, check_error: message || 'Update check failed.' };
  }
}
