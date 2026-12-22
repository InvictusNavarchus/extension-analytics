-- Where people stop: how many linked installs ever reached each step.
SELECT
  COUNT(DISTINCT install_id)                                                         AS installs,
  COUNT(DISTINCT CASE WHEN event = 'popup_opened' THEN install_id END)               AS opened_popup,
  COUNT(DISTINCT CASE WHEN page_state = 'ready' THEN install_id END)                 AS opened_on_course,
  COUNT(DISTINCT CASE WHEN event = 'download_started' THEN install_id END)           AS started_download,
  COUNT(DISTINCT CASE WHEN result IN ('ok', 'partial') THEN install_id END)          AS got_transcripts
FROM udemy_transcript_events;
