-- Event attachment: keep the original PDF next to its preview image, and store the image's alt text.
-- The preview (events.attachment_data, a PNG made by the browser from page 1) is unchanged.
-- The PDF is stored as is and never parsed server-side; it is only served as a download.
--
-- Rollback (sqlx 0.7 has no down migrations; the repository does not enable set_ignore_missing):
--   ALTER TABLE events DROP CONSTRAINT events_attachment_pdf_consistent;
--   ALTER TABLE events
--       DROP COLUMN attachment_pdf_filename,
--       DROP COLUMN attachment_pdf_data,
--       DROP COLUMN attachment_alt_text;
--   DELETE FROM _sqlx_migrations WHERE version = 11;

ALTER TABLE events
    ADD COLUMN attachment_alt_text character varying(500),
    ADD COLUMN attachment_pdf_data bytea,
    ADD COLUMN attachment_pdf_filename character varying(512),
    ADD CONSTRAINT events_attachment_pdf_consistent
        CHECK ((attachment_pdf_data IS NULL) = (attachment_pdf_filename IS NULL));

COMMENT ON COLUMN events.attachment_alt_text IS
    'Alternative text of the attachment image. Required by the API when an original PDF is attached.';
COMMENT ON COLUMN events.attachment_pdf_data IS
    'Original PDF the attachment image was rendered from (first page). Stored as is, never parsed, served as a download only.';
COMMENT ON COLUMN events.attachment_pdf_filename IS
    'Sanitized file name of the original PDF, used in Content-Disposition.';

-- PDFs are already compressed: skip pglz, store out of line uncompressed.
ALTER TABLE events ALTER COLUMN attachment_pdf_data SET STORAGE EXTERNAL;
