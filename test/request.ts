import { exports } from 'cloudflare:workers';

let lastIp = 0;

/** Sends a request to the Worker, from a new IP each time so that tests don't share a rate limit. */
export function send(path: string, init: RequestInit<CfProperties> = {}): Promise<Response> {
	const headers = new Headers(init.headers);
	if (!headers.has('CF-Connecting-IP')) headers.set('CF-Connecting-IP', `2001:db8::${(++lastIp).toString(16)}`);
	return exports.default.fetch(`https://example.com${path}`, { ...init, headers });
}

export function postEvent(body: unknown, init: RequestInit<CfProperties> = {}): Promise<Response> {
	return send('/v1/events', {
		method: 'POST',
		body: typeof body === 'string' ? body : JSON.stringify(body),
		...init,
		headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string>) },
	});
}
