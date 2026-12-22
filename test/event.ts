export const INSTALL_ID = '7b0c2f0e-5a53-4a4e-9f0c-0d5f0f6c1a11';
export const DOWNLOAD_ID = 'f3c1a9d2-3c0b-4b57-8a43-5b1f2d8e7c90';

/** A valid request body, with some fields replaced. */
export function eventBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		app: 'udemy-transcript',
		app_version: '0.3.0',
		install_id: INSTALL_ID,
		installed_on: '2026-12-22',
		install_type: 'normal',
		browser: 'firefox',
		browser_version: 146,
		os: 'linux',
		ui_language: 'en-US',
		share_country: true,
		event: 'consent_given',
		props: {},
		...overrides,
	};
}
