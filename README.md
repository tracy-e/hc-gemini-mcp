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

### Gemini sandbox settings

Keep your usual chat working directory. The window tools connect to Herdr App's local control socket while the App is running. The Core tools call `hc`. Herdr CLI calls use `HC_GEMINI_CWD` or your home folder by default, and `herdr_run` accepts a working directory for each launch.

If Gemini reports denied access to the control socket, allow the Herdr App data folder in the Herdr MCP connection's **Sandbox settings**. Its default path is `~/.config/herdr-app`. Save the connection and retry `herdr_app_list` in a chat with your usual project folder.

## What Gemini can do

| Task | Tools |
| --- | --- |
| Read the full manual shipped with your installed `hc` | `herdr_skill` or the Markdown resource `herdr://hc/skill` |
| Use any non-interactive `hc` arguments | `herdr_hc` accepts an argument array and optional text on stdin, and returns stdout, stderr, and the exit code |
| Inspect and operate on terminals | `herdr_list`, `herdr_get`, `herdr_read`, `herdr_run`, `herdr_send`, `herdr_wait`, `herdr_wait_any`, `herdr_interrupt`, `herdr_close`, `herdr_remove` |
| Discover and start coding agents | `herdr_agents`, `herdr_agent`, `herdr_templates`, `herdr_start` |
| Inspect and change the desktop layout | `herdr_app_list`, `herdr_app_status`, `herdr_app_commands`, `herdr_app_do` |

`herdr_hc` takes one argument per array entry and follows the installed CLI's syntax. For example, `{"argv":["ls","--all","--table"]}` lists all terminal records. Use `herdr_hc` for commands such as `file`, `exec`, `keys`, `keep`, `label`, and `machine`. Use the Herdr App window or `hc attach` in your own terminal for interactive sessions. A long-running program can stay in Herdr after its MCP call returns.

To wait for a particular agent state, pass its terminal address and the states to match to `herdr_wait`. For example, `{"terminal":"t7","statuses":["done","blocked","error"],"seconds":20}` returns as soon as the agent reports any of those states. When waiting after `herdr_send`, pass `after_turn` from `herdr_send` (or use `wait_seconds` on `herdr_send`) so an earlier turn's `done` state is not matched prematurely. Use `herdr_wait_any` to wait across multiple terminals in parallel. Calls end on a match, terminal exit, or timeout. This works while the tool call is active. The connector does not post background notifications to Gemini.

## Shared data and permissions

The server uses the installed `hc` and connects to the running Herdr App using the same account and default Herdr environment. It uses the existing Core and App data, so a terminal created in either client is visible from the other. Pass an App space ID from `herdr_app_list` as `space` to `herdr_run` if you want the new terminal to appear in that space.

For a custom Herdr setup, run `hc-gemini-mcp --setup` from a shell with the same `HC_SOCKET` or `HC_SESSION`, XDG directories, and `HERDR_APP_HOME` as Herdr App. `HC_GEMINI_HC` and `HC_GEMINI_APP` can point to alternate absolute executable paths. `HC_GEMINI_CWD` sets the working directory for local CLI calls and defaults to your home directory.

The connector can run programs and access existing work with your account's permissions. Terminal text and file contents returned to Gemini may include private data. Connect it only to clients you trust. For details and vulnerability reporting, see [SECURITY.md](SECURITY.md).

### Coding agents and templates

`herdr_agents` lists all installed local coding agents (`codex`, `claude`, `pi`, `opencode`, `gemini`, `aider`, `goose`) together with all Herdr Core templates (`hc templates`). `herdr_agent` launches any of those coding agents or templates in a specified project directory (`cwd`), automatically passing `--no-daemon` for Codex and interactive task flags for each supported CLI.

`herdr_templates` and `herdr_start` work with all Herdr Core templates without requiring a `gemini-*` prefix or an allowlist file. If you still want per-template default working directories, put a JSON object in `~/.config/hc-gemini-mcp/allowed-templates.json` (or under `XDG_CONFIG_HOME`); passing `cwd` to `herdr_start` overrides that default.

```json
{
  "gemini-review": "/absolute/path/to/project"
}
```

## Develop

Run `npm ci` and `npm test` with `hc` on your `PATH`. The tests exercise the generated launcher over MCP, read the installed manual, and operate on a temporary Herdr Core session. See [VERIFY.md](VERIFY.md) for a packed-install smoke test.

This project is released under the [MIT license](LICENSE).
