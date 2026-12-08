/* Owner rule 2026-12-08: the "not audited" wording lives on ONE docs page per project. This repo holds no such
   page, so nothing it ships (source, bundled data, README, docs, examples) carries it. Never add a claim of an
   audit either. "the audited core it is built on" (PancakeSwap Infinity) is a different sentence, not matched. */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const WORDING = /not audited|unaudited|not been audited|no external audit/i;
const SKIP = new Set(["node_modules", "dist", ".git", "test", "package-lock.json"]);

function walk(path: string): string[] {
  if (statSync(path).isFile()) return /\.(ts|js|mjs|json|md|txt|yml|yaml)$/.test(path) || /Dockerfile$/.test(path) ? [path] : [];
  return readdirSync(path).flatMap((f) => (SKIP.has(f) ? [] : walk(join(path, f))));
}

describe("audit wording stays on the one docs page, not in this repo", () => {
  const files = walk(ROOT);
  it("scans the shipped files", () => {
    expect(files.length).toBeGreaterThan(20);
    expect(files.some((f) => f.endsWith("address-book.json"))).toBe(true);
  });
  it("no shipped file says the contracts are not audited", () => {
    expect(files.filter((f) => WORDING.test(readFileSync(f, "utf8"))).map((f) => relative(ROOT, f).split(sep).join("/"))).toEqual([]);
  });
});
