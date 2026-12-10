//! Catalog management service

use std::sync::Arc;

use crate::{
    error::{error_code, AppError, AppResult},
    marc::MarcRecord,
    models::{
        biblio::{
            Biblio, BiblioQuery, BiblioShort, Collection, CollectionQuery, CreateCollection,
            CreateSerie, Serie, SerieQuery, UpdateCollection, UpdateSerie,
        },
        import_report::{FieldWarning, ImportAction, ImportReport},
        isbn,
        item::{Item, WeedingStatus},
    },
    repository::{BibliosRepository, CatalogEntitiesRepository},
    services::audit::{self, AuditLogMeta, AuditService},
    services::search::{MeilisearchService, SearchFilters},
};

/// Reject retired `notes` and over-long copy notes before any item write.
fn check_item_notes(items: &[Item]) -> AppResult<()> {
    if items.iter().any(|item| item.legacy_notes_present) {
        return Err(AppError::Validation(
            crate::models::item::LEGACY_ITEM_NOTES_MESSAGE.to_string(),
        ));
    }
    for item in items {
        item.validate_copy_notes().map_err(AppError::Validation)?;
    }
    Ok(())
}

/// Validate and normalise `biblio.isbn` before a write.
///
/// A malformed ISBN is a 422 naming the `isbn` field. A wrong check digit is kept and
/// reported as a warning: publishers print wrong ISBNs and the cataloguer records what
/// is on the book.
fn normalize_isbn(biblio: &mut Biblio) -> AppResult<Option<FieldWarning>> {
    let Some(raw) = biblio.isbn.take() else {
        return Ok(None);
    };
    let Some(checked) = isbn::check(raw.as_str())? else {
        return Ok(None);
    };
    let warning = (!checked.check_digit_ok).then(|| FieldWarning {
        field: "isbn".to_owned(),
        code: error_code::ISBN_CHECK_DIGIT.to_owned(),
        message: "The ISBN check digit is wrong: check the ISBN on the back of the book."
            .to_owned(),
        values: vec![checked.isbn.as_str().to_owned()],
    });
    biblio.isbn = Some(checked.isbn);
    Ok(warning)
}

/// ISBN to use for duplicate detection: absent when it is missing or unreliable.
fn dedup_isbn(biblio: &Biblio) -> Option<&crate::models::biblio::Isbn> {
    biblio
        .isbn
        .as_ref()
        .filter(|i| isbn::is_reliable(i.as_str()))
}

#[derive(Clone)]
pub struct CatalogService {
    pub(crate) repository: Arc<dyn BibliosRepository>,
    entities: Arc<dyn CatalogEntitiesRepository>,
    search: Option<Arc<MeilisearchService>>,
    audit: AuditService,
}

impl CatalogService {
    pub fn new(
        repository: Arc<dyn BibliosRepository>,
        entities: Arc<dyn CatalogEntitiesRepository>,
        audit: AuditService,
    ) -> Self {
        Self {
            repository,
            entities,
            search: None,
            audit,
        }
    }

    pub fn with_search(
        repository: Arc<dyn BibliosRepository>,
        entities: Arc<dyn CatalogEntitiesRepository>,
        search: Arc<MeilisearchService>,
        audit: AuditService,
    ) -> Self {
        Self {
            repository,
            entities,
            search: Some(search),
            audit,
        }
    }

    fn audit_index_sync_failed(&self, biblio_id: i64, operation: &str, error: &str) {
        self.audit.log(
            audit::event::SEARCH_INDEX_SYNC_FAILED,
            None,
            Some("biblio"),
            Some(biblio_id),
            None,
            Some(serde_json::json!({
                "operation": operation,
                "error": error,
                "trigger": "catalog_mutation",
            })),
            AuditLogMeta::failure_background("search_index_sync_failed", error),
        );
    }

    // =========================================================================
    // Shared policy helpers
    // =========================================================================

    /// Check ISBN uniqueness among active biblios.
    /// Returns structured 409 error with `BiblioShort` if a duplicate is found.
    async fn ensure_isbn_unique(&self, isbn: &str, exclude_id: Option<i64>) -> AppResult<()> {
        if let Some(existing_id) = self
            .repository
            .biblios_find_active_by_isbn(isbn, exclude_id)
            .await?
        {
            let existing_biblio = self.repository.biblios_get_short_by_id(existing_id).await?;
            return Err(AppError::DuplicateNeedsConfirmation {
                existing_id,
                existing_item: Box::new(existing_biblio),
                message: format!(
                    "A biblio with ISBN {} already exists (id={}). \
                     Resend with confirm_replace_existing_id={} to merge it.",
                    isbn, existing_id, existing_id
                ),
            });
        }
        Ok(())
    }

