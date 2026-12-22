import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { uuidV4 } from './common.ts';
import { type AnalyticsEvent, parseEvent } from './parse-event.ts';
import { saveMonthlyTotals, unlinkInactiveInstalls } from './retention.ts';

const MAX_BODY_BYTES = 4 * 1024;

const app = new Hono<{ Bindings: Env }>();

// Any origin: Firefox gives each installation a random one, and no response contains stored data.
app.use(
	'/v1/*',
	cors({ origin: '*', allowMethods: ['POST', 'DELETE'], allowHeaders: ['Content-Type'], maxAge: 24 * 60 * 60 }),
);

app.use('/v1/*', async (c, next) => {
	// The IP is used only for this call. Never store or log it.
	const { success } = await c.env.RATE_LIMITER.limit({ key: c.req.header('CF-Connecting-IP') ?? 'unknown' });
	if (!success) return c.body(null, 429);
	await next();
});

app.post('/v1/events', bodyLimit({ maxSize: MAX_BODY_BYTES, onError: (c) => c.body(null, 413) }), async (c) => {
	const event = parseEvent(await c.req.json().catch(() => null));
	if (!event) return c.body(null, 400);

	const cf = c.req.raw.cf as IncomingRequestCfProperties | undefined;
	try {
		await saveEvent(c.env.DB, event, event.share_country ? countryCode(cf?.country) : null);
	} catch (error) {
		console.error('Saving an event failed:', error);
		return c.body(null, 503);
	}
	return c.body(null, 204);
});

app.delete('/v1/installs/:installId', async (c) => {
	// Knowing the random ID is the authorization (design.md §3).
	const installId = uuidV4.safeParse(c.req.param('installId'));
	if (!installId.success) return c.body(null, 400);

	try {
		await c.env.DB.prepare('DELETE FROM events WHERE install_id = ?').bind(installId.data).run();
	} catch (error) {
		// Never 204 here: the client would forget its ID, and nobody could ask for the deletion again.
		console.error('Deleting an install failed:', error);
		return c.body(null, 503);
	}
	return c.body(null, 204);
});

app.notFound((c) => c.body(null, 404));

export default {
	fetch: app.fetch,
	async scheduled(controller, env) {
		const now = new Date(controller.scheduledTime);
		// In this order: unlinked events can no longer be counted per install.
		await saveMonthlyTotals(env.DB, now);
		await unlinkInactiveInstalls(env.DB, now);
	},
} satisfies ExportedHandler<Env>;

/** Cloudflare also uses `XX` for unknown and `T1` for Tor, which aren't countries. */
function countryCode(country: string | undefined): string | null {
	return country && country !== 'XX' && /^[A-Z]{2}$/.test(country) ? country : null;
}

async function saveEvent(db: D1Database, event: AnalyticsEvent, country: string | null): Promise<void> {
	await db
		.prepare(
			`INSERT INTO events (
				received_at, app, event, install_id, app_version, installed_on, install_type,
				browser, browser_version, os, ui_language, country, props
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		)
		.bind(
			Date.now(),
			event.app,
			event.event,
			event.install_id,
			event.app_version,
			event.installed_on ?? null,
			event.install_type,
			event.browser,
			event.browser_version ?? null,
			event.os,
			event.ui_language ?? null,
			country,
			JSON.stringify(event.props),
		)
		.run();
}
