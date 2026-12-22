import { bindings, defineConfig, triggers } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

export default defineConfig({
	worker: {
		name: 'extension-analytics',
		compatibilityDate: '2026-12-08',
		entrypoint,
		env: {
			// No ID yet: the production database is created at deployment.
			DB: bindings.d1(),
			// Counted per Cloudflare location, so the real limit is approximate.
			RATE_LIMITER: bindings.rateLimit({ namespace: '1001', simple: { limit: 60, period: 60 } }),
		},
		// Daily retention job (design.md §6).
		triggers: [triggers.scheduled({ schedule: '0 3 * * *' })],
		observability: {
			// Both record request URLs, and the DELETE URL contains an install ID (design.md §8).
			logs: { enabled: true, invocationLogs: false },
			traces: { enabled: false },
		},
	},
});
