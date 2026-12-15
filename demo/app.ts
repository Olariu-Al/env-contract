// A small app for the demo. It is only read by env-contract, never run.
const db = process.env.DATABASE_URL;
const { STRIPE_KEY, LOG_LEVEL = "info" } = process.env;
const webhook = process.env.WEBHOOK_SECRET!;

export { db, STRIPE_KEY, LOG_LEVEL, webhook };
