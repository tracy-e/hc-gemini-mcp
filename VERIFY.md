# Verify a release

Run these commands from the checkout on macOS with Node.js, `hc`, and Herdr App installed. Open Herdr App for the Gemini check.

```sh
npm ci
npm test
mkdir -p .test/package
archive=$(npm pack --pack-destination .test/package --ignore-scripts --silent)
npm install --global --prefix .test/package/prefix ".test/package/$archive"
.test/package/prefix/bin/hc-gemini-mcp --version
XDG_CONFIG_HOME="$PWD/.test/package/config" HERDR_APP_HOME="${HERDR_APP_HOME:-$HOME/.config/herdr-app}" \
  .test/package/prefix/bin/hc-gemini-mcp --setup
```

The integration test connects over MCP using a launcher with a minimal `PATH`, compares the manual to `hc --skill`, writes and reads a fixture file, and checks terminal operations in a separate Core. The packed install should report the version in `package.json`.

To verify the desktop connection, add the printed launcher as a temporary **Local MCP** connection in Gemini. Ask it to call `herdr_skill` and `herdr_app_list`. Check that the tool response starts with the `hc` manual and that the space and tab IDs agree with `herdr-app ls`. Ask it to call `herdr_hc` with `["ls", "--help"]` and check for exit code `0` and the command help.

Remove the temporary connection from Gemini and move the `.test/package` directory to Trash when you finish.
