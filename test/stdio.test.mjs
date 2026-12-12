import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer as createRegistry } from 'node:http';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import manifest from '../package.json' with { type: 'json' };

const run = promisify(execFile);
const project = fileURLToPath(new URL('..', import.meta.url));
const entryPoint = join(project, 'cli.mjs');

async function cleanup(runtime) {
  if (process.platform === 'darwin') await run('/usr/bin/trash', [runtime]);
  else await rm(runtime, { recursive: true, force: true });
}

function toolCalls(client) {
  const call = (name, args = {}) => client.callTool({ name, arguments: args });
  const ok = async (name, args = {}) => {
    const result = await call(name, args);
    assert.equal(result.isError, undefined, JSON.stringify(result));
    return result.structuredContent;
  };
  return { call, ok };
}

test('explicit npm checks over MCP and CLI', { timeout: 20_000 }, async t => {
  const newer = '10.0.0';
  let version = newer;
  let requests = 0;
  const registry = createRegistry((req, res) => {
    requests++;
    if (version === 'http500') return res.writeHead(500).end();
    if (version === 'offline') return req.socket.destroy();
    if (version === 'stall') return;
    res.end(JSON.stringify({ version }));
  });
  await new Promise((resolve, reject) => {
    registry.once('error', reject);
    registry.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => {
    registry.close();
    registry.closeAllConnections();
  });
  const env = {
    PATH: process.env.PATH,
    HC_GEMINI_UPDATE_URL: `http://127.0.0.1:${registry.address().port}/latest`,
  };
  const client = new Client({ name: 'update-test', version: '1.0.0' });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entryPoint], env }));
  const { tools } = await client.listTools();
  const tool = tools.find(tool => tool.name === 'herdr_check_update');
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.deepEqual(tool.inputSchema.properties, {});
  const { ok } = toolCalls(client);
  await ok('herdr_hc', { argv: ['--version'] });
  const cli = async arg => run(process.execPath, [entryPoint, arg], { env });
  assert.match((await cli('--help')).stdout, /--check-update/);
  assert.equal(requests, 0);

  const check = () => ok('herdr_check_update');
  const update = await check();
  assert.equal(requests, 1);
  assert.equal(update.current, manifest.version);
  assert.equal(update.latest, newer);
  assert.equal(update.update_available, true);
  assert.equal(update.check_error, undefined);
  assert.equal(update.hc_version, (await run('hc', ['--version'])).stdout.trim());
  assert.equal(update.upgrade_command, 'npm install -g hc-gemini-mcp@latest && hc-gemini-mcp --setup');
  assert.match(update.reconnect_note, /Gemini Local MCP/);
  const { stdout } = await cli('--check-update');
  assert(stdout.includes(`Current: ${manifest.version}`));
  assert(stdout.includes(`Latest: ${newer}`));
  assert(stdout.includes(update.upgrade_command));

  for (version of [manifest.version, `${manifest.version}+build.1`, `${manifest.version}-rc.1`, '0.0.1']) {
    const result = await check();
    assert.equal(result.latest, version);
    assert.equal(result.update_available, false);
  }
  version = manifest.version;
  const current = await cli('--check-update');
  assert.match(current.stdout, /No update available/);
  assert.doesNotMatch(current.stdout, /Upgrade:/);
  assert(!current.stdout.includes(update.reconnect_note));

  version = 'http500';
  await assert.rejects(cli('--check-update'), error => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /HTTP 500/);
    assert(error.stdout.includes(`Upgrade: ${update.upgrade_command}`));
    assert(error.stdout.includes(update.reconnect_note));
    return true;
  });
  for (version of ['01.2.3', 'http500', 'offline', 'stall']) {
    const result = await check();
    assert.equal(result.latest, null);
    assert.equal(result.update_available, false);
    assert(result.check_error);
    assert.equal(result.upgrade_command, update.upgrade_command);
    if (version === 'http500') assert.match(result.check_error, /HTTP 500/);
    if (version === 'stall') assert.match(result.check_error, /timed out/);
  }
});

