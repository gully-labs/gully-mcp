#!/usr/bin/env node
import http from "node:http";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createServer, VERSION } from "./server.js";
import { LINKS, banner, bannerOn, versionLine } from "./brand.js";

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(n);
const opt = (n: string, d: string) => {
  const i = args.indexOf(n);
  return i >= 0 && args[i + 1] ? args[i + 1]! : d;
};

if (flag("--version") || flag("-v")) {
  const b = banner(bannerOn(process.stdout, process.env), VERSION);
  if (b) console.log(b);
  console.log(versionLine(VERSION));
  process.exit(0);
}
if (flag("--help") || flag("-h")) {
  // help goes to stderr: stdout is the protocol channel of this command
  const b = banner(bannerOn(process.stderr, process.env), VERSION);
  if (b) console.error(b);
  console.error(`Zayden MCP (gully-mcp ${VERSION}): read-only MCP server for the Gully ecosystem

  gully-mcp                      stdio transport (Claude Desktop, Claude Code, Cursor, VS Code)
  gully-mcp --http [--port 3333] [--host 127.0.0.1]
                                 streamable HTTP at /mcp (stateless). Binds to localhost by default.

Environment (all optional): GULLY_API_KEY (higher RPC limits, never logged), GULLY_RPC_URL, GULLY_INDEXER_URL,
GULLY_SOURCIFY_URL, GULLY_HOLDERMAP_URL, GULLY_CORE_API_URL, GULLY_MCP_TIMEOUT_MS, GULLY_MCP_MAX_RESULT_CHARS,
GULLY_MCP_HTTP_TOKEN (require "Authorization: Bearer <token>" on /mcp), GULLY_MCP_ALLOWED_ORIGINS (comma list),
ZAYDEN_API_URL (default https://api.askzayden.xyz). GULLY_MCP_ZAYDEN_EXPLAIN=on lists zayden_explain (not open yet).
Prototypes, OFF by default: GULLY_MCP_X402=on (+ GULLY_MCP_X402_PAY_URL, GULLY_MCP_X402_RESOURCE, GULLY_MCP_X402_API_KEY:
pay-per-call router quotes, receipt in the X-Payment-Receipt header); GULLY_MCP_ORDER_MODEL=on (+ _URL, _KEY, _NAME:
model help for plain-language orders, always checked against the user's words).

  gully-mcp --version            prints the version and the docs address

Links
  site  ${LINKS.site}
  docs  ${LINKS.docs}`);
  process.exit(0);
}

async function main() {
  if (!flag("--http")) {
    const server = createServer();
    await server.connect(new StdioServerTransport());
    // stdout carries the protocol: log to stderr only, never the key or request bodies
    console.error(`gully-mcp ${VERSION} ready on stdio`);
    return;
  }

  const port = Number(opt("--port", process.env.PORT ?? "3333"));
  const host = opt("--host", "127.0.0.1");
  const token = process.env.GULLY_MCP_HTTP_TOKEN;
  const allowedOrigins = (process.env.GULLY_MCP_ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const MAX_BODY = 100_000;

  const httpServer = http.createServer(async (req, res) => {
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(body));
    };
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname === "/healthz") return send(200, { ok: true, name: "gully-mcp", version: VERSION });
    if (url.pathname !== "/mcp") return send(404, { error: "not found" });
    // DNS-rebinding guard: browsers send Origin; allow none or listed or localhost
    const origin = req.headers.origin;
    if (origin && !allowedOrigins.includes(origin) && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin)) return send(403, { error: "origin not allowed" });
    if (token && req.headers.authorization !== `Bearer ${token}`) return send(401, { error: "unauthorized" });
    if (req.method !== "POST") {
      res.writeHead(405, { allow: "POST" });
      return void res.end();
    }
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > MAX_BODY) return send(413, { error: "request too large" });
      chunks.push(c as Buffer);
    }
    let body: unknown;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return send(400, { jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null });
    }
    // stateless: a fresh server and transport per request, nothing is kept between calls
    // paid quotes (GULLY_MCP_X402=on): the agent's proof of payment, passed on to the RouterHouse API as it came
    const receiptHeader = req.headers["x-payment-receipt"];
    const paymentReceipt = typeof receiptHeader === "string" && receiptHeader.length <= 200 ? receiptHeader : undefined;
    const proofHeader = req.headers["x-payment"];
    const xPayment = typeof proofHeader === "string" && proofHeader.length <= 4000 ? proofHeader : undefined;
    const server = createServer({ ...(paymentReceipt ? { paymentReceipt } : {}), ...(xPayment ? { xPayment } : {}) });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on("close", () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch {
      if (!res.headersSent) send(500, { jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null });
    }
  });
  httpServer.listen(port, host, () => console.error(`gully-mcp ${VERSION} streamable HTTP on http://${host}:${port}/mcp`));
}

main().catch((e) => {
  console.error("gully-mcp failed to start:", (e as Error).message);
  process.exit(1);
});
