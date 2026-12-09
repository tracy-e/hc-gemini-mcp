import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const run = promisify(execFile);
const project = fileURLToPath(new URL('..', import.meta.url));
const entryPoint = join(project, 'cli.mjs');

test('Gemini-style stdio lifecycle, full terminal controls, and App command discovery', { timeout: 60_000 }, async () => {
  const artifacts = join(project, '.test');
  await mkdir(artifacts, { recursive: true, mode: 0o700 });
  const runtime = await mkdtemp(join(artifacts, 'run-'));
  const config = join(runtime, 'c', 'herdr-core');
  const appFixture = join(runtime, 'herdr-app');
  await writeFile(join(runtime, 'herdr-working-directory'), '');
  await writeFile(appFixture, `#!/bin/sh
test -f herdr-working-directory || exit 1
if [ "$1" = commands ]; then
  echo '[{"name":"tab.new"}]'
else
  echo '{"spaces":[]}'
fi
`, { mode: 0o700 });
  const isolatedEnv = {
    HOME: process.env.HOME,
    PATH: process.env.PATH,
    XDG_CONFIG_HOME: join(runtime, 'c'),
    XDG_STATE_HOME: join(runtime, 's'),
    XDG_RUNTIME_DIR: join(runtime, 'r'),
    HERDR_APP_HOME: join(runtime, 'app'),
    HC_SESSION: 'gemini',
    HC_SOCKET: join(runtime, 'hc.sock'),
    HC_GEMINI_CWD: runtime,
    HC_GEMINI_CONFIG: config,
    HC_GEMINI_APP: appFixture,
    HC_GEMINI_LAUNCHER_DIR: join(runtime, 'launcher dir'),
  };
  await mkdir(isolatedEnv.XDG_RUNTIME_DIR, { mode: 0o700 });
  const hc = async (...args) => (await run('hc', args, { env: isolatedEnv, timeout: 12_000 })).stdout;
  const { stdout } = await run(process.execPath, [entryPoint, '--setup'], { env: isolatedEnv });
  const launch = stdout.trimEnd();
  const requests = [];
  const window = createServer({ allowHalfOpen: true }, socket => {
    let line = '';
    socket.setEncoding('utf8').on('data', chunk => {
      line += chunk;
      if (!line.includes('\n')) return;
      const request = JSON.parse(line);
      requests.push(request);
      const reply = ({ ls: { spaces: [] }, status: { layout: 'ready' }, do: { terminal: 't9' } })[Object.keys(request)[0]];
      socket.end(`${JSON.stringify(reply)}\n`);
    });
  });
  const client = new Client({ name: 'local-stdio-check', version: '0.1.0' });
  const transport = new StdioClientTransport({ command: launch, cwd: project, env: {
    HOME: process.env.HOME,
    PATH: '/usr/bin:/bin',
    HC_TERMINAL_ID: 't9999',
    HC_TERMINAL_SOCKET: join(runtime, 'wrong.sock'),
  }, stderr: 'inherit' });
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  const ok = async (name, args = {}) => {
    const result = await call(name, args);
    assert.equal(result.isError, undefined, JSON.stringify(result));
    return result.structuredContent;
  };
  try {
    await mkdir(isolatedEnv.HERDR_APP_HOME);
    await new Promise((resolve, reject) => {
      window.once('error', reject);
      window.listen(join(isolatedEnv.HERDR_APP_HOME, 'herdr-app.sock'), resolve);
    });
    await chmod(appFixture, 0o600);
    await client.connect(transport);
    assert.equal(client.getServerVersion().name, 'herdr-local');
    const { tools } = await client.listTools();
    assert(tools.some(t => t.name === 'herdr_skill'));
    assert(tools.some(t => t.name === 'herdr_hc'));
    const skill = await hc('--skill');
    assert.equal((await call('herdr_skill')).content[0].text, skill);
    const manualUri = 'herdr://hc/skill';
    assert((await client.listResources()).resources.some(r => r.uri === manualUri));
    assert.equal((await client.readResource({ uri: manualUri })).contents[0].text, skill);
    assert((await ok('herdr_app_commands', { prefix: 'tab.' })).commands.some(c => c.name === 'tab.new'));
    assert.deepEqual(await ok('herdr_app_list'), { spaces: [] });
    assert.deepEqual(await ok('herdr_app_status'), { layout: 'ready' });
    assert.deepEqual(await ok('herdr_app_do', {
      command: 'tab.new', args_json: '{"name":"probe"}',
    }), { result: { terminal: 't9' } });
    assert.deepEqual(requests, [{ ls: true }, { status: true }, { do: 'tab.new', args: { name: 'probe' } }]);
    const workingDirectory = await ok('herdr_hc', { argv: ['exec', 'pwd'] });
    assert.equal(workingDirectory.exit_code, 0);
    assert.equal(workingDirectory.stdout.trim(), runtime);
    assert.equal((await call('herdr_app_do', { command: 'nonexistent.command' })).isError, true);
    assert.deepEqual(await ok('herdr_list'), { terminals: [], truncated: false });
    assert.deepEqual(await ok('herdr_templates'), { templates: [] });
    assert.equal((await call('herdr_start', { name: 'notallowed', template: 'gemini-test', task: 'try' })).isError, true);

    const unmanaged = JSON.parse(await hc('run', '--bg', '--name', 'unmanaged', '--', '/bin/echo', 'local-read-check'));
    const terminal = unmanaged.address;
    await hc('wait', terminal);
    const raw = await ok('herdr_hc', { argv: ['get', terminal] });
    assert.equal(raw.exit_code, 0);
    assert.equal(JSON.parse(raw.stdout).address, terminal);
    const badCommand = await ok('herdr_hc', { argv: ['no-such-hc-command'] });
    assert(badCommand.exit_code > 0);
    const file = join(runtime, 'stdin.txt');
    const input = 'spaces, quotes: \'"\n你好\n';
    assert.equal((await ok('herdr_hc', { argv: ['file', 'write', file], stdin: input })).exit_code, 0);
    assert.equal((await ok('herdr_hc', { argv: ['file', 'read', file] })).stdout, input);
    assert.match((await ok('herdr_read', { terminal })).text, /local-read-check/);
    assert((await ok('herdr_list', { include_finished: true })).terminals.some(t => t.address === terminal && !t.managed));
    assert.equal((await call('herdr_close', { terminal })).isError, true); // already finished
    await ok('herdr_remove', { terminal });
    assert.equal((await call('herdr_read', { terminal: 'other/t1' })).isError, true);
    assert.equal((await call('herdr_list', { on: 'remote' })).isError, true);

    const live = JSON.parse(await hc('run', '--bg', '--name', 'external', '--', '/bin/sleep', '30'));
    assert.equal((await ok('herdr_close', { terminal: 'external' })).state, 'finished');
    await ok('herdr_remove', { terminal: live.address });
    const startedByArgv = await ok('herdr_run', { argv: ['/bin/sleep', '30'], name: 'by-argv' });
    await ok('herdr_close', { terminal: startedByArgv.address });
    await ok('herdr_remove', { terminal: startedByArgv.address });

    await mkdir(join(config, 'templates'), { recursive: true });
    const fixture = join(runtime, 'fake-agent.mjs');
    await writeFile(fixture, [
      'import { createInterface } from "node:readline";',
      'console.log("test assistant ready");',
      'const input = createInterface({ input: process.stdin, terminal: false });',
      'input.on("line", line => console.log("ack: " + line));',
    ].join('\n'));
    await writeFile(join(config, 'templates', 'gemini-test.md'),
      `---\ncommand: '${process.execPath}' '${fixture}'\nready: quiet\ndescription: Test fixture\n---\n`);
    await writeFile(join(config, 'allowed-templates.json'), JSON.stringify({ 'gemini-test': runtime }));
    assert.equal((await ok('herdr_templates')).templates[0].name, 'gemini-test');
    const started = await ok('herdr_start', { template: 'gemini-test', name: 'dispatch', task: 'FIRST_TASK' });
    assert.equal(started.first_message.sent, true, JSON.stringify(started));
    assert.equal(started.managed, true);
    const id = started.address;
    assert.equal((await ok('herdr_send', { terminal: id, text: 'FOLLOW_UP' })).delivered, true);
    assert.equal((await ok('herdr_wait', { terminal: id, seconds: 1 })).reason, 'timeout');
    assert.match((await ok('herdr_read', { terminal: id })).text, /ack:.*FOLLOW_UP/);
    await ok('herdr_interrupt', { terminal: id });
    // Finish explicitly from the operator side if Core did not terminate it on Ctrl+C.
    if ((await ok('herdr_get', { terminal: id })).state === 'live') await hc('kill', id);
    await ok('herdr_remove', { terminal: id });

    const blank = await ok('herdr_start', { template: 'gemini-test', name: 'no-task' });
    assert.equal(blank.first_message, null);
    assert.equal((await ok('herdr_close', { terminal: blank.address })).state, 'finished');
    assert.equal((await ok('herdr_get', { terminal: blank.address })).state, 'finished');
    await ok('herdr_remove', { terminal: blank.address });
  } finally {
    await client.close();
    if (window.listening) await new Promise(resolve => window.close(resolve));
    // These paths and the session belong to this test only. Never stop the user's core.
    await hc('server', 'stop');
    if (process.platform === 'darwin') await run('/usr/bin/trash', [runtime]);
    else await rm(runtime, { recursive: true, force: true });
  }
});