test('Gemini-style stdio lifecycle, full terminal controls, and App command discovery', { timeout: 90_000 }, async () => {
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
    HOME: runtime,
    PATH: process.env.PATH,
    XDG_CONFIG_HOME: join(runtime, 'c'),
    XDG_STATE_HOME: join(runtime, 's'),
    XDG_RUNTIME_DIR: join(runtime, 'r'),
    HERDR_APP_HOME: join(runtime, 'app'),
    HC_SESSION: `gemini-${process.pid}`,
    HC_GEMINI_DEFAULT_SPACE: 'active',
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
      const reply = ({ ls: { spaces: [] }, status: { layout: 'ready', space: 'sp-test' }, do: { terminal: 't9' } })[Object.keys(request)[0]];
      socket.end(`${JSON.stringify(reply)}\n`);
    });
  });
  const client = new Client({ name: 'local-stdio-check', version: '0.1.0' });
  const transport = new StdioClientTransport({ command: launch, cwd: project, env: {
    HOME: runtime,
    PATH: '/usr/bin:/bin',
    HC_TERMINAL_ID: 't9999',
    HC_TERMINAL_SOCKET: join(runtime, 'wrong.sock'),
  }, stderr: 'inherit' });
  const { call, ok } = toolCalls(client);
  try {
    await mkdir(isolatedEnv.HERDR_APP_HOME);
    await new Promise((resolve, reject) => {
      window.once('error', reject);
      window.listen(join(isolatedEnv.HERDR_APP_HOME, 'herdr-app.sock'), resolve);
    });
    await chmod(appFixture, 0o600);
    await client.connect(transport);
    assert.equal(client.getServerVersion().name, 'herdr-local');
    assert.equal(client.getServerVersion().version, manifest.version);
    const { tools } = await client.listTools();
    assert(tools.some(t => t.name === 'herdr_skill'));
    assert(tools.some(t => t.name === 'herdr_hc'));
    assert.equal(tools.find(t => t.name === 'herdr_file_read').annotations.readOnlyHint, true);
    assert.equal(tools.find(t => t.name === 'herdr_keys').annotations.destructiveHint, true);
    for (const tool of tools.filter(t => ['herdr_wait', 'herdr_wait_any', 'herdr_send'].includes(t.name))) {
      const props = tool.inputSchema.properties;
      assert.equal((props.seconds ?? props.wait_seconds).maximum, 300);
    }
    const skill = await hc('--skill');
    assert.equal((await call('herdr_skill')).content[0].text, skill);
    const manualUri = 'herdr://hc/skill';
    assert((await client.listResources()).resources.some(r => r.uri === manualUri));
    assert.equal((await client.readResource({ uri: manualUri })).contents[0].text, skill);
    assert((await ok('herdr_app_commands', { prefix: 'tab.' })).commands.some(c => c.name === 'tab.new'));
    assert.deepEqual(await ok('herdr_app_list'), { spaces: [] });
    assert.deepEqual(await ok('herdr_app_status'), { layout: 'ready', space: 'sp-test' });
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

    // Keep the PTY open until Core has processed the output, even on fast CI runners.
    const probe = 'printf "local-read-check\\n\\033]7501;state=done:app=probe\\007"; read -r line';
    const unmanaged = JSON.parse(await hc('run', '--bg', '--name', 'unmanaged', '--label', 'project=example', '--', '/bin/sh', '-c', probe));
    const terminal = unmanaged.address;
    const ready = await ok('herdr_wait', { terminal, statuses: ['done'], seconds: 5, include_screen: true, max_chars: 100 });
    assert.equal(ready.reason, 'matched');
    assert.equal(ready.screen.text, 'local-read-check');
    await hc('keys', terminal, 'enter');
    await hc('wait', terminal, '--timeout', '5');
    const invalidWait = await call('herdr_wait', { terminal, after_turn: 0 });
    assert.equal(invalidWait.isError, true);
    assert.equal(invalidWait.content[0].text, 'Use after_turn with statuses.');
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
    assert.equal((await ok('herdr_file_read', { path: file, offset: 2, limit: 1 })).stdout, '你好\n');
    await writeFile(join(runtime, '--help'), 'literal');
    assert.equal((await ok('herdr_file_read', { path: '--help' })).stdout, 'literal');
    assert.equal((await ok('herdr_read', { terminal, max_chars: 100 })).text, 'local-read-check');
    const record = await ok('herdr_get', { terminal });
    assert.equal(record.command, '/bin/sh');
    assert.equal(record.space, null);
    assert.deepEqual(record.labels, { project: 'example' });
    assert.equal(record.title, JSON.parse(raw.stdout).title);
    const listed = (await ok('herdr_list', { include_finished: true })).terminals.find(t => t.address === terminal);
    assert.equal(listed.managed, false);
    assert.deepEqual(listed.labels, record.labels);
    assert.equal(listed.title, record.title);
    assert.equal((await call('herdr_close', { terminal })).isError, true); // already finished
    await ok('herdr_remove', { terminal });
    assert.equal((await call('herdr_read', { terminal: 'other/t1' })).isError, true);
    assert.equal((await call('herdr_list', { on: 'remote' })).isError, true);

    const live = JSON.parse(await hc('run', '--bg', '--name', 'external', '--', '/bin/sleep', '30'));
    assert.equal((await ok('herdr_close', { terminal: 'external' })).state, 'finished');
    await ok('herdr_remove', { terminal: live.address });
    const startedByArgv = await ok('herdr_run', { argv: ['/bin/sleep', '30'], name: 'by-argv' });
    assert.equal(startedByArgv.space, 'sp-test');
    assert.deepEqual(startedByArgv.labels, {});
    assert.match((await ok('herdr_get', { terminal: startedByArgv.address })).command, /sleep$/);
    await ok('herdr_close', { terminal: startedByArgv.address });
    await ok('herdr_remove', { terminal: startedByArgv.address });
    const background = await ok('herdr_run', { argv: ['/bin/echo', 'background'], space: 'none' });
    assert.equal(background.space, null);
    await hc('wait', background.address);
    assert.equal(Object.hasOwn(JSON.parse(await hc('get', background.address)).labels, 'herdr.space'), false);
    await ok('herdr_remove', { terminal: background.address });

    await mkdir(join(config, 'templates'), { recursive: true });
    const fixture = join(runtime, 'fake-agent.mjs');
    await writeFile(fixture, [
      'import { createInterface } from "node:readline";',
      'console.log("test assistant ready");',
      'const input = createInterface({ input: process.stdin, terminal: false });',
      'const report = state => process.stdout.write(`\\x1b]7501;state=${state}:app=gemini-test\\x07`);',
      'input.on("line", line => {',
      '  console.log("ack: " + line);',
      '  if (line === "report-error") report("error");',
      '  if (line === "go") setTimeout(() => console.log("x".repeat(120) + "OUTPUT_READY   "), 300);',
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
    assert.equal(reviewer.launch_mode, 'template');
    assert.equal(reviewer.space, 'sp-test');
    assert.equal(reviewer.first_message.sent, true);
    assert.equal(reviewer.cwd, runtime);
    await ok('herdr_close', { terminal: reviewer.address });
    await ok('herdr_remove', { terminal: reviewer.address });

    await writeFile(join(config, 'allowed-templates.json'), JSON.stringify({ 'gemini-test': config, reviewer: config }));
    await writeFile(join(config, 'config.json'), JSON.stringify({
      default_space: 'from-file', templates: { 'gemini-test': runtime },
    }));
    const { templates } = await ok('herdr_templates');
    assert.equal(templates.find(t => t.name === 'gemini-test').cwd, runtime);
    assert.equal(templates.find(t => t.name === 'reviewer').cwd, config);
    const started = await ok('herdr_start', { template: 'gemini-test', name: 'dispatch', task: 'FIRST_TASK' });
    assert.equal(started.first_message.sent, true, JSON.stringify(started));
    assert.equal(started.managed, true);
    assert.equal(started.cwd, runtime);
    assert.equal(started.space, 'sp-test');
    const id = started.address;
    await ok('herdr_keys', { terminal: 'dispatch', keys: ['g', 'o', 'enter'] });
    const output = await ok('herdr_wait', { terminal: id, output: 'OUTPUT_READY', seconds: 5, include_screen: true, max_chars: 100 });
    assert.equal(output.reason, 'output');
    assert.equal(output.screen.text.length, 100);
    assert.equal(output.screen.truncated, true);
    assert.match(output.screen.text, /OUTPUT_READY$/);
    assert.equal((await call('herdr_wait', { terminal: id, output: 'x', statuses: ['done'] })).isError, true);
    const sent = await ok('herdr_send', { terminal: id, text: 'LINE_ONE\r\nLINE_TWO' });
    assert.equal(sent.delivered, true);
    // The SDK sets a distinct progressToken for each call with an onprogress callback.
    async function waitWithProgress(name, args) {
      const updates = [];
      const result = await client.callTool({ name, arguments: { ...args, include_screen: true } }, undefined, {
        timeout: 8_000, resetTimeoutOnProgress: true, maxTotalTimeout: 20_000,
        onprogress: update => updates.push(update),
      });
      assert.equal(result.isError, undefined, JSON.stringify(result));
      assert.deepEqual(updates.map(u => u.progress), [5, 10]);
      assert(updates.every(u => u.total === 11 && u.message));
      const receipt = result.structuredContent;
      assert.equal((receipt.wait ?? receipt).reason, 'timeout');
      assert.equal(receipt.screen, undefined);
    }
    await Promise.all([
      waitWithProgress('herdr_wait', { terminal: id, seconds: 11 }),
      waitWithProgress('herdr_wait_any', { terminals: [id], statuses: ['done'], seconds: 11 }),
      waitWithProgress('herdr_send', { terminal: id, text: 'no-report', wait_seconds: 11 }),
    ]);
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

    const blocked = await ok('herdr_wait', { terminal: id, after_turn: 100, statuses: ['blocked'], seconds: 1, include_screen: true });
    assert.equal(blocked.source, 'snapshot');
    assert.match(blocked.screen.text, /report-status/);
    await hc('send', '--force', id, 'report-error');
    await ok('herdr_wait', { terminal: id, statuses: ['error'], seconds: 2 });
    const error = await ok('herdr_wait', { terminal: id, statuses: ['error'], after_turn: 100, seconds: 1 });
    assert.equal(error.source, 'snapshot');
    assert.equal(error.status, 'error');
    const multiError = await ok('herdr_wait_any', { terminals: [id], after_turns: { [id]: 100 }, seconds: 1 });
    assert.equal(multiError.reason, 'matched');
    assert.equal(multiError.status, 'error');

    // Clear error state with finish-turn, then verify after_turn prevents matching stale done.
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
    const sendWait = await ok('herdr_send', { terminal: id, text: 'finish-turn', wait_seconds: 300, include_screen: true, max_chars: 100 });
    assert.match(sendWait.screen.text, /finish-turn/);
    assert(sendWait.screen.text.length <= 100);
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
    const blank = await ok('herdr_start', { template: 'gemini-test', name: 'no-task', cwd: altCwd, space: 'override' });
    assert.equal(blank.space, 'override');
    assert.equal(blank.first_message, null);
    assert.equal(blank.cwd, altCwd);
    const second = await ok('herdr_run', { argv: ['gemini-test', 'SECOND_TASK'], name: 'second-agent', cwd: altCwd, space: 'active' });
    assert.equal(second.space, 'sp-test');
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

    const terminals = ['no-task', second.address];
    const pending = await ok('herdr_wait_any', { terminals, mode: 'all', statuses: ['done'], seconds: 1, include_screen: true });
    assert.equal(pending.reason, 'timeout');
    assert.deepEqual(pending.terminals.map(t => t.reason), [undefined, 'matched']);
    assert(!pending.terminals.some(t => t.screen));
    const stale = await ok('herdr_wait_any', {
      terminals: ['second-agent'], statuses: ['done'], seconds: 1, after_turns: { [second.address]: pending.terminals[1].turn },
    });
    assert.equal(stale.reason, 'timeout');
    const after_turns = { [blank.address]: 100, 'second-agent': pending.terminals[1].turn };
    await ok('herdr_send', { terminal: blank.address, text: 'report-status' });
    const next = await ok('herdr_wait_any', { terminals, after_turns, seconds: 5, include_screen: true });
    assert.equal(next.status, 'blocked', JSON.stringify({ pending, next, after_turns }));
    assert.match(next.screen.text, /report-status/);
    await ok('herdr_send', { terminal: second.address, text: 'delayed-turn' });
    const all = await ok('herdr_wait_any', { terminals, mode: 'all', after_turns, seconds: 5, include_screen: true, max_chars: 100 });
    assert.equal(all.reason, 'all');
    assert.deepEqual(all.terminals.map(t => t.status), ['blocked', 'done']);
    assert.equal(all.terminals[1].turn, pending.terminals[1].turn + 1);
    assert(all.terminals.every(t => t.screen.text.length <= 100));
    assert.equal((await ok('herdr_close', { terminal: blank.address })).state, 'finished');
    const finished = await ok('herdr_wait_any', { terminals: [blank.address, second.address], mode: 'all', seconds: 300 });
    assert.deepEqual(finished.terminals.map(t => t.reason), ['finished', 'matched']);
    assert.equal((await ok('herdr_get', { terminal: blank.address })).state, 'finished');
    await ok('herdr_remove', { terminal: blank.address });
    await ok('herdr_close', { terminal: second.address });
    await ok('herdr_remove', { terminal: second.address });
  } finally {
    await client.close();
    if (window.listening) await new Promise(resolve => window.close(resolve));
    // These paths and the session belong to this test only. Never stop the user's core.
    await hc('server', 'stop');
    await cleanup(runtime);
  }
});

