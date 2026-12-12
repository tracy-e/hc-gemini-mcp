# Herdr MCP for Gemini

Use Gemini for macOS to read the full `hc --skill` manual, run Herdr Core commands, and work with the terminals, spaces, and tabs you already use in Herdr App.

## Install and connect

You need Node.js 22 or later, [Herdr App](https://herdr.dev/) with `hc` installed, and [Gemini for macOS](https://support.google.com/gemini/answer/17011627) with the **Local MCP** option available. Open Herdr App before using the window tools.

```sh
npm install -g hc-gemini-mcp
hc-gemini-mcp --setup
```

You can also download the `.tgz` asset from the [latest GitHub release](https://github.com/tracy-e/hc-gemini-mcp/releases/latest) and pass its path to `npm install -g`.

1. In Gemini for macOS, open the MCP server connection dialog and choose **Local MCP**.
2. Set **Name** to `Herdr` and **Description** to `Work with Herdr Core and Herdr App`.
3. For **Command**, paste the absolute launcher path printed by `hc-gemini-mcp --setup`. Save the connection.
4. Start a chat and ask `@Herdr` to read the `hc` manual and list the open Herdr spaces and tabs.

Setup writes the launcher to `~/.local/bin/hc-gemini-mcp-gemini`, inside a directory allowed by Gemini's default local MCP sandbox. It records the Node.js and Herdr executable paths and saves the installed Herdr App command list. Run `hc-gemini-mcp --setup` again after updating Herdr App or changing your Node.js installation or Herdr environment, then reconnect in Gemini. Other local MCP clients can run `hc-gemini-mcp` without arguments over stdio.

### Upgrades and local installs

Run `hc-gemini-mcp --check-update` or call `herdr_check_update` with `{}` to compare the installed connector with npm’s latest release. Only explicit checks contact the registry. If the request fails or exceeds five seconds, the tool returns `latest: null` and `check_error` along with upgrade instructions. For local testing, set `HC_GEMINI_UPDATE_URL` to a mock endpoint that returns `{"version":"1.2.3"}`.

Run this command to upgrade the connector.

```sh
npm install -g hc-gemini-mcp@latest && hc-gemini-mcp --setup
```

After a release adds tools or changes parameter schemas, reconnect the server in Gemini's **Local MCP** settings. Restarting Gemini alone leaves cached tool definitions in place. If the old schema persists, remove the connection and add it again.

For a local checkout, run these commands from the repository root. Installing a directory with `npm install -g <repository-path>` can create a symlink into `~/Documents`, where the Gemini sandbox may block access to the server entry point. Installing the archive gives the launcher an independent copy. Repeat after source changes.

```sh
npm install -g "./$(npm pack --silent)"
hc-gemini-mcp --setup
```

### Gemini sandbox settings

Keep your usual chat working directory. The window tools connect to Herdr App's local control socket while the App is running. The Core tools call `hc`. Herdr CLI calls use `HC_GEMINI_CWD` or your home folder by default, and Core validates each launch’s absolute `cwd`. Gemini can dispatch work to a project even when its MCP sandbox cannot inspect that directory.

If Gemini reports denied access to the control socket, allow the Herdr App data folder in the Herdr MCP connection's **Sandbox settings**. Its default path is `~/.config/herdr-app`. Save the connection and retry `herdr_app_list` in a chat with your usual project folder.

## What Gemini can do

| Task | Tools |
| --- | --- |
| Check npm for connector updates and see the installed `hc` version | `herdr_check_update` |
| Read the full manual shipped with your installed `hc` | `herdr_skill` or the Markdown resource `herdr://hc/skill` |
| Use any non-interactive `hc` arguments | `herdr_hc` accepts an argument array and optional text on stdin, and returns stdout, stderr, and the exit code |
| Inspect and operate on terminals | `herdr_list`, `herdr_get`, `herdr_read`, `herdr_run`, `herdr_send`, `herdr_wait`, `herdr_wait_any`, `herdr_interrupt`, `herdr_close`, `herdr_remove` |
| Read a report or send named keys | `herdr_file_read`, `herdr_keys` |
| Discover and start coding agents | `herdr_agents`, `herdr_agent`, `herdr_templates`, `herdr_start` |
| Inspect and change the desktop layout | `herdr_app_list`, `herdr_app_status`, `herdr_app_commands`, `herdr_app_do` |

`herdr_hc` takes one argument per array entry and follows the installed CLI's syntax. For example, `{"argv":["ls","--all","--table"]}` lists all terminal records. Use `herdr_hc` for commands such as `file write`, `exec`, `keep`, `label`, and `machine`. Use the Herdr App window or `hc attach` in your own terminal for interactive sessions. A long-running program can stay in Herdr after its MCP call returns.

### Wait for work and collect results

`herdr_wait` and `herdr_wait_any` default to 10 seconds. Both accept `seconds` from 1 to 300. `herdr_send` returns after delivery unless you set `wait_seconds` (also 1–300). A timeout leaves work running. The connector only reports results during an active call.

When a client supplies an MCP progress token, these waits send `notifications/progress` every five seconds with elapsed seconds and the requested wait duration. Clients that reset their timeout on progress or allow long calls can wait up to 300 seconds.

In tests, **Gemini for macOS** enforced a hard timeout of about 25 seconds. `notifications/progress` currently does not extend it. In Gemini, wait **15–20 seconds per call**. After a `timeout`, continue with `herdr_wait` or `herdr_wait_any` without resending the input.

- For a follow-up, use `herdr_send` with `{"terminal":"t7","text":"Run the tests","wait_seconds":20,"include_screen":true}`. To wait separately, copy the send receipt’s `turn` into `herdr_wait` as `after_turn` alongside `statuses`, for example `{"terminal":"t7","statuses":["done","blocked","error"],"after_turn":3}`.
- For programs, `herdr_wait` with `{"terminal":"t7","output":"Server ready","seconds":20}` matches literal text printed **after** the wait starts. Blocked, error and exit can also end the wait. Use `herdr_read` for existing output. Omit `statuses` and `after_turn` with `output`.
- For parallel work, `herdr_wait_any` defaults to the first match and watches idle, done, blocked and error. Set `mode` to `"all"` to retain each terminal’s first match or exit and return `reason: "all"` with a `terminals` list. A timeout returns progress, including reasons for completed entries.

```json
{
  "terminals": ["t7", "reviewer"],
  "mode": "all",
  "after_turns": { "t7": 3, "reviewer": 1 },
  "statuses": ["done", "blocked", "error"],
  "seconds": 20,
  "include_screen": true,
  "max_chars": 2000
}
```

`herdr_wait` requires `statuses` when you supply `after_turn`. Turn thresholds require a strictly newer turn. Requested blocked and error states match immediately, including on the initial snapshot. In `after_turns`, address takes precedence over name.

All three waiting tools accept `include_screen` (default false). After a non-timeout result, they read the current screen into `screen` or report `screen_error` if it is unavailable. In all mode, each entry gets a screen when the group completes. Like `herdr_read`, this trims trailing whitespace before taking the last `max_chars` characters (100–12,000, default 6,000).

For longer reports, ask the agent to write a file and use the read-only `herdr_file_read` with `{"path":"/project/report.md","offset":1,"limit":100}`. The optional `on` selects a configured machine. The result includes `stdout`, `stderr` and `exit_code`. For an interactive prompt, inspect the screen and obtain user approval before sending `herdr_keys` with, for example, `{"terminal":"t7","keys":["down","enter"]}`.

## Shared data and permissions

The server uses the installed `hc` and connects to the running Herdr App using the same account and default Herdr environment. It uses the existing Core and App data, so a terminal created in either client is visible from the other. Terminal summaries include `title`, `command` (foreground process or launch executable), and `labels`. The connector exposes `gemini_mcp` and `herdr.space` separately as `managed` and `space` and omits those keys from `labels`.

`herdr_agent`, `herdr_start` and `herdr_run` accept a `space` ID from `herdr_app_list` or `"active"` to resolve the current space through the running App at launch. Set `HC_GEMINI_DEFAULT_SPACE` to an ID or `active` before running `--setup` to save a default. The server checks explicit `space`, then `HC_GEMINI_DEFAULT_SPACE`, then `default_space` in `config.json`. Pass `"space": "none"` to skip the default for one launch and start a background terminal without a `herdr.space` label. Without a space or default, terminals start in the background.

For a custom Herdr setup, run `hc-gemini-mcp --setup` from a shell with the same `HC_SOCKET` or `HC_SESSION`, XDG directories, and `HERDR_APP_HOME` as Herdr App. `HC_GEMINI_HC` and `HC_GEMINI_APP` can point to alternate absolute executable paths. `HC_GEMINI_CWD` sets the working directory for local CLI calls and defaults to your home directory.

The connector can run programs and access existing work with your account's permissions. Terminal text and file contents returned to Gemini may include private data. Connect it only to clients you trust. For details and vulnerability reporting, see [SECURITY.md](SECURITY.md).

### Coding agents and templates

`herdr_agents` lists all installed local coding agents (`codex`, `claude`, `pi`, `opencode`, `gemini`, `aider`, `goose`) together with all Herdr Core templates (`hc templates`). `herdr_agent` launches any of those coding agents or templates in a specified project directory (`cwd`), automatically passing `--no-daemon` for Codex and interactive task flags for each supported CLI.

Discovery reflects executables visible to the MCP process, including pnpm, Volta, mise and asdf directories. When discovery fails, Core can still resolve the command through its PATH.

`herdr_agent` defaults to `kind: "auto"`, which prefers a same-name template unless extra CLI `args` are supplied. Choose `"agent"` for the direct CLI or `"template"` for a template without extra flags. Check `launch_mode` (`"direct"` or `"template"`) and, for template tasks, `first_message.sent`. Direct Codex, Claude and Pi launches insert `--` before a task beginning with a dash unless the separator is already in `args`.

`herdr_templates` and `herdr_start` work with all Herdr Core templates without requiring a `gemini-*` prefix or an allowlist file.

### User configuration

Optionally create `~/.config/hc-gemini-mcp/config.json`. If set, `XDG_CONFIG_HOME` replaces `~/.config`. The `HC_GEMINI_CONFIG` directory overrides the entire configuration directory for both JSON files. Discovery and launch tools read the settings on each call.

```json
{
  "default_space": "active",
  "agents": {
    "codex": { "args": ["--model", "o3"] },
    "claude": { "args": ["--verbose"] }
  },
  "templates": {
    "reviewer": "/absolute/path/to/project"
  }
}
```

- All fields are optional. Unknown settings, unsupported agent names, and relative template paths cause a configuration error.
- `default_space` accepts an App space ID, `"active"` or `"none"`.
- `agents` accepts the built-in CLI names listed above. Direct launches prepend configured arguments to the caller's `args`. Each CLI decides how to handle repeated flags. Configured arguments alone never override a same-name template in auto mode.
- `templates` sets default working directories for `herdr_start`. The legacy `allowed-templates.json` remains supported as a flat map of template names to absolute paths. For the same name, `config.json` wins. An explicit `cwd` overrides both files.

## Develop

Run `npm ci` and `npm test` with `hc` on your `PATH`. The tests exercise the generated launcher over MCP, read the installed manual, and operate on a temporary Herdr Core session. See [VERIFY.md](VERIFY.md) for a packed-install smoke test.

This project is released under the [MIT license](LICENSE).
