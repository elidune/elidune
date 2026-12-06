//! Business logic services

pub mod account_types_catalog;
pub mod acquisitions;
pub mod audit;
pub mod calendar;
pub mod catalog;
pub mod circulation;
pub mod country_code;
pub mod country_zones;
pub mod deposits;
pub mod email_outbox;
pub mod equipment;
pub mod event_attachment;
pub mod event_bus;
pub mod events;
pub mod fines;
pub mod genre_catalog;
pub mod holds;
pub mod i18n;
pub mod idempotency;
pub mod inventory;
pub mod item_barcode;
pub mod library_info;
pub mod loans;
pub mod maintenance_service;
pub mod marc;
pub mod operational_metrics;
pub mod patron_card;
pub mod public_types;
pub mod redis;
pub mod reminders;
pub mod scheduler;
pub mod schedules;
pub mod search;
pub mod serials;
pub mod sites;
pub mod stats;
pub mod task_manager;
pub mod transits;
pub mod users;
pub mod visitor_counts;
pub mod withdrawals;
pub mod z3950;

// Re-export for existing `services::email` / `services::email_templates` paths
pub use crate::email;
pub use crate::email_templates;

use std::sync::Arc;

use crate::{
    config::{MeilisearchConfig, RedisConfig, UsersConfig},
    dynamic_config::DynamicConfig,
    error::AppResult,
    repository::{
        AccountTypesCatalogRepository, AcquisitionsRepository, BibliosRepository,
        CatalogEntitiesRepository, EquipmentRepository, EventsServiceRepository, FinesRepository,
        HoldsRepository, InventoryRepository, LoansRepository, LoansServiceRepository,
        PublicTypesRepository, Repository, SchedulesRepository, SerialsRepository, SitesRepository,
        VisitorCountsRepository,
    },
};

/// Container for all services
#[derive(Clone)]
pub struct Services {
    pub audit: audit::AuditService,
    /// Library account roles (`account_types`) and rights.
    pub account_types_catalog: account_types_catalog::AccountTypesCatalogService,
    pub acquisitions: acquisitions::AcquisitionsService,
    pub catalog: catalog::CatalogService,
    pub circulation: circulation::CirculationService,
    pub deposits: deposits::DepositsService,
    pub email: email::EmailService,
    pub equipment: equipment::EquipmentService,
    pub events: events::EventsService,
    pub fines: fines::FinesService,
    pub genre_catalog: genre_catalog::GenreCatalogService,
    pub inventory: inventory::InventoryService,
    pub library_info: library_info::LibraryInfoService,
    pub loans: loans::LoansService,
    pub maintenance: maintenance_service::MaintenanceService,
    pub marc: marc::MarcService,
    pub public_types: public_types::PublicTypesService,
    pub redis: redis::RedisService,
    pub reminders: reminders::RemindersService,
    pub holds: holds::HoldsService,
    pub schedules: schedules::SchedulesService,
    pub search: Option<Arc<search::MeilisearchService>>,
    pub serials: serials::SerialsService,
    pub sites: sites::SitesService,
    pub stats: stats::StatsService,
    pub transits: transits::TransitsService,
    /// Background task registry (MARC imports, maintenance, …).
    pub tasks: task_manager::TaskManager,
    pub users: users::UsersService,
    pub visitor_counts: visitor_counts::VisitorCountsService,
    pub z3950: z3950::Z3950Service,
    /// Shared DB repository (pool + dynamic config for hold expiry windows).
    pub repository: Arc<Repository>,
}

impl Services {
    /// [`Repository`] with only the DB pool (no dynamic config).
    /// Use for the `settings` table and other calls that do not need dynamic hold settings.
    pub fn minimal_repository(&self) -> Repository {
        Repository::new(self.repository.pool().clone(), None)
    }

