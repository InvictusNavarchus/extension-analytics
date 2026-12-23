import { z } from 'zod';
import { type EventSchemas, uuidV4 } from '../common.ts';

const language = z.string().regex(/^[a-z]{2,3}$/);
const shareOfLectures = z.enum(['0', '1-49', '50-99', '100']);
const errorKind = z.enum([
	'network',
	'http_401_403',
	'http_404',
	'http_429',
	'http_5xx',
	'http_other',
	'course_id_missing',
	'curriculum_shape',
	'captions_shape',
	'storage',
	'zip',
	'other',
]);

/** What each event and value means is in design.md §5. */
export const udemyTranscriptEvents = {
	popup_opened: z.object({
		page_state: z.enum(['ready', 'not_course_player', 'needs_reload', 'course_id_missing']),
	}),
	languages_failed: z.object({ error_kind: errorKind }),
	download_started: z.object({
		download_id: uuidV4,
		language,
		lectures: z.enum(['1-50', '51-200', '201+']).optional(),
	}),
	download_finished: z
		.object({
			download_id: uuidV4,
			language,
			result: z.enum(['ok', 'partial', 'no_transcripts', 'error']),
			error_kind: errorKind.optional(),
			failed_share: shareOfLectures.optional(),
			no_transcript_share: shareOfLectures.optional(),
			duration: z.enum(['<1m', '1-5m', '5-15m', '15m+']),
		})
		.refine(
			(props) =>
				props.result === 'error' || (props.failed_share !== undefined && props.no_transcript_share !== undefined),
			{ error: 'failed_share and no_transcript_share are optional only when result is error' },
		),
	feature_used: z.object({
		feature: z.enum(['pause', 'resume', 'retry_failed', 'save_zip', 'delete_course', 'help']),
	}),
} satisfies EventSchemas;
