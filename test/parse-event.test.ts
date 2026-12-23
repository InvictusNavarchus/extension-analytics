import { describe, expect, it } from 'vitest';
import { parseEvent } from '../src/parse-event.ts';
import { DOWNLOAD_ID, eventBody, INSTALL_ID } from './event.ts';

const finished = {
	download_id: DOWNLOAD_ID,
	language: 'de',
	result: 'partial',
	error_kind: 'http_429',
	failed_share: '1-49',
	no_transcript_share: '0',
	duration: '1-5m',
};

describe('valid events', () => {
	it.each([
		['consent_given', {}],
		['popup_opened', { page_state: 'needs_reload' }],
		['popup_opened', { page_state: 'course_id_missing' }],
		['languages_failed', { error_kind: 'captions_shape' }],
		['download_started', { download_id: DOWNLOAD_ID, language: 'en', lectures: '201+' }],
		['download_started', { download_id: DOWNLOAD_ID, language: 'en' }],
		['download_finished', finished],
		['download_finished', { download_id: DOWNLOAD_ID, language: 'en', result: 'error', duration: '<1m' }],
		[
			'download_finished',
			{ download_id: DOWNLOAD_ID, language: 'en', result: 'error', error_kind: 'zip', duration: '<1m' },
		],
		['feature_used', { feature: 'save_zip' }],
	])('accepts %s %j', (event, props) => {
		expect(parseEvent(eventBody({ event, props }))).toEqual(eventBody({ event, props }));
	});

	it('needs only the required fields', () => {
		const { installed_on, browser_version, ui_language, share_country, props, ...required } = eventBody();
		expect(parseEvent(required)).toEqual({ ...required, share_country: false, props: {} });
	});
});

describe('invalid events', () => {
	it.each([
		['app', 'unknown-app'],
		['app', 'constructor'],
		['event', 'unknown_event'],
		['event', 'constructor'],
		['app_version', '1.0 beta'],
		['app_version', '1'.repeat(21)],
		['install_id', 'not-a-uuid'],
		['install_id', '7b0c2f0e-5a53-1a4e-9f0c-0d5f0f6c1a11'],
		['installed_on', '2026-02-30'],
		['install_type', undefined],
		['browser_version', 0],
		['browser_version', 146.5],
		['ui_language', 'my secret'],
		['ui_language', 'en-aaaaaaaa-bbbbbbbb-c'],
		['share_country', 'yes'],
		['props', 'text'],
	])('rejects %s: %j', (field, value) => {
		expect(parseEvent(eventBody({ [field]: value }))).toBeNull();
	});

	it.each([null, [], 'text', 1])('rejects the body %j', (body) => {
		expect(parseEvent(body)).toBeNull();
	});

	it.each([
		['popup_opened', { page_state: 'https://www.udemy.com/course/x' }],
		['popup_opened', {}],
		['languages_failed', {}],
		['languages_failed', { error_kind: 'Failed to fetch https://www.udemy.com/x' }],
		['download_started', { download_id: DOWNLOAD_ID, language: 'English' }],
		['download_started', { download_id: 'course-1', language: 'en' }],
		['download_finished', { ...finished, error_kind: 'TypeError: x is undefined' }],
		['download_finished', { ...finished, failed_share: undefined }],
	])('rejects %s with %j', (event, props) => {
		expect(parseEvent(eventBody({ event, props }))).toBeNull();
	});
});

it.each(['install_type', 'browser', 'os'])('turns an unknown %s into other', (field) => {
	expect(parseEvent(eventBody({ [field]: 'something-new' }))).toMatchObject({ [field]: 'other' });
});

it('drops unlisted fields', () => {
	const props = { feature: 'help', title: 'My course' };
	expect(parseEvent(eventBody({ event: 'feature_used', props, url: 'https://example.com' }))).toEqual(
		eventBody({ event: 'feature_used', props: { feature: 'help' } }),
	);
});

it('lowercases the install ID', () => {
	expect(parseEvent(eventBody({ install_id: INSTALL_ID.toUpperCase() }))?.install_id).toBe(INSTALL_ID);
});
