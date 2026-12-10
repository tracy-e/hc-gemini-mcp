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
    assert.deepEqual(await ok('herdr_wait', { terminal, statuses: ['done'] }), {
      terminal, reason: 'finished', status: null,
    });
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
      'const report = state => process.stdout.write(`\\x1b]7501;state=${state}:app=gemini-test\\x07`);',
      'input.on("line", line => {',
      '  console.log("ack: " + line);',
      '  if (line === "report-status") {',
      '    report("working");',
      '    setTimeout(() => report("blocked"), 500);',
      '  } else if (line === "finish-turn") {',
      '    report("working");',
      '    setTimeout(() => report("done"), 300);',
      '  } else if (line === "delayed-turn") {',
      '    setTimeout(() => {',
      '      report("working");',
      '      setTimeout(() => report("done"), 300);',
      '    }, 300);',
      '  }',
      '});',
    ].join('\n'));
    await writeFile(join(config, 'templates', 'gemini-test.md'),
      `---\ncommand: '${process.execPath}' '${fixture}'\nready: quiet\ndescription: Test fixture\n---\n`);
    await writeFile(join(config, 'templates', 'reviewer.md'),
      `---\ncommand: '${process.execPath}' '${fixture}'\nready: quiet\ndescription: Non-gemini template\n---\n`);

    // Templates work without allowed-templates.json and without gemini- prefix.
    const discovered = await ok('herdr_agents');
    assert(discovered.templates.some(t => t.name === 'reviewer'));
    assert(discovered.agents.some(a => a.name === 'codex' && a.supports_initial_task));
    assert(discovered.agents.some(a => a.name === 'claude' && a.supports_initial_task));
    assert(discovered.agents.some(a => a.name === 'pi' && a.supports_initial_task));
    assert.equal((await call('herdr_agent', { agent: 'sh', cwd: runtime })).isError, true);

    const reviewer = await ok('herdr_agent', { agent: 'reviewer', cwd: runtime, name: 'rev-agent', task: 'REVIEW_THIS' });
    assert.equal(reviewer.first_message.sent, true);
    assert.equal(reviewer.cwd, runtime);
    await ok('herdr_close', { terminal: reviewer.address });
    await ok('herdr_remove', { terminal: reviewer.address });

    await writeFile(join(config, 'allowed-templates.json'), JSON.stringify({ 'gemini-test': runtime }));
    assert((await ok('herdr_templates')).templates.some(t => t.name === 'gemini-test'));
    const started = await ok('herdr_start', { template: 'gemini-test', name: 'dispatch', task: 'FIRST_TASK' });
    assert.equal(started.first_message.sent, true, JSON.stringify(started));
    assert.equal(started.managed, true);
    assert.equal(started.cwd, runtime);
    const id = started.address;
    const sent = await ok('herdr_send', { terminal: id, text: 'LINE_ONE\r\nLINE_TWO' });
    assert.equal(sent.delivered, true);
    assert.equal((await ok('herdr_wait', { terminal: id, seconds: 1 })).reason, 'timeout');
    const readBack = (await ok('herdr_read', { terminal: id })).text;
    assert.match(readBack, /ack:.*LINE_ONE/);
    assert.match(readBack, /ack:.*LINE_TWO/);
    const [matching] = await Promise.all([
      ok('herdr_wait', { terminal: id, statuses: ['done', 'blocked'] }),
      hc('send', id, 'report-status'),
    ]);
    assert.deepEqual(matching, { terminal: id, reason: 'matched', status: 'blocked', source: 'event' });
    assert.deepEqual(await ok('herdr_wait', { terminal: id, statuses: ['blocked'] }), {
      terminal: id, reason: 'matched', status: 'blocked', source: 'snapshot',
    });
    assert.deepEqual(await ok('herdr_wait', { terminal: id, statuses: ['done'], seconds: 1 }), {
      terminal: id, reason: 'timeout', status: 'blocked',
    });

    // Clear blocked state with finish-turn, then verify after_turn prevents matching stale done.
    await hc('send', '--force', id, 'finish-turn');
    const doneWait = await ok('herdr_wait', { terminal: id, statuses: ['done'], seconds: 5 });
    assert.equal(doneWait.status, 'done');
    const currentTurn = (await ok('herdr_get', { terminal: id })).turn;
    assert(currentTurn >= 2, JSON.stringify(currentTurn));
    const afterSend = await ok('herdr_send', { terminal: id, text: 'delayed-turn' });
    assert.equal(afterSend.turn, currentTurn);
    const nextDone = await ok('herdr_wait', {
      terminal: id, statuses: ['done'], after_turn: afterSend.turn, seconds: 5,
    });
    assert.equal(nextDone.reason, 'matched');
    assert.equal(nextDone.status, 'done');
    assert.equal(nextDone.turn, currentTurn + 1);

    // send with wait_seconds uses Core turn tracking directly.
    const sendWait = await ok('herdr_send', { terminal: id, text: 'finish-turn', wait_seconds: 5 });
    assert.equal(sendWait.delivered, true);
    assert.equal(sendWait.wait.ended, true);
    assert.equal(sendWait.wait.status, 'done');

    await ok('herdr_interrupt', { terminal: id });
    // Finish explicitly from the operator side if Core did not terminate it on Ctrl+C.
    if ((await ok('herdr_get', { terminal: id })).state === 'live') await hc('kill', id);
    await ok('herdr_remove', { terminal: id });

    // Test cwd override on herdr_start, template launch via herdr_run, and herdr_wait_any.
    const altCwd = join(runtime, 'alt-project');
    await mkdir(altCwd, { recursive: true });
    const blank = await ok('herdr_start', { template: 'gemini-test', name: 'no-task', cwd: altCwd });
    assert.equal(blank.first_message, null);
    assert.equal(blank.cwd, altCwd);
    const second = await ok('herdr_run', { argv: ['gemini-test', 'SECOND_TASK'], name: 'second-agent', cwd: altCwd });
    assert.equal(second.first_message.sent, true, JSON.stringify(second));
    assert.equal(second.cwd, altCwd);
    assert.equal((await ok('herdr_wait_any', { terminals: [blank.address, second.address], statuses: ['done'], seconds: 1 })).reason, 'timeout');
    const [anyDone] = await Promise.all([
      ok('herdr_wait_any', { terminals: [blank.address, second.address], statuses: ['done'], seconds: 5 }),
      hc('send', second.address, 'finish-turn'),
    ]);
    assert.equal(anyDone.terminal, second.address);
    assert.equal(anyDone.reason, 'matched');
    assert.equal(anyDone.status, 'done');
    assert.equal((await call('herdr_wait_any', { terminals: ['does-not-exist'], seconds: 1 })).isError, true);

    assert.equal((await ok('herdr_close', { terminal: blank.address })).state, 'finished');
    assert.equal((await ok('herdr_get', { terminal: blank.address })).state, 'finished');
    await ok('herdr_remove', { terminal: blank.address });
    await ok('herdr_close', { terminal: second.address });
    await ok('herdr_remove', { terminal: second.address });
  } finally {
    await client.close();
    if (window.listening) await new Promise(resolve => window.close(resolve));
    // These paths and the session belong to this test only. Never stop the user's core.
    await hc('server', 'stop');
    if (process.platform === 'darwin') await run('/usr/bin/trash', [runtime]);
    else await rm(runtime, { recursive: true, force: true });
  }
});