    /// Check item barcode uniqueness among active copies.
    /// Returns structured 409 error with `ItemShort` if a duplicate is found.
    async fn ensure_barcode_unique(
        &self,
        barcode: &str,
        exclude_item_id: Option<i64>,
    ) -> AppResult<()> {
        if let Some(existing) = self
            .repository
            .items_find_short_by_barcode(barcode, exclude_item_id)
            .await?
        {
            return Err(AppError::DuplicateBarcodeNeedsConfirmation {
                existing_id: existing.id,
                existing_item: Box::new(existing),
                message: format!("An item with barcode {} already exists.", barcode),
            });
        }
        Ok(())
    }

    /// Process embedded items (physical copies) through barcode policy, then upsert each one.
    async fn process_embedded_items(
        &self,
        biblio_id: i64,
        mut items: Vec<Item>,
    ) -> AppResult<Vec<Item>> {
        check_item_notes(&items)?;
        for item in &mut items {
            if let Some(ref barcode) = item.barcode {
                self.ensure_barcode_unique(barcode, item.id).await?;
            }
            item.biblio_id = Some(biblio_id);
            self.repository.upsert_item(item).await?;
        }
        Ok(items)
    }

    /// Fire-and-forget: push a fresh Meilisearch document for the given biblio.
    pub(crate) async fn sync_index(&self, id: i64) {
        if let Some(ref svc) = self.search {
            match self.repository.biblios_get_meili_document(id).await {
                Ok(Some(doc)) => {
                    if let Err(e) = svc.index_document(&doc).await {
                        self.audit_index_sync_failed(id, "upsert", &e);
                    }
                }
                Ok(None) => {}
                Err(e) => {
                    tracing::warn!("sync_index: failed to build doc for id={}: {}", id, e);
                    self.audit_index_sync_failed(id, "build_document", &e.to_string());
                }
            }
        }
    }

    /// Fire-and-forget: remove a document from the Meilisearch index.
    async fn sync_delete(&self, id: i64) {
        if let Some(ref svc) = self.search {
            if let Err(e) = svc.delete_document(id).await {
                self.audit_index_sync_failed(id, "delete", &e);
            }
        }
    }

    // =========================================================================
    // Biblios
    // =========================================================================

    /// Search biblios.
    ///
    /// When `freesearch` is present and Meilisearch is available, delegates to
    /// Meilisearch for full-text search (typo tolerance, ranking) and loads the
    /// ordered `BiblioShort` rows from PostgreSQL. Falls back to the PostgreSQL path
    /// if Meilisearch is unavailable or not configured.
    #[tracing::instrument(skip(self), err)]
    pub async fn search_biblios(&self, query: &BiblioQuery) -> AppResult<(Vec<BiblioShort>, i64)> {
        if let (Some(fs), Some(ref svc)) = (query.freesearch.as_deref(), &self.search) {
            if !fs.trim().is_empty() {
                let filters = SearchFilters {
                    media_type: query.media_type.clone(),
                    lang: query.lang.clone(),
                    audience_type: query.audience_type.clone(),
                    archive: query.archive,
                    include_without_active_items: query
                        .include_without_active_items
                        .unwrap_or(false),
                    exclude_fully_withdrawn: query.exclude_fully_withdrawn.unwrap_or(false),
                };
                let page = query.page.unwrap_or(1).max(1);
                let per_page = query.per_page.unwrap_or(20).clamp(1, 200);

                match svc.search(fs, &filters, page, per_page).await {
                    Ok((ids, total)) => {
                        let biblios = self
                            .repository
                            .biblios_get_short_by_ids_ordered(&ids)
                            .await?;
                        return Ok((biblios, total));
                    }
                    Err(e) => {
                        tracing::warn!(
                            "Meilisearch search failed, falling back to PostgreSQL: {}",
                            e
                        );
                    }
                }
            }
        }

        self.repository.biblios_search(query).await
    }

    /// Get biblio by ID with full details
    #[tracing::instrument(skip(self), err)]
    pub async fn get_biblio(&self, id: i64) -> AppResult<Biblio> {
        self.repository.biblios_get_by_id(id).await
    }

