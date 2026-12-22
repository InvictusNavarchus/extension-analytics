import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { DOWNLOAD_ID, eventBody, INSTALL_ID } from './event.ts';
import { postEvent, send } from './request.ts';

async function storedEvents(): Promise<Record<string, unknown>[]> {
	return (await env.DB.prepare('SELECT * FROM events').all()).results;
}

it('saves an event without its unlisted fields', async () => {
	const before = Date.now();
	const response = await postEvent(
		eventBody({
			event: 'download_started',
			props: { download_id: DOWNLOAD_ID, language: 'de', course: 'Secret course' },
			url: 'https://www.udemy.com/course/secret',
		}),
		{ cf: { country: 'ID' } },
	);

	expect(response.status).toBe(204);
	expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
	const [row, ...others] = await storedEvents();
	expect(others).toEqual([]);
	expect(row).toEqual({
		id: 1,
		received_at: expect.any(Number),
		app: 'udemy-transcript',
		event: 'download_started',
		install_id: INSTALL_ID,
		app_version: '0.3.0',
		installed_on: '2026-12-22',
		install_type: 'normal',
		browser: 'firefox',
		browser_version: 146,
		os: 'linux',
		ui_language: 'en-US',
		country: 'ID',
		props: JSON.stringify({ download_id: DOWNLOAD_ID, language: 'de' }),
	});
	expect(row?.received_at).toBeGreaterThanOrEqual(before);
});

it.each([
	[false, 'ID', null],
	[undefined, 'ID', null],
	[true, 'T1', null],
	[true, 'XX', null],
	[true, undefined, null],
])('with share_country %s and country %s, stores %s', async (share_country, country, stored) => {
	await postEvent(eventBody({ share_country }), { cf: country ? { country } : {} });
	expect(await storedEvents()).toMatchObject([{ country: stored }]);
});

it.each([['{not json'], [''], [eventBody({ event: 'unknown_event' })]])('answers 400 to %j', async (body) => {
	expect((await postEvent(body)).status).toBe(400);
	expect(await storedEvents()).toEqual([]);
});

it('answers 413 to a body over 4 KB', async () => {
	expect((await postEvent(eventBody({ padding: 'x'.repeat(4096) }))).status).toBe(413);
	expect(await storedEvents()).toEqual([]);
});

it('answers 429 after 60 requests in a minute from one IP', async () => {
	const headers = { 'CF-Connecting-IP': '192.0.2.1' };
	// Invalid on purpose: they count too, and don't write to the database.
	const responses = await Promise.all(Array.from({ length: 70 }, () => postEvent('', { headers })));
	expect(responses.filter((response) => response.status === 429).length).toBeGreaterThan(0);
	expect((await postEvent(eventBody())).status).toBe(204);
});

it('answers 503 when the database fails', async () => {
	await env.DB.exec('DROP TABLE events');
	expect((await postEvent(eventBody())).status).toBe(503);
});

it('allows the preflight request', async () => {
	const response = await send('/v1/events', {
		method: 'OPTIONS',
		headers: {
			Origin: 'moz-extension://1f2e3d4c',
			'Access-Control-Request-Method': 'POST',
			'Access-Control-Request-Headers': 'content-type',
		},
	});
	expect(response.status).toBe(204);
	expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
	expect(response.headers.get('Access-Control-Allow-Methods')).toContain('POST');
	expect(response.headers.get('Access-Control-Allow-Headers')).toContain('Content-Type');
});
