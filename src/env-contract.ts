#!/usr/bin/env node
// env-contract: does the vault have every environment variable that the code asks for? Run it before you deploy.
//   env-contract prod/                  compare this git repo with the secrets under prod/ in 1Claw
//   env-contract prod/ --ignore PORT,LOG_LEVEL
// Reads names only, never a value. Exit 1 when something required is missing.
import { createClient } from "@1claw/sdk";
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

type Envelope<T> = { data: T | null; error: { message: string; detail?: string } | null; meta?: { status: number } };

function must<T>(r: Envelope<T>, what: string): T {
  if (!r.error) return r.data as T;
  const status = r.meta?.status ?? 0;
  if (status === 402) throw new Error(`${what}: 402 quota or payment required. Stopping (not retrying).`);
  throw new Error(`${what}: HTTP ${status} ${r.error.detail ?? r.error.message}`);
}

export type Use = { name: string; file: string; line: number; optional: boolean };
export type Ctx = { log: (s: string) => void; env: NodeJS.ProcessEnv; now: () => Date; files: () => { file: string; text: string }[] };

const N = "([A-Z][A-Z0-9_]+)", Q = `["'\`]`;
// `fallback` is what follows a name when the code can live without it.
const JS = { reads: [`(?:process\\.env|import\\.meta\\.env|Bun\\.env)(?:\\.${N}|\\[${Q}${N}${Q}\\])`, `Deno\\.env\\.get\\(${Q}${N}${Q}\\)`], fallback: /^\s*(\?\?|\|\||\?(?!\.))/ };
const PY = { reads: [`os\\.environ\\[${Q}${N}${Q}\\]`, `(?:os\\.environ\\.get|os\\.getenv)\\(\\s*${Q}${N}${Q}`], fallback: /^\s*(,|or\b|\)\s*or\b)/ };
const LANGUAGES: Record<string, { reads: string[]; fallback: RegExp }> = {
  ...Object.fromEntries([".js", ".mjs", ".cjs", ".jsx", ".ts", ".mts", ".cts", ".tsx", ".vue", ".svelte", ".astro"].map((e) => [e, JS])),
  ".py": PY,
  ".go": { reads: [`os\\.(?:Getenv|LookupEnv)\\("${N}"\\)`], fallback: /(?!)/ },
  ".rb": { reads: [`ENV\\[${Q}${N}${Q}\\]`, `ENV\\.fetch\\(${Q}${N}${Q}`], fallback: /^\s*(,|\|\||\)\s*\{)/ },
  ".rs": { reads: [`env::var\\("${N}"\\)`, `\\benv!\\("${N}"\\)`], fallback: /^\s*\.(unwrap_or|ok\(\))/ },
  ".php": { reads: [`getenv\\(${Q}${N}${Q}\\)`, `\\$_ENV\\[${Q}${N}${Q}\\]`], fallback: /^\s*(\?\?|\?:)/ },
};
const AMBIENT = new Set(["NODE_ENV", "PATH", "HOME", "USER", "PWD", "CI", "TZ", "TERM", "SHELL", "NO_COLOR", "FORCE_COLOR", "DEV", "PROD", "MODE"]); // set by the system or the build tool

/** Every environment variable the text reads, one entry per place. */
export function scan(file: string, text: string): Use[] {
  const language = LANGUAGES[extname(file)], uses: Use[] = [];
  if (!language) return uses;
  const add = (name: string, index: number, optional: boolean) => {
    if (!AMBIENT.has(name)) uses.push({ name, file, line: text.slice(0, index).split("\n").length, optional });
  };
  for (const read of language.reads) for (const m of text.matchAll(new RegExp(read, "g"))) {
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 40);
    if (/^\s*=(?![=>])/.test(after)) continue; // written, not read
    add(m.slice(1).find(Boolean)!, m.index, language.fallback.test(after));
  }
  if (language === JS) for (const m of text.matchAll(/\{([^{}]*)\}\s*=\s*(?:process|import\.meta|Bun)\.env\b/g))
    for (const part of m[1].matchAll(/(?:^|,)\s*([A-Z][A-Z0-9_]+)\s*(?::\s*\w+\s*)?(=)?/g)) add(part[1], m.index + 1 + part.index + part[0].indexOf(part[1]), !!part[2]);
  return uses;
}

/** `prod/database-url` under `prod/` is DATABASE_URL. */
export const variable = (path: string, prefix: string) => path.slice(prefix.length).replace(/[^A-Za-z0-9]+/g, "_").toUpperCase();

export async function main(argv: string[], ctx: Ctx): Promise<number> {
  const { values: o, positionals: [folder] } = parseArgs({ args: argv, allowPositionals: true, options: { ignore: { type: "string", default: "" } } });
  if (!folder) {
    ctx.log("env-contract <folder in the vault> [--ignore NAME,NAME]");
    return 2;
  }
  const prefix = folder.endsWith("/") ? folder : `${folder}/`;
  const apiKey = ctx.env.ONECLAW_AGENT_API_KEY ?? ctx.env.ONECLAW_API_KEY, vault = ctx.env.ONECLAW_VAULT_ID;
  if (!apiKey || !vault) throw new Error("Set ONECLAW_AGENT_API_KEY and ONECLAW_VAULT_ID (see .env.example)");

  const ignored = new Set(o.ignore.split(","));
  const uses = new Map<string, Use[]>();
  for (const { file, text } of ctx.files()) for (const u of scan(file, text)) if (!ignored.has(u.name)) uses.set(u.name, [...(uses.get(u.name) ?? []), u]);

  const c = createClient({ baseUrl: ctx.env.ONECLAW_BASE_URL ?? "https://api.1claw.co", apiKey });
  type Meta = { path: string; is_disabled?: boolean; expires_at?: string | null };
  const secrets = must((await c.secrets.list(vault, prefix, { latest: true })) as Envelope<{ secrets: Meta[] }>, "list secrets").secrets.filter((s) => s.path.startsWith(prefix));
  const stored = new Map(secrets.map((s) => [variable(s.path, prefix), s]));
  const broken = (s: Meta) => (s.is_disabled ? "disabled" : s.expires_at && new Date(s.expires_at) <= ctx.now() ? "expired" : null);

  let missing = 0;
  for (const [name, places] of [...uses].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const s = stored.get(name), why = s ? broken(s) : "missing";
    // One place without a fallback is enough to need it.
    const needed = places.find((p) => !p.optional), at = needed ?? places[0];
    if (!why) { ctx.log(`ok        ${name}`); continue; }
    if (needed) missing++;
    ctx.log(`${needed ? why.toUpperCase().padEnd(8) : "optional"}  ${name.padEnd(24)}  ${at.file}:${at.line}${needed ? "" : `  (${why}, but the code has a fallback)`}`);
  }
  for (const name of stored.keys()) if (!uses.has(name) && !ignored.has(name)) ctx.log(`unused    ${name.padEnd(24)}  ${stored.get(name)!.path} is in the vault, no code reads it`);
  ctx.log(`\n${uses.size} variables in the code, ${missing} missing from ${prefix}`);
  return missing ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = () => execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8", maxBuffer: 1 << 28 }).split("\0")
    .filter((f) => Object.hasOwn(LANGUAGES, extname(f))).flatMap((file) => {
      try { return [{ file, text: readFileSync(file, "utf8") }]; } catch { return []; } // deleted, not yet committed
    });
  try {
    process.exitCode = await main(process.argv.slice(2), { log: console.log, env: process.env, now: () => new Date(), files });
  } catch (e) {
    console.error(`env-contract: ${(e as Error).message}`);
    process.exitCode = 2;
  }
}