    /// Active bibliographic record id for a normalized ISBN, if one exists.
    pub async fn find_active_biblio_id_by_isbn(&self, isbn: &str) -> AppResult<Option<i64>> {
        self.repository
            .biblios_find_active_by_isbn(isbn, None)
            .await
    }

    /// Get the bibliographic record for a physical copy (`item_id`).
    ///
    /// The returned [`Biblio`].`items` contains **only** that item, not all copies of the record.
    #[tracing::instrument(skip(self), err)]
    pub async fn get_biblio_for_item(&self, item_id: i64) -> AppResult<Biblio> {
        let item = self.repository.items_get_active_by_id(item_id).await?;
        let biblio_id = item
            .biblio_id
            .ok_or_else(|| AppError::Internal("Item has no biblio_id".to_string()))?;
        let mut biblio = self.repository.biblios_get_by_id(biblio_id).await?;
        biblio.items = vec![item];
        Ok(biblio)
    }

    /// Same as [`Self::get_biblio_for_item`], but resolves the physical copy by barcode.
    #[tracing::instrument(skip(self), err)]
    pub async fn get_biblio_for_item_barcode(&self, barcode: &str) -> AppResult<Biblio> {
        let item = self.repository.items_get_active_by_barcode(barcode).await?;
        let biblio_id = item
            .biblio_id
            .ok_or_else(|| AppError::Internal("Item has no biblio_id".to_string()))?;
        let mut biblio = self.repository.biblios_get_by_id(biblio_id).await?;
        biblio.items = vec![item];
        Ok(biblio)
    }

    /// Like [`Self::get_biblio_for_item`], plus `biblio.marc_record` when stored in DB (for MARC export).
    pub async fn get_biblio_for_item_with_marc(&self, item_id: i64) -> AppResult<Biblio> {
        let mut biblio = self.get_biblio_for_item(item_id).await?;
        let bid = biblio
            .id
            .ok_or_else(|| AppError::Internal("Biblio id missing".to_string()))?;
        if let Some(rec) = self
            .repository
            .biblios_get_marc_record_optional(bid)
            .await?
        {
            biblio.marc_record = Some(rec);
        }
        Ok(biblio)
    }

    /// Create a new biblio with ISBN deduplication.
    ///
    /// - No duplicate ISBN among active biblios → create OK.
    /// - Duplicate found + `allow_duplicate_isbn` → create a second biblio.
    /// - Duplicate found + `force_replace_existing` → merge into the matched biblio (no ID required).
    /// - Duplicate found + `replace_existing` matches the duplicate ID → merge bibliographic data.
    /// - Duplicate found + no flag → 409 with existing `BiblioShort`.
    ///
    /// Embedded items (physical copies) are created through the barcode policy.
    #[tracing::instrument(skip(self), err)]
    pub async fn create_biblio(
        &self,
        mut biblio: Biblio,
        allow_duplicate_isbn: bool,
        replace_existing: Option<i64>,
    ) -> AppResult<(Biblio, ImportReport)> {
        check_item_notes(&biblio.items)?;
        let isbn_warning = normalize_isbn(&mut biblio)?;
        if !allow_duplicate_isbn {
            if let Some(isbn) = dedup_isbn(&biblio) {
                if let Some(existing_id) = self
                    .repository
                    .biblios_find_active_by_isbn(isbn.as_str(), None)
                    .await?
                {
                    if replace_existing == Some(existing_id) {
                        tracing::info!(
                            "Catalog create: confirmed merge into biblio id={}",
                            existing_id
                        );
                        let pending = std::mem::take(&mut biblio.items);
                        self.repository
                            .biblios_update(existing_id, &mut biblio)
                            .await?;
                        biblio.items = self.process_embedded_items(existing_id, pending).await?;
                        if !biblio.items.is_empty() {
                            self.repository
                                .biblios_update_marc_record(&mut biblio)
                                .await?;
                        }
                        self.sync_index(existing_id).await;
                        let report = ImportReport {
                            action: ImportAction::MergedBibliographic,
                            existing_id: Some(existing_id),
                            warnings: vec![],
                            field_warnings: isbn_warning.into_iter().collect(),
                            message: Some(format!(
                                "Merged bibliographic data into biblio id={} after confirmation.",
                                existing_id
                            )),
                        };
                        return Ok((biblio, report));
                    }

                    let existing_biblio =
                        self.repository.biblios_get_short_by_id(existing_id).await?;
                    return Err(AppError::DuplicateNeedsConfirmation {
                        existing_id,
                        existing_item: Box::new(existing_biblio),
                        message: format!(
                            "A biblio with ISBN {} already exists (id={}). \
                             Resend with confirm_replace_existing_id={} to merge it.",
                            isbn, existing_id, existing_id
                        ),
                    });
                }
            }
        }

        let mut warnings = Vec::new();
        if biblio.isbn.is_none() && !allow_duplicate_isbn {
            warnings.push(
                "No ISBN — duplicate check skipped. This may create silent duplicates.".to_string(),
            );
        }
        if isbn_warning.is_some() && !allow_duplicate_isbn {
            warnings.push(
                "ISBN check digit is wrong — duplicate check skipped. This may create silent duplicates."
                    .to_string(),
            );
        }

        let pending_items = std::mem::take(&mut biblio.items);
        self.repository.biblios_create(&mut biblio).await?;
        let biblio_id = biblio.id.unwrap();
        biblio.items = self
            .process_embedded_items(biblio_id, pending_items)
            .await?;
        if !biblio.items.is_empty() {
            self.repository
                .biblios_update_marc_record(&mut biblio)
                .await?;
        }
        self.sync_index(biblio_id).await;

        let report = ImportReport {
            action: ImportAction::Created,
            existing_id: None,
            warnings,
            field_warnings: isbn_warning.into_iter().collect(),
            message: None,
        };
        Ok((biblio, report))
    }

