import type { z } from 'zod';
import { udemyTranscriptEvents } from './apps/udemy-transcript.ts';
import { commonEvents, type EventSchemas, generalFields } from './common.ts';

/** Maps, not objects: a client could otherwise name an inherited key such as `constructor`. */
const apps = new Map([['udemy-transcript', eventsOf(udemyTranscriptEvents)]]);

export type AnalyticsEvent = z.output<typeof generalFields>;

/** Returns the event with only the fields we store, or `null` if it breaks the contract in design.md §3. */
export function parseEvent(body: unknown): AnalyticsEvent | null {
	const general = generalFields.safeParse(body);
	if (!general.success) return null;

	const propsSchema = apps.get(general.data.app)?.get(general.data.event);
	const props = propsSchema?.safeParse(general.data.props);
	if (!props?.success) return null;

	return { ...general.data, props: props.data };
}

function eventsOf(appEvents: EventSchemas): Map<string, z.ZodObject> {
	return new Map(Object.entries({ ...commonEvents, ...appEvents }));
}
