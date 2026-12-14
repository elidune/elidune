-- Degree of responsibility of an author for a biblio, as in UNIMARC 700 (primary),
-- 701 (alternative) and 702 (secondary). NULL when unknown (e.g. records created
-- before this column, or MARC21 imports).
--
-- Rollback (sqlx 0.7 has no down migrations; the repository does not enable set_ignore_missing):
--   ALTER TABLE biblio_authors DROP COLUMN responsibility;
--   DELETE FROM _sqlx_migrations WHERE version = 12;

ALTER TABLE biblio_authors
    ADD COLUMN responsibility character varying(20)
        CHECK (responsibility IN ('primary', 'alternative', 'secondary'));