    /// Update an existing biblio.
    #[tracing::instrument(skip(self), err)]
    pub async fn update_biblio(
        &self,
        id: i64,
        mut biblio: Biblio,
        allow_duplicate_isbn: bool,
    ) -> AppResult<Biblio> {
        check_item_notes(&biblio.items)?;
        normalize_isbn(&mut biblio)?;
        self.repository.biblios_get_by_id(id).await?;

        if !allow_duplicate_isbn {
            if let Some(isbn) = dedup_isbn(&biblio) {
                self.ensure_isbn_unique(isbn.as_str(), Some(id)).await?;
            }
        }

        let pending_items = std::mem::take(&mut biblio.items);
        self.repository.biblios_update(id, &mut biblio).await?;
        biblio.items = self.process_embedded_items(id, pending_items).await?;
        if !biblio.items.is_empty() {
            self.repository
                .biblios_update_marc_record(&mut biblio)
                .await?;
        }
        self.sync_index(id).await;

        self.repository.biblios_get_by_id(id).await
    }

    /// Replace bibliographic data and stored MARC from a Z39.50 fetch; keeps existing physical items and `created_at`.
    #[tracing::instrument(skip(self, remote_marc), err)]
    pub async fn refresh_biblio_from_z3950_marc(
        &self,
        biblio_id: i64,
        remote_marc: MarcRecord,
    ) -> AppResult<Biblio> {
        let existing = self.repository.biblios_get_by_id(biblio_id).await?;
        let mut merged: Biblio = remote_marc.into();
        merged.id = Some(biblio_id);
        merged.items = existing.items;
        merged.created_at = existing.created_at;
        if let Some(isbn) = dedup_isbn(&merged) {
            self.ensure_isbn_unique(isbn.as_str(), Some(biblio_id))
                .await?;
        }
        self.repository
            .biblios_full_bibliographic_replace(biblio_id, &mut merged)
            .await?;
        self.sync_index(biblio_id).await;
        self.repository.biblios_get_by_id(biblio_id).await
    }

    /// Delete a biblio (soft delete)
    #[tracing::instrument(skip(self), err)]
    pub async fn delete_biblio(&self, id: i64, force: bool) -> AppResult<()> {
        self.repository.biblios_delete(id, force).await?;
        self.sync_delete(id).await;
        Ok(())
    }

    // =========================================================================
    // Items (physical copies)
    // =========================================================================

    /// Get items (physical copies) for a biblio
    #[tracing::instrument(skip(self), err)]
    pub async fn get_items(&self, biblio_id: i64) -> AppResult<Vec<Item>> {
        self.repository.biblios_get_by_id(biblio_id).await?;
        self.repository.biblios_get_items(biblio_id).await
    }

