# env-contract

**Fail the build when the code needs a variable that production does not have.** You add `process.env.WEBHOOK_SECRET`, it works on your laptop, and it
crashes on deploy, because nobody put it in the vault. `env-contract` reads your code, lists the variables it asks for, and compares them with the names
in your [1Claw](https://1claw.co) vault.

![env-contract: two variables are in the vault, two are missing with file and line, one has a fallback, one stored secret is unused](docs/demo.gif)

## How 1Claw is used

| 1Claw feature | Where | Endpoint |
|---|---|---|
| **Secret list, names only**: the one call this tool makes, so it never sees a value | `main()` in `src/env-contract.ts` | `GET /v1/vaults/:id/secrets?prefix=&latest=true` |
| **Expiry and disabled flags**: a secret that expired counts as missing | `main()` | same response |
| **Folders as environments**: `prod/` and `staging/` are checked separately | the argument | same request |
| **Scoped agent key** for CI | setup below | vault policy |

## Usage

```bash
env-contract prod/
env-contract staging/ --ignore PORT,LOG_LEVEL
```

`prod/database-url`, `prod/DATABASE_URL` and `prod/database/url` all count as `DATABASE_URL`. Exit code 1 means something required is missing.

In a GitHub workflow:

```yaml
- uses: actions/checkout@v4
- uses: actions/checkout@v4
  with: { repository: Olariu-Al/env-contract, path: .env-contract }
- uses: actions/setup-node@v4
  with: { node-version: 22 }
- run: npm ci --prefix .env-contract && node .env-contract/src/env-contract.ts prod/
  env:
    ONECLAW_AGENT_API_KEY: ${{ secrets.ONECLAW_AGENT_API_KEY }}
    ONECLAW_VAULT_ID: ${{ vars.ONECLAW_VAULT_ID }}
```

## What it understands

JavaScript and TypeScript (`process.env`, `import.meta.env`, `Deno.env`, `Bun.env`, destructuring), Python, Go, Ruby, Rust and PHP. A variable with a
fallback, such as `process.env.PORT ?? 3000`, is reported as optional and does not fail the check. `NODE_ENV`, `PATH`, `CI` and similar are skipped.

## Limits

- It finds names written out in the code. `process.env[name]` is invisible to it.
- It reads text, not syntax, so a variable in a comment counts too. Use `--ignore`.
- Only files in the git repository are read, without those in `.gitignore`.
- "Unused" means unused in this repository. Another service may still need the secret.

## Setup

Node 22.18+.

```bash
npm ci
cp .env.example .env
npm link                    # puts env-contract on your PATH; it reads its settings from the environment
```

The key needs a policy on the folder it checks, such as `read` on `prod/**`.

## Tests

```bash
npm test                    # mocked, no network
npm run smoke               # live: one name is found, one is missing (ONECLAW_SMOKE=1)
```
