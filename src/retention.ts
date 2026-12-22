/**
 * Unlinking rewrites each row and its install index entry, and the free plan allows 100,000 written rows a day,
 * shared with new events. Whatever is left over is picked up the next day.
 */
const MAX_UNLINKED_PER_RUN = 20_000;
const UNLINK_BATCH_SIZE = 1_000;

/** Saves the totals of every finished month that has none yet, normally only the previous one. */
export async function saveMonthlyTotals(db: D1Database, now: Date): Promise<void> {
	const currentMonth = startOfMonth(now);
	for (let month = await firstUnsavedMonth(db); month && month < currentMonth; month = nextMonth(month)) {
		await saveTotalsOf(db, month);
	}
}

/** Removes the install ID and everything else that links the events of installs silent for 12 months. */
export async function unlinkInactiveInstalls(
	db: D1Database,
	now: Date,
	limit: number = MAX_UNLINKED_PER_RUN,
): Promise<void> {
	const cutoff = new Date(now);
	cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 1);

	const { results } = await db
		.prepare(
			`SELECT id FROM events
			 WHERE install_id IN (
				SELECT install_id FROM events
				WHERE install_id IS NOT NULL
				GROUP BY install_id
				HAVING MAX(received_at) < ?
			 )
			 LIMIT ?`,
		)
		.bind(cutoff.getTime(), limit)
		.all<{ id: number }>();

	const ids = results.map((row) => row.id);
	for (let start = 0; start < ids.length; start += UNLINK_BATCH_SIZE) {
		await db
			.prepare(
				`UPDATE events
				 SET install_id = NULL, installed_on = NULL, props = json_remove(props, '$.download_id')
				 WHERE id IN (SELECT value FROM json_each(?))`,
			)
			.bind(JSON.stringify(ids.slice(start, start + UNLINK_BATCH_SIZE)))
			.run();
	}
}

async function firstUnsavedMonth(db: D1Database): Promise<Date | null> {
	const lastSaved = await db.prepare('SELECT MAX(month) AS month FROM monthly_totals').first<string>('month');
	if (lastSaved) return nextMonth(new Date(`${lastSaved}-01T00:00:00Z`));

	const firstEvent = await db.prepare('SELECT MIN(received_at) AS time FROM events').first<number>('time');
	return firstEvent === null ? null : startOfMonth(new Date(firstEvent));
}

/** Never overwrites a saved total: later unlinking and deletions would lower it. */
async function saveTotalsOf(db: D1Database, month: Date): Promise<void> {
	const name = month.toISOString().slice(0, 7);
	const start = month.getTime();
	const end = nextMonth(month).getTime();

	// One transaction, so a failure can't leave a month half saved and then skipped.
	await db.batch([
		db
			.prepare(
				`INSERT INTO monthly_totals (month, app, metric, value)
				 SELECT ?, app, 'active_installs', COUNT(DISTINCT install_id)
				 FROM events
				 WHERE received_at >= ? AND received_at < ?
				 GROUP BY app
				 ON CONFLICT DO NOTHING`,
			)
			.bind(name, start, end),
		// Someone who returns after being unlinked counts as new: their earlier downloads are no longer theirs.
		db
			.prepare(
				`INSERT INTO monthly_totals (month, app, metric, value)
				 SELECT ?, 'udemy-transcript', 'first_downloads', COUNT(*)
				 FROM (
					SELECT MIN(received_at) AS first_download
					FROM events
					WHERE app = 'udemy-transcript' AND event = 'download_finished'
						AND props ->> '$.result' IN ('ok', 'partial') AND install_id IS NOT NULL
					GROUP BY install_id
				 )
				 WHERE first_download >= ? AND first_download < ?
				 ON CONFLICT DO NOTHING`,
			)
			.bind(name, start, end),
	]);
}

function startOfMonth(date: Date): Date {
	return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth()));
}

function nextMonth(date: Date): Date {
	return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1));
}