    /// Create an item (physical copy) for a biblio.
    /// Barcode uniqueness is enforced through the shared policy.
    #[tracing::instrument(skip(self), err)]
    pub async fn create_item(&self, biblio_id: i64, item: Item) -> AppResult<Item> {
        check_item_notes(std::slice::from_ref(&item))?;
        item.validate_copy_notes().map_err(AppError::Validation)?;
        self.repository.biblios_get_by_id(biblio_id).await?;

        if let Some(ref barcode) = item.barcode {
            self.ensure_barcode_unique(barcode, None).await?;
        }

        let result = self
            .repository
            .biblios_create_item(biblio_id, &item)
            .await?;
        self.sync_index(biblio_id).await;
        Ok(result)
    }

    /// Update an item (physical copy). Resolves the bibliographic parent via the item row.
    ///
    /// `item_id` (path) is the source of truth; if `item.id` is set it must match.
    #[tracing::instrument(skip(self), err)]
    pub async fn update_item<'a>(
        &self,
        item_id: i64,
        item: &'a mut Item,
    ) -> AppResult<(i64, &'a mut Item)> {
        check_item_notes(std::slice::from_ref(item))?;
        // Status changes are audited actions. Reject the whole request so a
        // call number or note edit cannot ride along with a silent ignore.
        // The HTTP handler rejects any JSON value for this key before `Item`
        // is built; this still blocks a typed value on the service path.
        if item.circulation_status.is_some() {
            return Err(AppError::circulation_status_read_only());
        }
        item.validate_copy_notes().map_err(AppError::Validation)?;
        if let Some(body_id) = item.id {
            if body_id != item_id {
                return Err(AppError::Validation(
                    "Item id in body must match path id".to_string(),
                ));
            }
        }
        item.id = Some(item_id);

        let existing = self.repository.items_get_active_by_id(item_id).await?;
        let biblio_id = existing
            .biblio_id
            .ok_or_else(|| AppError::Internal("Active item is missing biblio_id".to_string()))?;

        if let Some(body_biblio) = item.biblio_id {
            if body_biblio != biblio_id {
                return Err(AppError::Validation(
                    "Item biblioId in body must match the item's bibliographic record".to_string(),
                ));
            }
        }

        self.repository.biblios_get_by_id(biblio_id).await?;

        if let Some(ref barcode) = item.barcode {
            self.ensure_barcode_unique(barcode, Some(item_id)).await?;
        }

        apply_circulation_readiness(item, &existing)?;

        self.repository.items_update(item).await?;
        // Partial updates leave omitted fields as None on the request body.
        // COALESCE keeps them in the row; return that stored row so clients
        // still see price, notes, and the other preserved columns.
        // `circulationStatus` is not a writable field: keep it off the response
        // when the request omitted it.
        let circulation_status = item.circulation_status;
        *item = self.repository.items_get_active_by_id(item_id).await?;
        item.circulation_status = circulation_status;
        self.sync_index(biblio_id).await;
        Ok((biblio_id, item))
    }

    /// Delete an item (physical copy). Returns the bibliographic id for callers (e.g. audit).
    #[tracing::instrument(skip(self), err)]
    pub async fn delete_item(&self, item_id: i64, force: bool) -> AppResult<i64> {
        let existing = self.repository.items_get_active_by_id(item_id).await?;
        let biblio_id = existing
            .biblio_id
            .ok_or_else(|| AppError::Internal("Active item is missing biblio_id".to_string()))?;

        self.repository.items_delete(item_id, force).await?;
        self.sync_index(biblio_id).await;
        Ok(biblio_id)
    }

    /// Set weeding status on a physical copy. Does not archive the item or the biblio.
    #[tracing::instrument(skip(self), err)]
    pub async fn set_item_weeding(
        &self,
        item_id: i64,
        status: WeedingStatus,
        reason: Option<String>,
    ) -> AppResult<Item> {
        let item = self
            .repository
            .items_set_weeding(item_id, status, reason)
            .await?;
        if let Some(biblio_id) = item.biblio_id {
            self.sync_index(biblio_id).await;
        }
        Ok(item)
    }

    /// Archive a bibliographic record when it has no active copies left.
    #[tracing::instrument(skip(self), err)]
    pub async fn archive_biblio_if_orphan(&self, biblio_id: i64) -> AppResult<bool> {
        let archived = self.repository.biblios_archive_if_orphan(biblio_id).await?;
        if archived {
            self.sync_delete(biblio_id).await;
        }
        Ok(archived)
    }

    /// List all biblios in a series (ordered by volume number)
    #[tracing::instrument(skip(self), err)]
    pub async fn get_biblios_by_series(&self, series_id: i64) -> AppResult<Vec<BiblioShort>> {
        self.repository.biblios_get_by_series(series_id).await
    }

    /// List all biblios in a collection (ordered by volume number)
    #[tracing::instrument(skip(self), err)]
    pub async fn get_biblios_by_collection(
        &self,
        collection_id: i64,
    ) -> AppResult<Vec<BiblioShort>> {
        self.repository
            .biblios_get_by_collection(collection_id)
            .await
    }

    // =========================================================================
    // Series CRUD
    // =========================================================================

    #[tracing::instrument(skip(self), err)]
    pub async fn list_series(&self, query: &SerieQuery) -> AppResult<(Vec<Serie>, i64)> {
        self.entities.series_list(query).await
    }

    #[tracing::instrument(skip(self), err)]
    pub async fn get_serie(&self, id: i64) -> AppResult<Serie> {
        self.entities.series_get(id).await
    }

    #[tracing::instrument(skip(self), err)]
    pub async fn create_serie(&self, data: &CreateSerie) -> AppResult<Serie> {
        if data.name.trim().is_empty() {
            return Err(AppError::Validation("Series name must not be empty".into()));
        }
        self.entities.series_create(data).await
    }

    #[tracing::instrument(skip(self), err)]
    pub async fn update_serie(&self, id: i64, data: &UpdateSerie) -> AppResult<Serie> {
        if data.name.as_deref().is_some_and(|n| n.trim().is_empty()) {
            return Err(AppError::Validation("Series name must not be empty".into()));
        }
        self.entities.series_update(id, data).await
    }

    #[tracing::instrument(skip(self), err)]
    pub async fn delete_serie(&self, id: i64) -> AppResult<()> {
        self.entities.series_delete(id).await
    }

    // =========================================================================
    // Collections CRUD
    // =========================================================================

    #[tracing::instrument(skip(self), err)]
    pub async fn list_collections(
        &self,
        query: &CollectionQuery,
    ) -> AppResult<(Vec<Collection>, i64)> {
        self.entities.collections_list(query).await
    }

    #[tracing::instrument(skip(self), err)]
    pub async fn get_collection(&self, id: i64) -> AppResult<Collection> {
        self.entities.collections_get(id).await
    }

    #[tracing::instrument(skip(self), err)]
    pub async fn create_collection(&self, data: &CreateCollection) -> AppResult<Collection> {
        if data.name.trim().is_empty() {
            return Err(AppError::Validation(
                "Collection name must not be empty".into(),
            ));
        }
        self.entities.collections_create(data).await
    }

    #[tracing::instrument(skip(self), err)]
    pub async fn update_collection(
        &self,
        id: i64,
        data: &UpdateCollection,
    ) -> AppResult<Collection> {
        if data.name.as_deref().is_some_and(|n| n.trim().is_empty()) {
            return Err(AppError::Validation(
                "Collection name must not be empty".into(),
            ));
        }
        self.entities.collections_update(id, data).await
    }

    #[tracing::instrument(skip(self), err)]
    pub async fn delete_collection(&self, id: i64) -> AppResult<()> {
        self.entities.collections_delete(id).await
    }

    // =========================================================================
    // Admin / reindex
    // =========================================================================

    /// Trigger a full reindex of all catalog biblios in Meilisearch.
    ///
    /// Streams records through the database in fixed-size batches using a keyset
    /// cursor (`WHERE id > last_seen_id`) to avoid loading the entire catalog into
    /// memory at once.
    ///
    /// Returns `(total_biblios_queued, bool_meilisearch_available)`.
    #[tracing::instrument(skip(self), err)]
    pub async fn reindex_search(&self) -> AppResult<(usize, bool)> {
        let Some(ref svc) = self.search else {
            return Ok((0, false));
        };

        if !svc.clear_index().await {
            return Err(AppError::Internal("Meilisearch clear_index failed".into()));
        }

        const BATCH_SIZE: i64 = 500;
        const LOG_EVERY: usize = 5_000;

        let mut cursor: i64 = 0;
        let mut total = 0usize;
        let mut since_last_log = 0usize;

        loop {
            let batch = self
                .repository
                .biblios_get_meili_documents_batch(cursor, BATCH_SIZE)
                .await?;

            if batch.is_empty() {
                break;
            }

            let batch_len = batch.len();
            // Safety: batch is non-empty.
            cursor = batch.last().unwrap().id;

            svc.index_batch(&batch).await;

            total += batch_len;
            since_last_log += batch_len;

            if since_last_log >= LOG_EVERY {
                tracing::info!(
                    "Meilisearch reindex progress: {} documents queued so far",
                    total
                );
                since_last_log = 0;
            }

            if (batch_len as i64) < BATCH_SIZE {
                break;
            }
        }

        tracing::info!("Meilisearch reindex complete: {} documents queued", total);
        Ok((total, true))
    }
}

