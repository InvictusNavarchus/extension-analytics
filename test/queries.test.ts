import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import activeInstalls from '../queries/active-installs.sql?raw';
import downloadResults from '../queries/udemy-transcript-download-results.sql?raw';
import funnel from '../queries/udemy-transcript-funnel.sql?raw';
import { DOWNLOAD_ID, eventBody } from './event.ts';
import { postEvent } from './request.ts';

const OTHER_INSTALL_ID = '0e8d3b52-6f0a-4c1e-8b7d-2a9c4f5e6d70';

function finished(result: string, extra = {}): Record<string, unknown> {
	const props = { download_id: DOWNLOAD_ID, language: 'en', result, duration: '<1m', ...extra };
	return eventBody({ event: 'download_finished', props });
}

async function run(sql: string): Promise<unknown[]> {
	return (await env.DB.prepare(sql).all()).results;
}

it('adds the current month to the saved active installs', async () => {
	await env.DB.exec("INSERT INTO monthly_totals VALUES ('2020-01', 'udemy-transcript', 'active_installs', 7)");
	await postEvent(eventBody());
	await postEvent(eventBody());
	expect(await run(activeInstalls)).toEqual([
		{ month: new Date().toISOString().slice(0, 7), app: 'udemy-transcript', active_installs: 1 },
		{ month: '2020-01', app: 'udemy-transcript', active_installs: 7 },
	]);
});

it('counts a retried download once, by its latest result', async () => {
	await postEvent(finished('error', { error_kind: 'network' }));
	await postEvent(finished('ok', { failed_share: '0', no_transcript_share: '0' }));
	expect(await run(downloadResults)).toEqual([
		{ app_version: '0.3.0', result: 'ok', error_kind: null, downloads: 1, installs: 1 },
	]);
});

it('counts the installs that reached each step', async () => {
	await postEvent(eventBody({ install_id: OTHER_INSTALL_ID }));
	await postEvent(eventBody({ event: 'popup_opened', props: { page_state: 'not_course_player' } }));
	await postEvent(eventBody({ event: 'download_started', props: { download_id: DOWNLOAD_ID, language: 'en' } }));
	expect(await run(funnel)).toEqual([
		{ installs: 2, opened_popup: 1, opened_on_course: 0, started_download: 1, got_transcripts: 0 },
	]);
});
