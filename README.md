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

Setup writes the launcher to `~/.local/bin/hc-gemini-mcp-gemini`, inside a directory allowed by Gemini's default local MCP sandbox. The launcher records the Node.js and Herdr executable paths so it can start from the desktop with a minimal `PATH`. Run `hc-gemini-mcp --setup` again after changing your Node.js installation or Herdr environment, then reconnect in Gemini. Other local MCP clients can run `hc-gemini-mcp` without arguments over stdio.

### Gemini sandbox settings

Gemini's sandbox applies to the launcher, Node.js, the installed package, and both Herdr commands. If `herdr_app_list` reports `spawn EPERM` or `Operation not permitted`, grant the connection access to the folder that contains `Herdr.app`.

1. In the Herdr MCP connection, open **Sandbox settings → Customize Sandbox → Add Folder**. Choose `~/Applications` for a per-user installation or `/Applications` for a system-wide installation. In a macOS folder picker, press Shift-Command-G to enter the path directly.
2. If Gemini shows a list of connected folders, select the entry with the exact path you need. Gemini may display both entries as **Applications**, with their different paths underneath. If the path is missing, add it in **Settings → Connected folders** and return to the connection settings.
3. Save and reconnect Herdr MCP. In a new chat with your usual project folder or no folder selected, retry `herdr_app_list`.

The sandbox folder grants this connection permission to start `herdr-app`. Keep your usual chat working directory. Herdr CLI calls use `HC_GEMINI_CWD` or your home folder by default, and `herdr_run` accepts a working directory for each launch.

If the error points to Herdr's configuration or socket, add the path reported by the tool. The default Herdr App and Core configuration directories are `~/.config/herdr-app` and `~/.config/herdr-core`. **Full Access** grants this connection access to all folders on your Mac.

## What Gemini can do

| Task | Tools |
| --- | --- |
| Read the full manual shipped with your installed `hc` | `herdr_skill` or the Markdown resource `herdr://hc/skill` |
| Use any non-interactive `hc` arguments | `herdr_hc` accepts an argument array and optional text on stdin, and returns stdout, stderr, and the exit code |
| Inspect and operate on terminals | `herdr_list`, `herdr_get`, `herdr_read`, `herdr_run`, `herdr_send`, `herdr_wait`, `herdr_interrupt`, `herdr_close`, `herdr_remove` |
| Inspect and change the desktop layout | `herdr_app_list`, `herdr_app_status`, `herdr_app_commands`, `herdr_app_do` |
| Launch an opt-in preset | `herdr_templates`, `herdr_start` |

`herdr_hc` takes one argument per array entry and follows the installed CLI's syntax. For example, `{"argv":["ls","--all","--table"]}` lists all terminal records. Use `herdr_hc` for commands such as `file`, `exec`, `keys`, `keep`, `label`, and `machine`. Use the Herdr App window or `hc attach` in your own terminal for interactive sessions. A long-running program can stay in Herdr after its MCP call returns.

## Shared data and permissions

The server calls the installed `hc` and `herdr-app` using the same account and default Herdr environment. It uses the existing Core and App data, so a terminal created in either client is visible from the other. Pass an App space ID from `herdr_app_list` as `space` to `herdr_run` if you want the new terminal to appear in that space.

For a custom Herdr setup, run `hc-gemini-mcp --setup` from a shell with the same `HC_SOCKET` or `HC_SESSION`, XDG directories, and `HERDR_APP_HOME` as Herdr App. `HC_GEMINI_HC` and `HC_GEMINI_APP` can point to alternate absolute executable paths. `HC_GEMINI_CWD` sets the working directory for local CLI calls and defaults to your home directory.

The connector can run programs and access existing work with your account's permissions. Terminal text and file contents returned to Gemini may include private data. Connect it only to clients you trust. For details and vulnerability reporting, see [SECURITY.md](SECURITY.md).

### Optional launch presets

Regular Herdr templates are available through `herdr_hc` with `templates` and `run`. To use the dedicated preset tools, put a JSON object in `~/.config/hc-gemini-mcp/allowed-templates.json` or the equivalent directory under `XDG_CONFIG_HOME`. Each key is an existing `gemini-*` Herdr template name and each value is its absolute working directory.

```json
{
  "gemini-review": "/absolute/path/to/project"
}
```

## Develop

Run `npm ci` and `npm test` with `hc` on your `PATH`. The tests exercise the generated launcher over MCP, read the installed manual, and operate on a temporary Herdr Core session. See [VERIFY.md](VERIFY.md) for a packed-install smoke test.

This project is released under the [MIT license](LICENSE).
