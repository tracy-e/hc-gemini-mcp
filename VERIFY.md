# Verify 0.3.1

Run these commands from the checkout on macOS with Node.js, `hc`, and Herdr App installed. Open Herdr App for the Gemini check.

```sh
npm ci
npm test
mkdir -p .test/package
archive=$(npm pack --pack-destination .test/package --ignore-scripts --silent)
npm install --global --prefix .test/package/prefix ".test/package/$archive"
.test/package/prefix/bin/hc-gemini-mcp --version
HC_GEMINI_LAUNCHER_DIR="$PWD/.test/package" \
  .test/package/prefix/bin/hc-gemini-mcp --setup
```

The integration test connects over MCP using a launcher with a minimal `PATH`, compares the manual to `hc --skill`, writes and reads a fixture file, and checks terminal operations in a separate Core. It also exercises the App control socket with the App CLI disabled after setup. The packed install and the MCP handshake should both report `0.3.1`. The tests also check config precedence, filtered terminal labels, and progress notifications at five and ten seconds for all three waiting tools.

To verify the desktop connection, install the archive with `npm install -g ".test/package/$archive"` and run `hc-gemini-mcp --setup` with its default launcher location. Reconnect any existing Local MCP entry to refresh cached schemas, or add the printed launcher as a temporary **Local MCP** connection in Gemini. In a new chat, ask Gemini to call `herdr_skill` and check that the response matches `hc --skill`. Ask it to call `herdr_hc` with `["ls", "--help"]` and check for exit code `0` and the command help.

In a new chat with your usual project folder, call `herdr_app_list` and compare the space and tab IDs with `herdr-app ls`. Also call `herdr_app_status` and `herdr_app_commands`. If Gemini reports denied access to the socket, follow the [Gemini sandbox settings](README.md#gemini-sandbox-settings) instructions and retry in the same project.

For status matching, pass a live terminal's address, its current agent state in `statuses`, and `seconds: 1` to `herdr_wait`. Check for `reason: "matched"` and `source: "snapshot"`. Repeat with `statuses: ["error"]` on a healthy agent that stays in its current state and check for `reason: "timeout"`. The integration test also changes an agent's state during the call and checks for `source: "event"`.

For a long wait, use a test terminal that stays quiet for at least 25 seconds. Ask Gemini to run `herdr_wait` with `seconds: 25` and `statuses: ["done"]`. Check whether the call returns a normal timeout or the client imposes its own deadline. Progress requires a client-supplied token.

Remove the temporary connection from Gemini and move the `.test/package` directory to Trash when you finish.
