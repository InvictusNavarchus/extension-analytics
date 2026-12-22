-- The udemy-transcript events with their props as columns. A prop the event doesn't have is NULL.
CREATE VIEW udemy_transcript_events AS
SELECT
  id, received_at, event, install_id, app_version, installed_on, install_type,
  browser, browser_version, os, ui_language, country,
  props ->> '$.page_state'          AS page_state,
  props ->> '$.download_id'         AS download_id,
  props ->> '$.language'            AS language,
  props ->> '$.lectures'            AS lectures,
  props ->> '$.result'              AS result,
  props ->> '$.error_kind'          AS error_kind,
  props ->> '$.failed_share'        AS failed_share,
  props ->> '$.no_transcript_share' AS no_transcript_share,
  props ->> '$.duration'            AS duration,
  props ->> '$.feature'             AS feature
FROM events
WHERE app = 'udemy-transcript';
