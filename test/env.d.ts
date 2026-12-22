declare namespace Cloudflare {
	interface Env {
		/** Added by vitest.config.ts, so the tests use the real migrations. */
		TEST_MIGRATIONS: import('cloudflare:test').D1Migration[];
	}
}
