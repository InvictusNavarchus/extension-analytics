-- Active installs per app and month: saved totals, plus the current month so far.
SELECT month, app, value AS active_installs
FROM monthly_totals
WHERE metric = 'active_installs'
UNION ALL
SELECT strftime('%Y-%m', 'now'), app, COUNT(DISTINCT install_id)
FROM events
WHERE received_at >= unixepoch('now', 'start of month') * 1000
GROUP BY app
ORDER BY month DESC, app;
