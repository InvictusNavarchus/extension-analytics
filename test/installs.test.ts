import { env } from 'cloudflare:workers';
import { expect, it } from 'vitest';
import { eventBody, INSTALL_ID } from './event.ts';
import { postEvent, send } from './request.ts';

const OTHER_INSTALL_ID = '0e8d3b52-6f0a-4c1e-8b7d-2a9c4f5e6d70';

function deleteInstall(id: string): Promise<Response> {
	return send(`/v1/installs/${id}`, { method: 'DELETE' });
}

async function storedInstallIds(): Promise<unknown[]> {
	const { results } = await env.DB.prepare('SELECT install_id FROM events ORDER BY id').all();
	return results.map((row) => row.install_id);
}

it.each([INSTALL_ID, INSTALL_ID.toUpperCase()])('deletes every event of only the install %s', async (id) => {
	await postEvent(eventBody());
	await postEvent(eventBody({ install_id: OTHER_INSTALL_ID }));
	await postEvent(eventBody({ event: 'popup_opened', props: { page_state: 'ready' } }));

	expect((await deleteInstall(id)).status).toBe(204);
	expect(await storedInstallIds()).toEqual([OTHER_INSTALL_ID]);
});

it('answers 204 when nothing matched', async () => {
	expect((await deleteInstall(INSTALL_ID)).status).toBe(204);
});

it('answers 400 to a malformed ID', async () => {
	expect((await deleteInstall('null')).status).toBe(400);
});

it('answers 503 when the delete fails', async () => {
	await env.DB.exec('DROP TABLE events');
	expect((await deleteInstall(INSTALL_ID)).status).toBe(503);
});

it('allows the preflight request', async () => {
	const response = await send(`/v1/installs/${INSTALL_ID}`, {
		method: 'OPTIONS',
		headers: { Origin: 'moz-extension://1f2e3d4c', 'Access-Control-Request-Method': 'DELETE' },
	});
	expect(response.status).toBe(204);
	expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*');
	expect(response.headers.get('Access-Control-Allow-Methods')).toContain('DELETE');
});
