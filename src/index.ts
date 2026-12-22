import { Hono } from 'hono';

const app = new Hono();

app.notFound((c) => c.body(null, 404));

export default {
	fetch: app.fetch,
} satisfies ExportedHandler<Env>;
