# Security

`hc-gemini-mcp` starts a local stdio server under the account that runs your MCP client. It has access to the same Herdr Core and Herdr App data as that account, including existing terminals. Tools can run programs, read and write files through `hc`, send terminal input, and change windows or stop work. Configured Herdr machines can also be reached through `hc`.

Only connect clients you trust with that access. Tool results, including terminal screens and files, may be transmitted to the client's model provider. Review the client's permissions before granting additional file access. A disconnected MCP client can leave programs running in Herdr Core.

Report a vulnerability through [GitHub private vulnerability reporting](https://github.com/tracy-e/hc-gemini-mcp/security/advisories/new). Describe the affected version, the expected behavior, and the impact. Use a minimal example and omit credentials or private terminal data.
