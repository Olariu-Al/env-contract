// The one live test (ONECLAW_SMOKE=1, keys in .env; the vault needs prod/database-url): one name is there, one is not.
import { test } from "node:test";
import assert from "node:assert/strict";
import { main } from "../src/env-contract.ts";

test("live: finds what is missing", { skip: process.env.ONECLAW_SMOKE !== "1" }, async () => {
  const out: string[] = [], files = () => [{ file: "a.ts", text: "process.env.DATABASE_URL; process.env.SURELY_NOT_THERE" }];
  assert.equal(await main(["prod/"], { log: (s) => out.push(s), env: process.env, now: () => new Date(), files }), 1);
  assert.match(out.join("\n"), /ok        DATABASE_URL\nMISSING   SURELY_NOT_THERE/);
});
