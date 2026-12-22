import { z } from 'zod';

/** The props schema of each event, by event name. */
export type EventSchemas = Record<string, z.ZodObject>;

/** A fixed list in which any unlisted string becomes `other`, so a new browser or OS doesn't lose events. */
function listOrOther<const T extends readonly string[]>(values: T) {
	return z.string().pipe(z.enum([...values, 'other']).catch('other'));
}

/** Lowercased, so that a deletion matches whichever case the ID was sent in. */
export const uuidV4 = z.uuidv4().toLowerCase();

/** The fields every event has. Zod drops unknown fields, here and in props, which design.md §3 relies on. */
export const generalFields = z.object({
	app: z.string(),
	app_version: z.string().regex(/^[0-9A-Za-z.+-]{1,20}$/),
	install_id: uuidV4,
	installed_on: z.iso.date().optional(),
	install_type: listOrOther(['normal', 'development', 'sideload', 'admin']),
	browser: listOrOther(['chrome', 'edge', 'brave', 'opera', 'vivaldi', 'firefox']),
	browser_version: z.int().min(1).max(9999).optional(),
	os: listOrOther(['win', 'mac', 'linux', 'android', 'cros']),
	ui_language: z
		.string()
		.max(20)
		.regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/)
		.optional(),
	share_country: z.boolean().default(false),
	event: z.string(),
	props: z.record(z.string(), z.unknown()).default({}),
});

/** Events every app can send. */
export const commonEvents = {
	consent_given: z.object({}),
} satisfies EventSchemas;