    /// Create all services with the given repository and dynamic config
    #[allow(clippy::too_many_arguments)]
    pub async fn new(
        repository: Repository,
        auth_config: UsersConfig,
        dynamic_config: Arc<DynamicConfig>,
        redis_config: RedisConfig,
        redis_service: redis::RedisService,
        meilisearch_config: Option<MeilisearchConfig>,
        email_service: Arc<crate::email::EmailService>,
        event_bus: event_bus::EventBus,
        public_base_url: String,
    ) -> AppResult<Self> {
        // Wrap the concrete repository in an Arc so it can be coerced to trait objects.
        let repo = Arc::new(repository.clone());

        // Build optional Meilisearch service
        let search_service: Option<Arc<search::MeilisearchService>> =
            if let Some(ref cfg) = meilisearch_config {
                let svc = search::MeilisearchService::new(cfg);
                svc.ensure_index().await;
                Some(Arc::new(svc))
            } else {
                tracing::info!(
                    "Meilisearch not configured — catalog freesearch will use PostgreSQL fallback"
                );
                None
            };

        let biblios_repo: Arc<dyn BibliosRepository> = repo.clone();
        let entities_repo: Arc<dyn CatalogEntitiesRepository> = repo.clone();
        let audit_service = audit::AuditService::new(repository.clone());
        let catalog = if let Some(ref svc) = search_service {
            catalog::CatalogService::with_search(
                biblios_repo.clone(),
                entities_repo,
                Arc::clone(svc),
                audit_service.clone(),
            )
        } else {
            catalog::CatalogService::new(biblios_repo, entities_repo, audit_service.clone())
        };

        let genre_catalog = genre_catalog::GenreCatalogService::new(repo.clone());
        // Best-effort load so MARC import/export can resolve genres without per-request DB hits.
        if let Err(e) = genre_catalog.reload().await {
            tracing::warn!("genre catalog not loaded at startup (run migrations?): {e}");
        }

        let deposits = deposits::DepositsService::new(
            repository.clone(),
            catalog.clone(),
            audit_service.clone(),
        );
        let marc_service =
            marc::MarcService::new(catalog.clone(), redis_service.clone(), deposits.clone());

        let z3950_service = z3950::Z3950Service::new(
            repository.clone(),
            catalog.clone(),
            redis_service.clone(),
            redis_config.z3950_cache_ttl_seconds,
        );

        let loans_repo: Arc<dyn LoansServiceRepository> = repo.clone();
        let loans_repo_only: Arc<dyn LoansRepository> = repo.clone();
        let email = email_service.as_ref().clone();
        let reminders_service = reminders::RemindersService::new(
            loans_repo_only,
            email.clone(),
            audit_service.clone(),
            dynamic_config.clone(),
        );
        let fines_service = fines::FinesService::with_money_audit(
            repo.clone() as Arc<dyn FinesRepository>,
            repo.clone() as Arc<dyn calendar::OpeningDays>,
            repo.clone(),
            audit_service.clone(),
        );

        Ok(Self {
            repository: repo.clone(),
            audit: audit_service.clone(),
            account_types_catalog: account_types_catalog::AccountTypesCatalogService::new(
                repo.clone() as Arc<dyn AccountTypesCatalogRepository>,
            ),
            acquisitions: acquisitions::AcquisitionsService::new(
                repo.clone() as Arc<dyn AcquisitionsRepository>,
                catalog.clone(),
            ),
            catalog: catalog.clone(),
            deposits: deposits.clone(),
            circulation: circulation::CirculationService::new(
                repo.clone(),
                audit_service.clone(),
                event_bus.clone(),
                email.clone(),
            ),
            email: email.clone(),
            equipment: equipment::EquipmentService::new(
                repo.clone() as Arc<dyn EquipmentRepository>
            ),
            events: events::EventsService::new(
                repo.clone() as Arc<dyn EventsServiceRepository>,
                email.clone(),
                audit_service.clone(),
                auth_config.jwt_secret.clone(),
                public_base_url,
            ),
            fines: fines_service.clone(),
            genre_catalog: genre_catalog.clone(),
            inventory: inventory::InventoryService::new(
                repo.clone() as Arc<dyn InventoryRepository>,
                repo.clone() as Arc<dyn SitesRepository>,
                catalog.clone(),
                email.clone(),
                audit_service.clone(),
            ),
            library_info: library_info::LibraryInfoService::new(repository.clone()),
            loans: loans::LoansService::new(
                loans_repo,
                fines_service,
                audit_service.clone(),
                email.clone(),
                event_bus.clone(),
            ),
            maintenance: maintenance_service::MaintenanceService::new(
                catalog.clone(),
                z3950_service.clone(),
                audit_service.clone(),
            ),
            marc: marc_service,
            public_types: public_types::PublicTypesService::new(
                repo.clone() as Arc<dyn PublicTypesRepository>
            ),
            redis: redis_service.clone(),
            reminders: reminders_service,
            holds: holds::HoldsService::with_audit(
                repo.clone() as Arc<dyn HoldsRepository>,
                audit_service.clone(),
            ),
            schedules: schedules::SchedulesService::new(
                repo.clone() as Arc<dyn SchedulesRepository>
            ),
            search: search_service,
            serials: serials::SerialsService::new(
                repo.clone() as Arc<dyn SerialsRepository>,
                catalog.clone(),
            ),
            sites: sites::SitesService::new(repo.clone() as Arc<dyn SitesRepository>),
            stats: stats::StatsService::new(repository.clone(), redis_service.clone()),
            transits: transits::TransitsService::new(
                repo.clone(),
                audit_service.clone(),
                event_bus,
                email,
            ),
            tasks: task_manager::TaskManager::new(redis_service.clone()),
            users: users::UsersService::new(repository.clone(), auth_config, redis_service.clone()),
            visitor_counts: visitor_counts::VisitorCountsService::new(
                repo.clone() as Arc<dyn VisitorCountsRepository>
            ),
            z3950: z3950_service,
        })
    }
}
