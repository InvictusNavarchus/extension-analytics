-- How downloads ended in the last 30 days, by version. A sudden rise in one error_kind means something broke.
-- Retrying sends download_finished again, so only the latest one of each download counts.
SELECT app_version, result, error_kind, COUNT(*) AS downloads, COUNT(DISTINCT install_id) AS installs
FROM (
  SELECT *, ROW_NUMBER() OVER (PARTITION BY download_id ORDER BY received_at DESC, id DESC) AS recency
  FROM udemy_transcript_events
  WHERE event = 'download_finished'
    AND download_id IS NOT NULL
    AND received_at >= unixepoch('now', '-30 days') * 1000
)
WHERE recency = 1
GROUP BY app_version, result, error_kind
ORDER BY app_version DESC, downloads DESC;
