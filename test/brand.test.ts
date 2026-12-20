import { describe, expect, it } from "vitest";
import { LINKS, MARK, banner, bannerOn, versionLine } from "../src/brand.js";
import { VERSION } from "../src/server.js";

describe("command line banner", () => {
  it("is on only on a colour terminal", () => {
    expect(bannerOn({ isTTY: true }, {})).toBe(true);
    expect(bannerOn({ isTTY: false }, {})).toBe(false);
    expect(bannerOn(undefined, {})).toBe(false);
    expect(bannerOn({ isTTY: true }, { NO_COLOR: "1" })).toBe(false);
    expect(bannerOn({ isTTY: true }, { TERM: "dumb" })).toBe(false);
    expect(bannerOn({ isTTY: true }, { CI: "true" })).toBe(false);
  });

  it("shows the six mark lines, the name, the version, the site and the docs", () => {
    expect(banner(false, VERSION)).toBe("");
    const plain = banner(true, VERSION).replace(/\u001b\[[0-9;]*m/g, "").split("\n");
    expect(MARK).toHaveLength(6);
    MARK.forEach((row, i) => expect(plain[i]?.startsWith(`  ${row}`)).toBe(true));
    for (const x of ["Gully Labs", `gully-mcp ${VERSION}`, LINKS.site, LINKS.docs]) expect(plain.join("\n")).toContain(x);
  });

  it("--version is one plain line: the version, then the docs", () => {
    expect(versionLine(VERSION)).toBe(`gully-mcp ${VERSION} · https://docs.gullylabs.xyz`);
  });
});
