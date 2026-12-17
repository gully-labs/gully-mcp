# Client configuration examples

Use `npx -y github:gully-labs/gully-mcp` today (the installed command is `gully-mcp`); after the npm release, `npx -y @gullylabs/mcp` works the same. Or run it from a checkout (`node /path/to/gully-mcp/dist/cli.js`) or the Docker image.

Format checks (2026-12-17): Claude Code against https://code.claude.com/docs/en/mcp (`claude mcp add [options] <name> -- <command> [args...]`, `--scope local|project|user`); VS Code against https://code.visualstudio.com/docs/agents/reference/mcp-configuration (top-level `servers`, `type: "stdio"`); Claude Desktop against modelcontextprotocol.io/quickstart/user (2026-11-23). Cursor's docs link now redirects off-site, so its format (`mcpServers` in `.cursor/mcp.json`) was not re-checked.

The server shows up in your assistant as "Zayden MCP". The examples name the entry `gully`; any name works (the README uses `zayden`).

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
claude mcp add --transport stdio gully -- npx -y github:gully-labs/gully-mcp
# with a key:
claude mcp add --env GULLY_API_KEY=your-key --transport stdio gully -- npx -y github:gully-labs/gully-mcp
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
