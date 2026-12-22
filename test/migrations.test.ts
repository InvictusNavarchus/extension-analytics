import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';

it('creates the tables and indexes', async () => {
	const { results } = await env.DB.prepare(
		`SELECT name FROM sqlite_schema
		 WHERE tbl_name IN ('events', 'monthly_totals') AND sql IS NOT NULL
		 ORDER BY name`,
	).all<{ name: string }>();
	expect(results.map((row) => row.name)).toEqual([
		'events',
		'events_app_event_time',
		'events_install_time',
		'monthly_totals',
	]);
});
