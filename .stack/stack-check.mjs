#!/usr/bin/env node
// stack-check.mjs: the Gully stack check (gully-ops stack/stack-check, 2026-11-25). Vendored BYTE-IDENTICAL into every repo at
// .stack/stack-check.mjs next to .stack/snapshot.json (the pinned registry snapshot, generated in gully-ops) and .stack/checks.json
// (what this repo promises). Zero dependencies, Node 18+. Fails (exit 1) when the repo's chains, kit copies, versions or hosts
// differ from the registry, or when this file is not the one the snapshot was built with.
//   node .stack/stack-check.mjs [--root <repo root>] [--json]
// checks.json: { "repo": "<registry repo id>", "product": "<registry product id>", "checks": [ ... ] }, each check one of:
//   { "type": "kit", "kit": "<id>", "dir": "<path>" }                       every file in dir named like a kit file == the kit's blob
//   { "type": "kit-file", "kit": "<id>", "file": "<path>" }                 file sha384 == the kit's integrity (SDK copies)
//   { "type": "chains", "file": "<json>", "select": "a.b[]", "id": "<key>", "where": {"<key>": ["v1",..]}, "expect": "<rule>" }
//        expect: "product" (this product's chains with status in `statuses`, default live|beta|testnet), "rule:<name>" (snapshot.rules)
//   { "type": "value", "file": "<path>", "regex": "<re with one group>" | "json": "a.b", "equals": "<snapshot path>" | "kit:<id>.version" }
//   { "type": "addresses", "file": "<json>", "chain": "<id>", "select": "contracts", "complete": true }  every name -> address
//        in the file equals the registry address book for that chain (records in gully-ops); complete = no contract missing either
//   { "type": "hosts", "file": "<path>", "domains": ["gullycore.xyz", ...] }  every https host of those domains is a registry host
//   { "type": "socials", "file": "<path>", "product": "<id>" }       the file links every registry social of the product (default
//        this repo's product) and links no other account of that product on the same social sites (e.g. an old X handle),
//        nor any account the registry lists in the product's notSocials (e.g. Zayden and x.com/Gully_Labs)
//   RouterHouse surfaces (2026-12-10), against snapshot.routerhouse (the feature manifest generated from the live API by
//   gully-ops stack/routerhouse/gen-manifest.mjs). `paths` = files or folders (text files, read recursively):
//   { "type": "rh-openapi", "file": "<json>" }                       the copy of openapi.json == the live API's (canonical hash)
//   { "type": "rh-operations", "paths": [...] }                      every API operation path appears (Postman, Bruno, CLI, SDK)
//   { "type": "rh-chains", "paths": [...], "by": "name"|"id" }        every live chain is named
//   { "type": "rh-features", "paths": [...], "surface": "<kind>" }   every live feature with a word for that surface kind is there
//   { "type": "rh-stale", "paths": [...] }                           no phrase the manifest marks stale (e.g. "Solana ... soon")
//   (every rh-* check with `paths` also takes "exclude": [...] = files or folders left out, e.g. a copy of the live spec)
//   { "type": "rh-venues", "file": "<json>", "select": "venues[]", "chain": "<key>", "id": "<key>", "routed": "<key>" }
//        every venue the API lists is in the file with the same routed flag (a registry bundle, a vendored venue list)
// Exceptions live in the registry (kits.json `accept`, with an expiry date; RouterHouse: stack/routerhouse/features.json
// `accept`), never in this file or in checks.json.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };

