import { exports } from 'cloudflare:workers';
import { expect, it } from 'vitest';

it('returns 404 for an unknown path', async () => {
	const response = await exports.default.fetch('https://example.com/nope');
	expect(response.status).toBe(404);
});
