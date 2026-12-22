import { expect, it } from 'vitest';
import privacyPage from '../public/privacy/udemy-transcript.html?raw';
import { udemyTranscriptEvents } from '../src/apps/udemy-transcript.ts';
import { commonEvents, generalFields } from '../src/common.ts';

const events = { ...commonEvents, ...udemyTranscriptEvents };
const fields = Object.keys(generalFields.shape).filter((field) => field !== 'event' && field !== 'props');
const props = Object.values(events).flatMap((schema) => Object.keys(schema.shape));

it.each([...new Set([...fields, ...Object.keys(events), ...props])])('the privacy page lists %s', (name) => {
	expect(privacyPage).toContain(`<code>${name}</code>`);
});
