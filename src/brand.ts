// The banner for `gully-mcp --help` and `--version`, and the links both carry.
// MARK is the Gully Labs G mark (Gully Labs branding kit, kit/logo/mark-color.svg) rendered to six lines of ASCII by
// ink coverage: a rendering of the kit file, not a redraw. The colour is the kit blue #3754A0.

export const LINKS = { site: "https://gullylabs.xyz", docs: "https://docs.gullylabs.xyz" };

export const MARK = ["@@@@@@@@@@@@", "@@@*********", "@@@  =======", "@@@  @@@@@@@", "@@@----- @@@", "@@@@@@@@ %@@"];

type Env = Record<string, string | undefined>;

/** The banner only on a colour terminal: never with NO_COLOR, TERM=dumb, CI or a pipe. */
export function bannerOn(stream: { isTTY?: boolean } | undefined, env: Env): boolean {
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== "") return false;
  if (env.TERM === "dumb" || (env.CI ?? "") !== "") return false;
  return stream?.isTTY === true;
}

/** Six lines: the mark in the kit blue, the name, the version, site and docs. "" when off. */
export function banner(on: boolean, version: string): string {
  if (!on) return "";
  const blue = "\u001b[38;2;55;84;160m";
  const reset = "\u001b[0m";
  const beside = [`\u001b[1mGully Labs${reset}`, `${blue}gully-mcp ${version}${reset} (Zayden MCP)`, "", `${blue}site${reset}  ${LINKS.site}`, `${blue}docs${reset}  ${LINKS.docs}`, ""];
  return MARK.map((row, i) => `  ${blue}${row}${reset}${beside[i] ? `  ${beside[i]}` : ""}`).join("\n") + "\n";
}

/** `gully-mcp --version`: the version and where the docs are, on one line. */
export const versionLine = (version: string): string => `gully-mcp ${version} · ${LINKS.docs}`;