test('herdr_agent launches direct coding agent CLIs with safe interactive flags', { timeout: 60_000 }, async () => {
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
  const { call, ok } = toolCalls(client);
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

    const templates = join(isolatedEnv.XDG_CONFIG_HOME, 'herdr-core', 'templates');
    await mkdir(templates, { recursive: true });
    await writeFile(join(templates, 'codex.md'), '---\ncommand: /bin/sleep 30\nready: quiet\n---\n');
    const settingsDir = join(isolatedEnv.XDG_CONFIG_HOME, 'hc-gemini-mcp');
    await mkdir(settingsDir, { recursive: true });
    const settings = join(settingsDir, 'config.json');
    await writeFile(settings, JSON.stringify({
      default_space: 'from-file', agents: { codex: { args: ['--model', 'default'] } },
    }));
    const target = { agent: 'codex', cwd: runtime };
    for (const kind of ['auto', 'template']) {
      const result = await ok('herdr_agent', { ...target, kind });
      assert.equal(result.launch_mode, 'template');
      assert.equal(result.template, 'codex');
      assert.equal(result.space, 'from-file');
      await ok('herdr_close', { terminal: result.address });
    }
    assert.equal((await call('herdr_agent', { ...target, kind: 'template', args: ['--help'] })).isError, true);
    assert.equal((await call('herdr_agent', { agent: 'pi', cwd: runtime, kind: 'template' })).isError, true);
    for (const [agent, kind, args, expected] of [
      ['codex', 'agent', [], ['--no-daemon', '--model', 'default', '--']],
      ['codex', 'auto', ['--model', 'o3'], ['--no-daemon', '--model', 'default', '--model', 'o3', '--']],
      ['claude', 'agent', ['--'], ['--']],
      ['pi', 'agent', [], ['--']],
    ]) {
      const direct = await ok('herdr_agent', { agent, kind, cwd: runtime, args, task: '-task', space: 'none' });
      assert.equal(direct.space, null);
      assert.equal(direct.launch_mode, 'direct');
      assert.equal(direct.template, null);
      assert.deepEqual(JSON.parse(await hc('get', direct.address)).argv, [join(binDir, agent), ...expected, '-task']);
      await ok('herdr_close', { terminal: direct.address });
    }

    // aider does not accept an initial interactive task on argv.
    assert.equal((await call('herdr_agent', { agent: 'aider', cwd: runtime, task: 'NOPE' })).isError, true);

    for (const invalid of [
      { unknown: true }, { default_space: '' }, { templates: { codex: 'relative' } },
      { agents: { unknown: {} } }, { agents: { pi: { extra: true } } }, { agents: { pi: { args: [1] } } },
    ]) {
      await writeFile(settings, JSON.stringify(invalid));
      const rejected = await call('herdr_agents');
      assert.equal(rejected.isError, true);
      assert.match(rejected.content[0].text, /config\.json/);
    }
  } finally {
    await client.close();
    await hc('server', 'stop');
    await cleanup(runtime);
  }
});

