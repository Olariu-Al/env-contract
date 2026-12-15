import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { main, scan, variable, type Ctx } from "../src/env-contract.ts";

let secrets: object[], calls: string[], force: number;
const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
  const { pathname } = new URL(String(url));
  if (pathname.startsWith("/v1/auth/")) return json(200, { access_token: "jwt", expires_in: 3600, agent_id: "a", vault_ids: [] });
  calls.push(`${init?.method ?? "GET"} ${pathname}`);
  return force ? json(force, { detail: "forced" }) : json(200, { secrets });
}) as typeof fetch;

let ctx: Ctx, out: string[], code: string;
beforeEach(() => {
  secrets = []; calls = []; force = 0; out = []; code = "";
  ctx = { log: (s) => out.push(s), env: { ONECLAW_BASE_URL: "http://mock.local", ONECLAW_AGENT_API_KEY: "test", ONECLAW_VAULT_ID: "v" }, now: () => new Date("2026-12-15T00:00:00Z"), files: () => [{ file: "a.ts", text: code }] };
});
const found = (file: string, text: string) => scan(file, text).map((u) => `${u.name}${u.optional ? "?" : ""}:${u.line}`);

test("JavaScript: reads, fallbacks, destructuring, writes and system variables", () => {
  assert.deepEqual(found("a.ts", [
    "process.env.AA; process.env['BB']; import.meta.env.CC",
    "process.env.DD ?? 1; process.env.EE || 2; process.env.FF === 'x' && process.env.GG?.trim()",
    "process.env.SET = '1'; process.env.NODE_ENV; process.env[name]",
  ].join("\n")), ["AA:1", "BB:1", "CC:1", "DD?:2", "EE?:2", "FF:2", "GG:2"]);
  assert.deepEqual(found("a.mjs", "const {\n  HH,\n  II: local,\n  JJ = 'x',\n} = process.env;"), ["HH:2", "II:3", "JJ?:4"]);
});

test("Python, Go, Ruby, Rust and PHP", () => {
  assert.deepEqual(found("a.py", "os.environ['AA']\nos.getenv('BB')\nos.environ.get('CC', 'x')\nos.getenv('DD') or 'y'"), ["AA:1", "BB:2", "CC?:3", "DD?:4"]);
  assert.deepEqual(found("a.go", 'os.Getenv("AA")'), ["AA:1"]);
  assert.deepEqual(found("a.rb", "ENV['AA'] || 1\nENV.fetch('BB')\nENV.fetch('CC', 1)").sort(), ["AA?:1", "BB:2", "CC?:3"]);
  assert.deepEqual(found("a.rs", 'env::var("AA")?; env::var("BB").unwrap_or_default()'), ["AA:1", "BB?:1"]);
  assert.deepEqual(found("a.php", "getenv('AA') ?: 1; $_ENV['BB']"), ["AA?:1", "BB:1"]);
  assert.deepEqual(found("a.md", "process.env.AA"), []);
});

test("missing, expired and disabled secrets fail; optional and unused ones do not", async () => {
  assert.equal(variable("prod/stripe/secret-key", "prod/"), "STRIPE_SECRET_KEY");
  code = "process.env.DB_URL; process.env.API_KEY";
  secrets = [{ path: "prod/db-url" }, { path: "prod/api_key" }, { path: "prod/old" }, { path: "staging/nope" }];
  assert.equal(await main(["prod"], ctx), 0);
  assert.match(out.join("\n"), /unused    OLD/);
  assert.ok(!out.join("\n").includes("NOPE"));
  secrets = [{ path: "prod/db-url", is_disabled: true }, { path: "prod/api-key", expires_at: "2026-12-01T00:00:00Z" }];
  assert.equal(await main(["prod/"], ctx), 1);
  assert.match(out.join("\n"), /EXPIRED   API_KEY .*a\.ts:1\nDISABLED  DB_URL/);
  code = "process.env.X1 ?? 1;\nprocess.env.Y1";
  assert.equal(await main(["prod/", "--ignore", "Y1"], ctx), 0);
  code = "process.env.X1 ?? 1;\nprocess.env.X1";
  assert.equal(await main(["prod/"], ctx), 1, "one place without a fallback is enough");
  assert.match(out.at(-2) + out.join("\n"), /MISSING   X1 .*a\.ts:2/);
});

test("only the list endpoint is called, so no value is ever read; 402 stops", async () => {
  code = "process.env.AA";
  await main(["prod/"], ctx);
  assert.deepEqual(calls, ["GET /v1/vaults/v/secrets"]);
  force = 402;
  await assert.rejects(main(["prod/"], ctx), /402 quota/);
});
