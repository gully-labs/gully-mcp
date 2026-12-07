# Client configuration examples

Use `npx -y github:gully-labs/gully-mcp` today (the installed command is `gully-mcp`); after the npm release, `npx -y @gullylabs/mcp` works the same. Or run it from a checkout (`node /path/to/gully-mcp/dist/cli.js`) or the Docker image.

NOTE: only the Claude Desktop format is verified (see its heading). The Claude Code, Cursor and VS Code formats are written from the clients' documented conventions as of 2026-11 and were NOT re-checked against the live docs by the author (the docs sites were unreachable from the build environment). Check the links before publishing:
- MCP specification: https://modelcontextprotocol.io/specification
- Claude Desktop: https://modelcontextprotocol.io/quickstart/user
- Claude Code: https://docs.claude.com/en/docs/claude-code/mcp
- Cursor: https://docs.cursor.com/context/model-context-protocol
- VS Code: https://code.visualstudio.com/docs/copilot/chat/mcp-servers

The optional key goes in the `env` block: `GULLY_API_KEY` (a Gully RPC key). Never paste it in chat.

## Claude Desktop (`claude_desktop_config.json`) (VERIFIED against modelcontextprotocol.io/quickstart/user on 2026-11-23: `mcpServers`, `command`, `args`, `env`)

```json
{
  "mcpServers": {
    "gully": {
      "command": "npx",
      "args": ["-y", "github:gully-labs/gully-mcp"],
      "env": { "GULLY_API_KEY": "" }
    }
  }
}
```

## Claude Code

```sh
claude mcp add gully -- npx -y github:gully-labs/gully-mcp
# with a key:
claude mcp add gully --env GULLY_API_KEY=your-key -- npx -y github:gully-labs/gully-mcp
# remote streamable HTTP server you run yourself:
claude mcp add --transport http gully http://127.0.0.1:3333/mcp
```

Project-shared `.mcp.json`:

```json
{ "mcpServers": { "gully": { "command": "npx", "args": ["-y", "github:gully-labs/gully-mcp"] } } }
```

## Cursor (`.cursor/mcp.json` or `~/.cursor/mcp.json`)

```json
{ "mcpServers": { "gully": { "command": "npx", "args": ["-y", "github:gully-labs/gully-mcp"] } } }
```

## VS Code (`.vscode/mcp.json`)

```json
{
  "servers": {
    "gully": { "type": "stdio", "command": "npx", "args": ["-y", "github:gully-labs/gully-mcp"] }
  }
}
```

## Docker

```sh
docker build -t gully-mcp .
# stdio client entry:  command "docker", args ["run","-i","--rm","gully-mcp"]
# HTTP server on localhost:
docker run --rm -p 127.0.0.1:3333:3333 gully-mcp --http --host 0.0.0.0
```
