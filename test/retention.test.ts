import { createScheduledController } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import worker from '../src/index.ts';
import { unlinkInactiveInstalls } from '../src/retention.ts';
import { DOWNLOAD_ID } from './event.ts';

async function insertEvent(install: string, receivedAt: string, event = 'consent_given', props = {}): Promise<void> {
	await env.DB.prepare(
		`INSERT INTO events (received_at, app, event, install_id, app_version, installed_on, install_type, browser, os, props)
		 VALUES (?, 'udemy-transcript', ?, ?, '0.3.0', '2025-01-01', 'normal', 'firefox', 'linux', ?)`,
	)
		.bind(Date.parse(receivedAt), event, install, JSON.stringify(props))
		.run();
}

function insertDownload(install: string, receivedAt: string, result: string): Promise<void> {
	return insertEvent(install, receivedAt, 'download_finished', { download_id: DOWNLOAD_ID, result });
}

async function runJob(now: string): Promise<void> {
	await worker.scheduled(createScheduledController({ scheduledTime: new Date(now) }), env);
}

async function rows(sql: string): Promise<unknown[]> {
	return (await env.DB.prepare(sql).all()).results;
}

const totals = () => rows('SELECT month, metric, value FROM monthly_totals ORDER BY month, metric');
const events = () => rows('SELECT install_id, installed_on, props FROM events ORDER BY id');

describe('unlinking', () => {
	it('happens after 12 months of silence and not before', async () => {
		await insertDownload('a', '2026-01-10T12:00:00Z', 'ok');
		const linked = [
			{
				install_id: 'a',
				installed_on: '2025-01-01',
				props: JSON.stringify({ download_id: DOWNLOAD_ID, result: 'ok' }),
			},
		];

		await runJob('2027-01-10T12:00:00Z');
		expect(await events()).toEqual(linked);

		await runJob('2027-01-10T12:00:01Z');
		expect(await events()).toEqual([{ install_id: null, installed_on: null, props: '{"result":"ok"}' }]);
	});

	it('keeps old events of an install that is still active', async () => {
		await insertEvent('a', '2025-01-10T00:00:00Z');
		await insertEvent('a', '2026-12-01T00:00:00Z');
		await insertEvent('b', '2025-01-10T00:00:00Z');

		await runJob('2027-01-10T00:00:00Z');
		expect(await events()).toMatchObject([{ install_id: 'a' }, { install_id: 'a' }, { install_id: null }]);
	});

	it('continues in the next run when it reaches its limit', async () => {
		for (let i = 0; i < 3; i++) await insertEvent('a', '2025-01-10T00:00:00Z');
		const now = new Date('2027-01-10T00:00:00Z');
		const linked = 'SELECT COUNT(*) AS n FROM events WHERE install_id IS NOT NULL';

		await unlinkInactiveInstalls(env.DB, now, 2);
		expect(await rows(linked)).toEqual([{ n: 1 }]);
		await unlinkInactiveInstalls(env.DB, now, 2);
		expect(await rows(linked)).toEqual([{ n: 0 }]);
	});
});

describe('monthly totals', () => {
	it('counts installs and first downloads of each finished month', async () => {
		await insertDownload('a', '2026-10-31T23:59:59Z', 'ok');
		await insertDownload('b', '2026-10-05T00:00:00Z', 'no_transcripts');
		await insertDownload('a', '2026-11-01T00:00:00Z', 'ok');
		await insertDownload('b', '2026-11-02T00:00:00Z', 'partial');
		await insertDownload('b', '2026-11-03T00:00:00Z', 'ok');
		await insertDownload('c', '2026-12-01T00:00:00Z', 'ok');

		await runJob('2026-12-22T03:00:00Z');
		expect(await totals()).toEqual([
			{ month: '2026-10', metric: 'active_installs', value: 2 },
			{ month: '2026-10', metric: 'first_downloads', value: 1 },
			{ month: '2026-11', metric: 'active_installs', value: 2 },
			{ month: '2026-11', metric: 'first_downloads', value: 1 },
		]);
	});

	it('stay the same when the job runs again after events were unlinked or deleted', async () => {
		await insertDownload('a', '2025-10-05T00:00:00Z', 'ok');
		await insertDownload('b', '2025-10-05T00:00:00Z', 'ok');

		await runJob('2025-11-01T03:00:00Z');
		const saved = await totals();
		expect(saved).toHaveLength(2);

		await env.DB.exec("DELETE FROM events WHERE install_id = 'b'");
		await runJob('2025-11-01T03:00:00Z');
		expect(await totals()).toEqual(saved);

		await runJob('2026-10-31T03:00:00Z');
		await runJob('2026-10-31T03:00:00Z');
		expect(await events()).toMatchObject([{ install_id: null }]);
		expect((await totals()).slice(0, 2)).toEqual(saved);
	});

	it('are saved before a late first run unlinks the events', async () => {
		await insertDownload('a', '2025-01-05T00:00:00Z', 'ok');
		await runJob('2026-03-01T03:00:00Z');
		expect(await events()).toMatchObject([{ install_id: null }]);
		expect((await totals())[0]).toEqual({ month: '2025-01', metric: 'active_installs', value: 1 });
	});

	it('are empty without any events', async () => {
		await runJob('2026-12-22T03:00:00Z');
		expect(await totals()).toEqual([]);
	});
});
