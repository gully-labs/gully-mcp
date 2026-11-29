// Builds src/data/address-book.json from the Gully Core SDK records (gully-labs/gully-core-sdk, packages/sdk/records/gully-core-<id>.json).
// Usage: node scripts/gen-address-book.mjs <path-to>/packages/sdk/records
import fs from "node:fs";
import path from "node:path";
const dir = process.argv[2];
if (!dir) throw new Error("usage: gen-address-book.mjs <records dir>");
const out = {};
for (const f of fs.readdirSync(dir).filter((x) => /^gully-core-\d+\.json$/.test(x)).sort()) {
  const j = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
  out[j.chainId] = {
    chainId: j.chainId, network: j.network, explorer: j.explorer ?? null, version: j.version, deployedAt: j.deployedAt,
    governanceSafe: j.governanceSafe, feeRecipient: j.feeRecipient, installedFeeController: j.installedFeeController ?? null,
    reused: j.reused ?? {},
    contracts: Object.fromEntries(Object.entries(j.contracts ?? {}).map(([k, v]) => [k, { address: v.address, contract: v.contract, package: v.package }])),
  };
}
// Gully Core on Solana (its own chain family; devnet only until a mainnet record exists): gully-core-solana-<cluster>.json
const solana = {};
for (const f of fs.readdirSync(dir).filter((x) => /^gully-core-solana-[a-z-]+\.json$/.test(x)).sort()) {
  const j = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
  solana[j.cluster] = {
    family: "solana", cluster: j.cluster, version: j.version, deployedAt: j.deployedAt, updatedAt: j.updatedAt ?? null, audited: j.audited === true,
    explorer: "https://explorer.solana.com", explorerQuery: j.cluster === "mainnet-beta" ? "" : `?cluster=${j.cluster}`,
    governance: { kind: j.governance.kind, multisig: j.governance.multisig, threshold: j.governance.threshold, members: j.governance.members, upgradeAuthority: j.governance.upgradeAuthority, vaults: j.governance.vaults },
    accounts: j.accounts ?? {},
    programs: Object.fromEntries(Object.entries(j.programs ?? {}).map(([k, v]) => [k, { address: v.address, program: v.program, role: v.role ?? null }])),
  };
}
fs.writeFileSync(new URL("../src/data/address-book.json", import.meta.url), JSON.stringify({ generatedFrom: "gully-labs/gully-core-sdk packages/sdk/records", chains: out, solana }, null, 1) + "\n");
console.log("chains:", Object.keys(out).join(","), "solana:", Object.keys(solana).join(","));