test('herdr_agent launches direct coding agent CLIs with safe interactive flags', { timeout: 30_000 }, async () => {
  const artifacts = join(project, '.test');
  await mkdir(artifacts, { recursive: true, mode: 0o700 });
  const runtime = await mkdtemp(join(artifacts, 'agents-'));
  const binDir = join(runtime, 'bin');
  await mkdir(binDir, { recursive: true });
  const hcBin = (await run('which', ['hc'])).stdout.trim();
  const isolatedEnv = {
    HOME: runtime,
    PATH: `${binDir}:/usr/bin:/bin`,
    XDG_CONFIG_HOME: join(runtime, 'c'),
    XDG_STATE_HOME: join(runtime, 's'),
    XDG_RUNTIME_DIR: join(runtime, 'r'),
    HC_SESSION: `gemini-agents-${process.pid}`,
    HC_SOCKET: join(runtime, 'hc.sock'),
    HC_GEMINI_CWD: runtime,
    HC_GEMINI_HC: hcBin,
  };
  await mkdir(isolatedEnv.XDG_RUNTIME_DIR, { mode: 0o700 });
  const hc = async (...args) => (await run(hcBin, args, { env: isolatedEnv, timeout: 12_000 })).stdout;

  for (const agent of ['codex', 'claude', 'pi', 'aider']) {
    await writeFile(join(binDir, agent), `#!/bin/sh\necho "BIN=${agent} ARGS=$*"\nsleep 30\n`, { mode: 0o700 });
  }

  const client = new Client({ name: 'agent-cli-check', version: '0.1.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entryPoint],
    cwd: project,
    env: isolatedEnv,
    stderr: 'inherit',
  });
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  const ok = async (name, args = {}) => {
    const result = await call(name, args);
    assert.equal(result.isError, undefined, JSON.stringify(result));
    return result.structuredContent;
  };
  try {
    await client.connect(transport);
    const catalog = await ok('herdr_agents');
    for (const agent of ['codex', 'claude', 'pi', 'aider']) {
      assert(catalog.agents.some(a => a.name === agent && a.installed), JSON.stringify(catalog.agents));
    }

    const codex = await ok('herdr_agent', {
      agent: 'codex', cwd: runtime, name: 'codex-job', args: ['--model', 'o3'], task: 'FIX_IT',
    });
    await ok('herdr_hc', { argv: ['wait', codex.address, '--output', 'BIN=codex', '--timeout', '5'] });
    const codexScreen = (await ok('herdr_read', { terminal: codex.address })).text;
    assert.match(codexScreen, /BIN=codex ARGS=--no-daemon --model o3 FIX_IT/);
    await ok('herdr_close', { terminal: codex.address });
    await ok('herdr_remove', { terminal: codex.address });

    const piRun = await ok('herdr_agent', { agent: 'pi', cwd: runtime, name: 'pi-job', task: 'CHECK_PI' });
    await ok('herdr_hc', { argv: ['wait', piRun.address, '--output', 'BIN=pi', '--timeout', '5'] });
    assert.match((await ok('herdr_read', { terminal: piRun.address })).text, /BIN=pi ARGS=CHECK_PI/);
    await ok('herdr_close', { terminal: piRun.address });
    await ok('herdr_remove', { terminal: piRun.address });

    // aider does not accept an initial interactive task on argv.
    assert.equal((await call('herdr_agent', { agent: 'aider', cwd: runtime, task: 'NOPE' })).isError, true);
  } finally {
    await client.close();
    await hc('server', 'stop');
    if (process.platform === 'darwin') await run('/usr/bin/trash', [runtime]);
    else await rm(runtime, { recursive: true, force: true });
  }
});
