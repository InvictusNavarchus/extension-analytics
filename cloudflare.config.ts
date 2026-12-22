import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' };

export default defineConfig({
	worker: {
		name: 'extension-analytics',
		compatibilityDate: '2026-12-08',
		entrypoint,
		env: {
			// No ID yet: the production database is created at deployment.
			DB: bindings.d1(),
		},
		observability: {
			// Both record request URLs, and the DELETE URL contains an install ID (design.md §8).
			logs: { enabled: true, invocationLogs: false },
			traces: { enabled: false },
		},
	},
});