fn nonempty_text(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|s| !s.is_empty())
}

/// Incomplete copies stay non-circulable until barcode and site are set.
/// Completing those fields enables circulation. Exception statuses stay non-borrowable.
fn apply_circulation_readiness(item: &mut Item, existing: &Item) -> AppResult<()> {
    if existing.circulation_state().blocks_circulation() {
        item.borrowable = false;
        return Ok(());
    }

    let barcode = nonempty_text(item.barcode.as_deref())
        .or_else(|| nonempty_text(existing.barcode.as_deref()));
    let site_id = item.site_id.or(existing.site_id);
    let site_name = nonempty_text(item.site_name.as_deref())
        .or_else(|| nonempty_text(existing.site_name.as_deref()));
    let ready = Item::ready_to_circulate(barcode, site_id, site_name);

    if ready {
        item.borrowable = true;
        return Ok(());
    }

    if item.borrowable && !existing.borrowable {
        return Err(AppError::BusinessRule(
            "Item cannot be made borrowable until barcode and site are set".into(),
        ));
    }
    if !existing.borrowable {
        item.borrowable = false;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::error_code;
    use crate::marc::MarcRecord;

    fn biblio_with_isbn(raw: Option<&str>) -> Biblio {
        let mut biblio = Biblio::from(MarcRecord::default());
        biblio.isbn = raw.map(crate::models::biblio::Isbn::new);
        biblio
    }

    #[test]
    fn the_117_character_isbn_of_the_production_bug_is_a_422_on_the_isbn_field() {
        let glued = [
            "9782070408504",
            "9780306406157",
            "9783161484100",
            "9781402894626",
            "9780131103627",
            "9780262033848",
            "9780596520687",
            "9781491950296",
            "9780201633610",
        ]
        .concat();
        assert_eq!(glued.len(), 117);
        let mut biblio = biblio_with_isbn(Some(&glued));
        let err = normalize_isbn(&mut biblio).unwrap_err();
        assert_eq!(err.field().as_deref(), Some("isbn"));
        let (status, code, _) = err.audit_http_fields();
        assert_eq!((status, code), (422, error_code::ISBN_MULTIPLE));
    }

    #[test]
    fn a_malformed_isbn_is_rejected_with_the_format_code() {
        let mut biblio = biblio_with_isbn(Some("12345"));
        let err = normalize_isbn(&mut biblio).unwrap_err();
        assert_eq!(err.audit_http_fields().1, error_code::ISBN_INVALID_FORMAT);
    }

    #[test]
    fn a_formatted_isbn_is_stored_normalised_without_warning() {
        let mut biblio = biblio_with_isbn(Some("ISBN 2-07-040850-7"));
        assert_eq!(normalize_isbn(&mut biblio).unwrap(), None);
        assert_eq!(biblio.isbn.as_ref().map(|i| i.as_str()), Some("2070408507"));
    }

    #[test]
    fn a_wrong_check_digit_is_kept_and_reported_as_a_warning() {
        let mut biblio = biblio_with_isbn(Some("978-2-07-040850-5"));
        let warning = normalize_isbn(&mut biblio).unwrap().expect("warning");
        assert_eq!(
            (warning.field.as_str(), warning.code.as_str()),
            ("isbn", "isbn_check_digit")
        );
        assert_eq!(
            biblio.isbn.as_ref().map(|i| i.as_str()),
            Some("9782070408505")
        );
    }

    #[test]
    fn an_empty_isbn_is_no_isbn() {
        let mut biblio = biblio_with_isbn(Some(" - "));
        assert_eq!(normalize_isbn(&mut biblio).unwrap(), None);
        assert!(biblio.isbn.is_none());
    }
}
