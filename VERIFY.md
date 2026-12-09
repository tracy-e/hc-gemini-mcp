# Verify a release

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

The integration test connects over MCP using a launcher with a minimal `PATH`, compares the manual to `hc --skill`, writes and reads a fixture file, and checks terminal operations in a separate Core. The packed install should report the version in `package.json`.

To verify the desktop connection, install into your regular npm prefix and run `hc-gemini-mcp --setup` with its default launcher location. Add the printed launcher as a temporary **Local MCP** connection in Gemini. In a new chat, ask Gemini to call `herdr_skill` and check that the response matches `hc --skill`. Ask it to call `herdr_hc` with `["ls", "--help"]` and check for exit code `0` and the command help.

Call `herdr_app_list` and compare the space and tab IDs with `herdr-app ls`. If the App tool reports `spawn EPERM`, follow the [Gemini sandbox settings](README.md#gemini-sandbox-settings) instructions. Retry in a new chat with a project folder selected that is different from the Herdr App installation folder.

Remove the temporary connection from Gemini and move the `.test/package` directory to Trash when you finish.
