# DEX Studio API — deployment gate

The current public storefront is a static site. This backend is a separate implementation and is NOT deployed or handling customer data yet.

Run Node 22+, install dependencies in this directory, then run npm test and npm start. Start command: node dex-api/server.mjs from repository root after installing packages in dex-api.

Before live orders: provision an isolated persistent PostgreSQL instance; confirm lawful processing, required storage location, retention, privacy notice and consent language; set DATABASE_URL, PUBLIC_ORIGIN (exact HTTPS origin), ADMIN_TOKEN (unique high-entropy secret, 32+ chars), PRIVACY_POLICY_TEXT (approved full policy, served at /privacy), ENABLE_ORDERS=1 and DATA_PROCESSING_APPROVED=1. Use secrets in service configuration, never GitHub source. Without all gates, /api/ready reports orders:false and write endpoints reject traffic. Do not reuse QRonus database without a separate approved isolation plan.

Optional NOTIFY_WEBHOOK_URL and NOTIFY_WEBHOOK_TOKEN send a minimal event (order ID only) to an approved notification integration. Email provider configuration is not available yet. Do not send personal data to an unapproved provider.

Order access uses random 256-bit bearer tokens stored only as hashes. Admin uses a separate bearer credential. The admin page stores it only in memory. PostgreSQL queries are parameterized. Basic process-local rate limits are not a substitute for production abuse protection. Before production, run integration tests against the isolated database, configure backups and retention, review security and verify browser E2E. No live payments: a payment provider contract, signed webhooks, idempotency, fiscal and refund processes remain required. Do not claim payment success or store card details.

Admin statistics are order counts, not visitor analytics. The brief helper is a structured template, not an LLM. No unapproved paid infrastructure is created.
