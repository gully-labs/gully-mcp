/**
 * Zayden tools: questions answered from the Gully docs (POST /v1/ask) and, once it opens, plain-words explanations of
 * a transaction, address or call data (POST /v1/explain). Both call the public Zayden API (default
 * https://api.askzayden.xyz, override with ZAYDEN_API_URL). No key is sent: the API is free and limited per IP.
 */
import { z } from "zod";
import type { Ctx } from "./context.js";
import { GullyError } from "./http.js";
import type { Tool } from "./tools.js";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 500): string | null => (typeof v === "string" ? v.slice(0, max) : null);

function upstreamError(json: unknown): { code: string | null; message: string | null } {
  const e = isObj(json) && isObj(json.error) ? json.error : null;
  return { code: str(e?.code, 64), message: str(e?.message, 300) };
}

/** 429 from the Zayden API: same structured error, with a hint that fits a free, per-IP limit. */
async function zaydenPost(ctx: Ctx, path: string, body: unknown) {
  try {
    return await ctx.http.postJsonStatus(`${ctx.cfg.zayden.api}${path}`, body);
  } catch (e) {
    if (e instanceof GullyError && e.code === "rate_limited") {
      throw new GullyError("rate_limited", "Zayden's free limit for this network address is used up for now.", {
        ...e.extra,
        hint: "Wait and retry. The free limit is per minute and per day.",
      });
    }
    throw e;
  }
}

const MODE_NOTES: Record<string, string> = {
  answer: "Answer written by the model from the Gully docs only; check the sources before you rely on it.",
  retrieval_only: "The Zayden model is not answering right now, so the answer lists the matching doc sections. Open the sources for the full text.",
  not_in_docs: "The Gully docs do not cover this question. Do not fill the gap with a guess.",
};

const zaydenAsk: Tool = {
  name: "zayden_ask",
  title: "Ask Zayden (Gully docs)",
  description:
    "Ask Zayden a question about Gully products (Gully Chain, Gully Core, RouterHouse, Gully RPC, Gully ID, Gully Pay, Cairn, kre8 and more). The answer comes only from the public Gully docs and carries numbered sources with links. Free, no key, limited per minute and per day. When the docs do not cover the question it says so instead of guessing.",
  inputSchema: {
    question: z.string().trim().min(2).max(2000).describe("The question, 2 to 2000 characters."),
    history: z
      .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(4000) }))
      .max(10)
      .optional()
      .describe("Earlier turns of this conversation, oldest first (optional, at most 10)."),
  },
  async run(ctx, a: { question: string; history?: { role: string; content: string }[] }) {
    const { status, json } = await zaydenPost(ctx, "/v1/ask", { question: a.question, ...(a.history?.length ? { history: a.history } : {}) });
    if (status >= 400) {
      const e = upstreamError(json);
      if (status === 400 || status === 413) throw new GullyError("bad_input", e.message ?? "Zayden refused the question.", { status });
      if (status === 503) throw new GullyError("not_available", e.message ?? "Zayden's docs index is not ready.", { status, hint: "Retry in a few minutes." });
      throw new GullyError("upstream_error", `Zayden answered HTTP ${status}.`, { status });
    }
    if (!isObj(json) || typeof json.answer !== "string") throw new GullyError("upstream_error", "Zayden answered in an unexpected shape.");
    const mode = str(json.mode, 32) ?? "answer";
    const citations = Array.isArray(json.citations) ? json.citations.filter(isObj).slice(0, 12) : [];
    const index = isObj(json.index) ? json.index : null;
    return {
      source: `${ctx.cfg.zayden.api}/v1/ask`,
      notes: [MODE_NOTES[mode] ?? MODE_NOTES.answer!],
      data: {
        mode,
        answer: json.answer,
        sources: citations.map((c) => ({ n: c.n, title: str(c.title, 200), section: str(c.section, 200), product: str(c.product, 80), url: str(c.url, 500) })),
        grounded: typeof json.grounded === "boolean" ? json.grounded : undefined,
        modelState: str(json.state, 32),
        docsIndex: index ? { builtAt: str(index.builtAt, 40), chunks: typeof index.chunks === "number" ? index.chunks : null } : null,
      },
    };
  },
};

const NOT_OPEN = "Zayden Explain is not open yet.";

const zaydenExplain: Tool = {
  name: "zayden_explain",
  title: "Zayden: explain a transaction, address or call data",
  description:
    "Ask Zayden what a transaction, address, token or raw call data does, in plain words: facts read from chain with their sources, a checklist, and a short summary. Never says anything is safe. Pass a 0x transaction hash (all served chains are searched when chainId is left out), a 0x address with its chainId, or 0x call data. Answers 'not open yet' until Zayden opens this feature.",
  enabled: (cfg) => cfg.zayden.explain,
  inputSchema: {
    input: z
      .string()
      .regex(/^0x([0-9a-fA-F]{40}|[0-9a-fA-F]{64}|([0-9a-fA-F]{2}){4,30000})$/, "must be a 0x transaction hash, a 0x address or 0x call data")
      .describe("A 0x transaction hash (66 characters), a 0x address (42 characters) or 0x call data."),
    chainId: z.number().int().positive().optional().describe("EVM chain id. Needed for an address; optional for a transaction hash."),
  },
  async run(ctx, a: { input: string; chainId?: number }) {
    const { status, json } = await zaydenPost(ctx, "/v1/explain", { input: a.input, ...(a.chainId ? { chainId: a.chainId } : {}) });
    if (status >= 400) {
      const e = upstreamError(json);
      // The gateway answers 404 with code not_switched_on while the feature is off, and "No route for ..." before it ships.
      if (status === 404 && (e.code === "not_switched_on" || /^No route/i.test(e.message ?? ""))) {
        throw new GullyError("not_available", NOT_OPEN, { status, hint: "Use explain_transaction for a decoded transaction until then." });
      }
      if (status === 404) throw new GullyError("not_found", e.message ?? "Zayden found nothing for that input.", { status });
      if (status === 400) throw new GullyError("bad_input", e.message ?? "Zayden refused the input.", { status });
      throw new GullyError("upstream_error", e.message ?? `Zayden answered HTTP ${status}.`, { status });
    }
    if (!isObj(json)) throw new GullyError("upstream_error", "Zayden answered in an unexpected shape.");
    const chain = isObj(json.chain) && typeof json.chain.id === "number" ? json.chain.id : undefined;
    return {
      source: `${ctx.cfg.zayden.api}/v1/explain`,
      ...(chain ? { chainId: chain } : {}),
      notes: ["Facts come from chain reads with their sources; the summary is plain words, not advice, and never a safety verdict."],
      data: json,
    };
  },
};

export const ZAYDEN_TOOLS: Tool[] = [zaydenAsk, zaydenExplain];
