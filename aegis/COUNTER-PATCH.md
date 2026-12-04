# Aegis rolling-window counter patch

Extract over the existing Website folder. Only aegis files are changed. Keep the existing Cloudflare route preview-only and verify it after deployment. Run `node --test worker.test.mjs` then `npx --yes wrangler@latest deploy` from aegis. Deployment creates a SQLite-backed Durable Object namespace; this is a Cloudflare migration, not Supabase. Keep the migration tag in future configurations. No new secret required: the existing event secret derives pseudonymous, host- and traffic-class-specific keys; rotating it resets those keys. No raw IP is persisted by the counter. Inactive counter data is cleared by an alarm, subject to platform availability.

The stateful counter is primary for page/media; the native rate limit bindings remain as fallback. If both mechanisms are unavailable, browsing remains fail-open. Monitor counter errors and Cloudflare usage quotas. Native telemetry throttling remains approximate and block counts are not guaranteed complete. The new counter is not a restriction on direct Supabase or Vercel traffic.

Local Node tests cover the window calculation and Worker integration with mocked bindings, not actual deployed Durable Object behavior. Live preview testing is required. Do not activate on production yet.