export function blobSha(buf) {
  const isText = !buf.subarray(0, 8000).includes(0);
  const b = isText ? Buffer.from(buf.toString('utf8').replace(/\r\n/g, '\n'), 'utf8') : buf;
  return crypto.createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');
}
const dig = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
function select(o, p) {
  let cur = [o];
  for (const part of p.split('.')) {
    const arr = part.endsWith('[]');
    const k = arr ? part.slice(0, -2) : part;
    cur = cur.flatMap((x) => { const v = k ? x?.[k] : x; return arr ? (Array.isArray(v) ? v : []) : (v === undefined ? [] : [v]); });
  }
  return cur;
}
const lf = (b) => Buffer.from(b.toString('utf8').split('\r\n').join('\n'), 'utf8');
const sortKeys = (o) => (Array.isArray(o) ? o.map(sortKeys) : o && typeof o === 'object' ? Object.fromEntries(Object.keys(o).sort().map((k) => [k, sortKeys(o[k])])) : o);
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'build', 'coverage', '.stack']);
/** Text of files and folders (recursive), for the rh-* checks. */
function textOf(root, paths, exclude = []) {
  const parts = [];
  const skip = exclude.map((x) => path.join(root, x));
  const walk = (p) => {
    if (skip.some((x) => p === x || p.startsWith(x + path.sep))) return;
    const st = fs.statSync(p);
    if (st.isDirectory()) { for (const n of fs.readdirSync(p).sort()) if (!SKIP_DIRS.has(n)) walk(path.join(p, n)); return; }
    if (st.size > 2_000_000) return;
    const b = fs.readFileSync(p);
    if (!b.subarray(0, 8000).includes(0)) parts.push(b.toString('utf8'));
  };
  for (const p of paths || []) walk(path.join(root, p));
  return parts.join('\n');
}
/** An OpenAPI path as a regex that matches it written as {id}, :id, {{id}} or a sample value. */
const pathRe = (p) => new RegExp(`${p.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\\?\{[^}]+\\?\}/g, `(?:\\{[^}/]+\\}|\\{\\{[^}/]+\\}\\}|:[A-Za-z_]+|\\$\\{[^}]+\\}|[^/\\s"'?{}]+)`)}(?![A-Za-z0-9_/-])`);
const today = (now) => now.toISOString().slice(0, 10);

export function run({ root, snapshot, checks, selfBytes, now = new Date() }) {
  const out = [];
  const pass = (m) => out.push({ level: 'pass', m });
  const fail = (m) => out.push({ level: 'fail', m });
  const warn = (m) => out.push({ level: 'warn', m });
  const want = snapshot.stackCheck?.sha256;
  const got = crypto.createHash('sha256').update(lf(selfBytes)).digest('hex');
  if (want && want !== got) fail(`stack-check.mjs differs from the snapshot's (${got.slice(0, 12)} vs ${want.slice(0, 12)}): re-vendor both from gully-ops`);
  const product = snapshot.products.find((p) => p.id === checks.product);
  if (checks.product && !product) fail(`product ${checks.product} is not in the registry`);
  const kitOf = (id) => snapshot.kits.find((k) => k.id === id);
  const consumerOf = (kit, where) => kit.consumers.find((c) => c.repo === checks.repo && (c.dir === where || c.file === where));
  const accepted = (c, blob, label) => {
    const a = c?.accept;
    if (!a) return false;
    if (a.until < today(now)) { fail(`${label}: the registry's exception expired on ${a.until} (${a.reason})`); return true; }
    if (a.blob && a.blob !== blob) return false;
    warn(`${label}: known drift accepted until ${a.until} (${a.reason})`);
    return true;
  };
  const file = (p) => path.join(root, p);
  for (const c of checks.checks || []) {
    const label = `${c.type} ${c.kit || c.file || c.dir || ''}`.trim();
    try {
      if (c.type === 'kit') {
        const kit = kitOf(c.kit);
        if (!kit) { fail(`${label}: unknown kit`); continue; }
        const cons = consumerOf(kit, c.dir);
        if (!cons) { fail(`${label}: ${checks.repo}:${c.dir} is not listed as a consumer of ${kit.id} in the registry (kits.json)`); continue; }
        const names = fs.readdirSync(file(c.dir)).filter((n) => kit.blobs?.[n]);
        if (!names.length) { fail(`${label}: no ${kit.id} file found in ${c.dir}`); continue; }
        let ok = true;
        for (const n of names) {
          const b = blobSha(fs.readFileSync(file(path.join(c.dir, n))));
          if (b !== kit.blobs[n] && !accepted(cons, b, `${label}/${n}`)) { ok = false; fail(`${label}/${n}: not the ${kit.id} ${kit.version} file (blob ${b.slice(0, 12)}, registry ${kit.blobs[n].slice(0, 12)})`); }
        }
        if (ok) pass(`${label}: ${names.length} file(s) checked against ${kit.id} ${kit.version}`);
      } else if (c.type === 'kit-file') {
        const kit = kitOf(c.kit);
        if (!kit?.integrity) { fail(`${label}: kit has no integrity`); continue; }
        if (!consumerOf(kit, c.file)) { fail(`${label}: not listed as a consumer of ${kit.id} in the registry`); continue; }
        const h = `sha384-${crypto.createHash('sha384').update(fs.readFileSync(file(c.file))).digest('base64')}`;
        if (h === kit.integrity) pass(`${label}: ${kit.id} ${kit.version}`);
        else fail(`${label}: not ${kit.id} ${kit.version} (integrity ${h.slice(0, 20)}...)`);
      } else if (c.type === 'chains') {
        const doc = JSON.parse(fs.readFileSync(file(c.file), 'utf8'));
        let rows = select(doc, c.select);
        for (const [k, vals] of Object.entries(c.where || {})) rows = rows.filter((r) => vals.includes(r?.[k]));
        const have = new Set(rows.map((r) => String(c.id ? r?.[c.id] : r)));
        let exp;
        if (c.expect === 'product') {
          const st = c.statuses || ['live', 'beta', 'testnet'];
          exp = new Set(Object.entries(product?.chains || {}).filter(([, s]) => st.includes(s)).map(([id]) => id));
        } else if (String(c.expect).startsWith('rule:')) exp = new Set((snapshot.rules?.[c.expect.slice(5)] || []).map(String));
        else { fail(`${label}: unknown expect ${c.expect}`); continue; }
        const missing = [...exp].filter((x) => !have.has(x));
        const extra = [...have].filter((x) => !exp.has(x));
        if (!missing.length && !extra.length) pass(`${label} ${c.select}: ${have.size} chain(s) = registry`);
        else fail(`${label} ${c.select}: ${missing.length ? `missing ${missing.join(',')} ` : ''}${extra.length ? `not in registry ${extra.join(',')}` : ''}`.trim());
      } else if (c.type === 'value') {
        const txt = fs.readFileSync(file(c.file), 'utf8');
        const v = c.regex ? (txt.match(new RegExp(c.regex)) || [])[1] : dig(JSON.parse(txt), c.json);
        const [head, ...rest] = String(c.equals).split('.');
        const e = head.startsWith('kit:') ? dig(kitOf(head.slice(4)) || {}, rest.join('.')) : dig(snapshot, c.equals);
        if (v !== undefined && String(v) === String(e)) pass(`${label}: ${v}`);
        else fail(`${label}: ${v === undefined ? 'value not found' : JSON.stringify(v)} != registry ${c.equals} = ${JSON.stringify(e)}`);
      } else if (c.type === 'addresses') {
        const book = snapshot.addressBook?.[c.chain];
        if (!book) { fail(`${label}: no address book for chain ${c.chain}`); continue; }
        const map = dig(JSON.parse(fs.readFileSync(file(c.file), 'utf8')), c.select || 'contracts') || {};
        const addr = (v) => String(typeof v === 'string' ? v : v?.address ?? '');
        const norm = (a) => (/^0x/i.test(a) ? a.toLowerCase() : a);
        const wrong = Object.entries(map).filter(([k, v]) => addr(v) && norm(addr(v)) !== norm(book[k] || '')).map(([k]) => k);
        const missing = c.complete ? Object.keys(book).filter((k) => !(k in map)) : [];
        if (!wrong.length && !missing.length) pass(`${label}: ${Object.keys(map).length} address(es) = registry ${c.chain}`);
        else fail(`${label}: ${wrong.length ? `differs or unknown: ${wrong.slice(0, 8).join(',')} ` : ''}${missing.length ? `missing: ${missing.slice(0, 8).join(',')}` : ''}`.trim());
      } else if (c.type === 'hosts') {
        const txt = fs.readFileSync(file(c.file), 'utf8');
        const known = new Set(snapshot.products.flatMap((p) => p.hosts.map((h) => new URL(h.url).host)));
        const doms = c.domains || [];
        const seen = new Set([...txt.matchAll(/https:\/\/([a-z0-9.-]+)/g)].map((m) => m[1]).filter((h) => doms.some((d) => h === d || h.endsWith(`.${d}`))));
        const unknown = [...seen].filter((h) => !known.has(h));
        if (!unknown.length) pass(`${label}: ${seen.size} host(s) known`);
        else fail(`${label}: host(s) not in the registry: ${unknown.join(', ')}`);
      } else if (c.type === 'socials') {
        const pid = c.product || checks.product;
        const prod = snapshot.products.find((p) => p.id === pid);
        const want = Object.entries(prod?.socials || {}).map(([id, href]) => ({ id, href }));
        if (!want.length) { fail(`${label}: product ${pid} has no socials in the registry`); continue; }
        const txt = fs.readFileSync(file(c.file), 'utf8');
        const norm = (u) => u.toLowerCase().replace(/\/+$/, '');
        const missing = want.filter((s) => !txt.includes(s.href)).map((s) => s.id);
        // any account on the same social sites whose handle names the product but is not the registry's
        const sites = [...new Set(want.map((s) => new URL(s.href).host.replace(/^www\./, '')))];
        const known = new Set(want.map((s) => norm(s.href)));
        // the product's own Telegram bots and channels in the registry are its accounts too (2026-12-24: @kre8_bot and @kre8deploys
        // were called strangers). A retired or retiring bot is not: a page that still links it fails. Any other handle still fails.
        for (const b of snapshot.bots?.[pid] ?? prod?.bots ?? []) if (b.username && !b.retired && !b.retiring) known.add(norm(`https://t.me/${b.username}`));
        for (const h of snapshot.telegramChannels?.[pid] ?? []) known.add(norm(`https://t.me/${h}`));
        const re = new RegExp(`https://(?:www\.)?(?:${sites.map((h) => h.replace(/\./g, '\.')).join('|')})/[A-Za-z0-9_.]+/?`, 'g');
        const other = [...new Set([...txt.matchAll(re)].map((m) => m[0]))].filter((u) => !known.has(norm(u)) && u.toLowerCase().includes(pid.toLowerCase()));
        // accounts the registry marks as NOT this product's (notSocials, 2026-12-21: Zayden's X is x.com/askzayden, never @Gully_Labs)
        const low = txt.toLowerCase();
        for (const [k, list] of Object.entries(prod?.notSocials || {})) if (k !== '$comment') for (const u of list) {
          const bare = norm(u).replace(/^https:\/\/(www\.)?/, '');
          if (new RegExp(`${bare.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z0-9_])`).test(low)) other.push(u);
        }
        if (!missing.length && !other.length) pass(`${label}: ${want.length} ${pid} social(s) = registry`);
        else fail(`${label}: ${missing.length ? `missing ${missing.join(',')} ` : ''}${other.length ? `not the registry's ${pid} account: ${other.join(', ')}` : ''}`.trim());
      } else if (c.type.startsWith('rh-')) {
        const rh = snapshot.routerhouse;
        if (!rh) { fail(`${label}: the snapshot has no routerhouse manifest`); continue; }
        // exceptions: features.json `accept` { repo, check, item, until, reason }
        const acc = (item) => {
          const a = (rh.accept || []).find((x) => x.repo === checks.repo && x.check === c.type && x.item === item);
          if (!a) return false;
          if (a.until < today(now)) { fail(`${label} ${item}: the registry's exception expired on ${a.until} (${a.reason})`); return true; }
          warn(`${label} ${item}: known drift accepted until ${a.until} (${a.reason})`);
          return true;
        };
        const where = (c.paths || [c.file]).join(', ');
        if (c.type === 'rh-openapi') {
          const h = crypto.createHash('sha256').update(JSON.stringify(sortKeys(JSON.parse(fs.readFileSync(file(c.file), 'utf8'))))).digest('hex');
          if (h === rh.api.openapiSha256) pass(`${label}: = live OpenAPI ${rh.api.version} (${rh.api.operations.length} operations)`);
          else fail(`${label}: not the live OpenAPI (${h.slice(0, 12)} vs ${rh.api.openapiSha256.slice(0, 12)}): copy https://api.routerhouse.xyz/openapi.json and regenerate`);
        } else if (c.type === 'rh-operations') {
          const txt = textOf(root, c.paths, c.exclude);
          const missing = [...new Set(rh.api.operations.map((o) => o.op.split(' ')[1]))].filter((p) => !pathRe(p).test(txt) && !acc(p));
          if (!missing.length) pass(`${label}: every API path in ${where}`);
          else fail(`${label}: ${where} lacks ${missing.join(', ')}`);
        } else if (c.type === 'rh-chains') {
          const txt = textOf(root, c.paths, c.exclude).replace(/\s+/g, ' '); // a name wrapped over two lines still counts
          const live = rh.chains.filter((x) => x.status === 'live');
          const missing = live.filter((x) => !txt.includes(c.by === 'id' ? x.id : x.name)).map((x) => (c.by === 'id' ? x.id : x.name)).filter((x) => !acc(x));
          if (!missing.length) pass(`${label}: ${live.length} live chain(s) named in ${where}`);
          else fail(`${label}: ${where} does not name ${missing.join(', ')}`);
        } else if (c.type === 'rh-features') {
          const txt = textOf(root, c.paths, c.exclude);
          const want = rh.features.filter((f) => f.state === 'live' && f.surfaces?.[c.surface]);
          const missing = want.filter((f) => !new RegExp(f.surfaces[c.surface]).test(txt)).map((f) => f.id).filter((id) => !acc(id));
          if (!missing.length) pass(`${label}: ${want.length} live feature(s) shown on ${c.surface}`);
          else fail(`${label}: ${c.surface} (${where}) lacks live feature(s) ${missing.map((id) => `${id} /${want.find((f) => f.id === id).surfaces[c.surface]}/`).join(', ')}`);
        } else if (c.type === 'rh-stale') {
          const txt = textOf(root, c.paths, c.exclude);
          const hits = (rh.stale || []).filter((s) => new RegExp(s.regex).test(txt) && !acc(s.feature));
          if (!hits.length) pass(`${label}: no stale RouterHouse wording in ${where}`);
          else fail(`${label}: stale wording in ${where}: ${hits.map((h) => `"${(txt.match(new RegExp(h.regex)) || [''])[0].slice(0, 80)}" (${h.why})`).join('; ')}`);
        } else if (c.type === 'rh-venues') {
          const rows = select(JSON.parse(fs.readFileSync(file(c.file), 'utf8')), c.select || 'venues[]');
          const key = (ch, id) => `${ch}:${id}`;
          const have = Object.fromEntries(rows.map((r) => [key(String(r?.[c.chain || 'chain']), String(r?.[c.id || 'id'])), r]));
          const bad = [];
          for (const ch of rh.chains) for (const v of ch.venues) {
            const r = have[key(ch.id, v.id)];
            if (!r) { if (!acc(key(ch.id, v.id))) bad.push(`${key(ch.id, v.id)} missing`); continue; }
            if (c.routed && Boolean(r[c.routed]) !== v.routed && !acc(key(ch.id, v.id))) bad.push(`${key(ch.id, v.id)} routed=${Boolean(r[c.routed])}, API ${v.routed}`);
          }
          if (!bad.length) pass(`${label}: every API venue matches`);
          else fail(`${label}: ${bad.slice(0, 12).join('; ')}${bad.length > 12 ? ` (+${bad.length - 12})` : ''}`);
        } else fail(`${label}: unknown check type`);
      } else fail(`${label}: unknown check type`);
    } catch (e) { fail(`${label}: ${e.message}`); }
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  const root = path.resolve(opt('--root', path.resolve(path.dirname(SELF), '..')));
  const dir = path.dirname(SELF);
  const snapshot = JSON.parse(fs.readFileSync(path.join(dir, 'snapshot.json'), 'utf8'));
  const checks = JSON.parse(fs.readFileSync(path.join(dir, 'checks.json'), 'utf8'));
  const res = run({ root, snapshot, checks, selfBytes: fs.readFileSync(SELF) });
  if (args.includes('--json')) console.log(JSON.stringify(res));
  else for (const r of res) console.log(`${r.level.toUpperCase().padEnd(4)} ${r.m}`);
  const fails = res.filter((r) => r.level === 'fail').length;
  console.log(`stack-check ${checks.repo}: ${fails ? `${fails} FAIL` : 'PASS'} (${res.length} check line(s))`);
  process.exit(fails ? 1 : 0);
}