test('sandbox discovery and dispatch defer inaccessible paths to Core', async () => {
  const artifacts = join(project, '.test');
  await mkdir(artifacts, { recursive: true, mode: 0o700 });
  const runtime = await mkdtemp(join(artifacts, 'sandbox-'));
  const client = new Client({ name: 'sandbox-check', version: '0.1.0' });
  const hc = join(runtime, 'hc');
  const preload = join(runtime, 'sandbox.mjs');
  const cwd = join(runtime, 'only-visible-to-core');
  const dirs = { codex: 'Library/pnpm', claude: '.volta/bin', pi: '.local/share/mise/shims', aider: '.asdf/shims' };
  try {
    for (const [agent, dir] of Object.entries(dirs)) {
      await mkdir(join(runtime, dir), { recursive: true });
      await writeFile(join(runtime, dir, agent), '', { mode: 0o700 });
    }
    // Hide host installations even when Node and agent binaries share a directory.
    await writeFile(preload, `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const access = fs.accessSync;
fs.accessSync = (path, mode) => {
  if (!path.startsWith(process.env.HOME + '/')) throw Object.assign(new Error('Denied'), { code: 'EPERM' });
  return access(path, mode);
};
syncBuiltinESMExports();
`);
    await writeFile(hc, `#!${process.execPath}
if (process.argv[2] === 'file') console.log(JSON.stringify(process.argv.slice(2)));
else process.stdin.once('data', data => {
  const { method, params, id } = JSON.parse(data);
  const result = method === 'templates.list' ? { templates: [{ name: 'review' }, { name: 'gemini' }] } : { ...params, address: 't1' };
  console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
});
`, { mode: 0o700 });
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: ['--import', preload, entryPoint],
      env: { HOME: runtime, PATH: '/usr/bin:/bin', HC_GEMINI_HC: hc, HC_GEMINI_DEFAULT_SPACE: 'sp-default' },
    }));
    const { ok } = toolCalls(client);
    const { agents } = await ok('herdr_agents');
    for (const [agent, dir] of Object.entries(dirs)) {
      assert.equal(agents.find(a => a.name === agent).path, join(runtime, dir, agent));
    }
    assert.equal(agents.find(a => a.name === 'goose').installed, false);
    const direct = await ok('herdr_agent', { agent: 'goose', cwd });
    assert.equal(direct.command, 'goose');
    assert.equal(direct.cwd, cwd);
    assert.equal(direct.space, 'sp-default');
    const collision = await ok('herdr_agent', { agent: 'gemini', kind: 'agent', cwd });
    assert.equal(collision.launch_mode, 'direct');
    assert.equal(collision.command, '/usr/bin/env');
    assert.equal((await ok('herdr_start', { name: 'review-job', template: 'review', cwd })).cwd, cwd);
    const file = await ok('herdr_file_read', { path: 'result.txt', on: 'worker' });
    assert.deepEqual(JSON.parse(file.stdout), ['file', 'read', '--on', 'worker', '--', 'result.txt']);
  } finally {
    await client.close();
    await cleanup(runtime);
  }
});
