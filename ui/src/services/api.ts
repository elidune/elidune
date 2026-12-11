import axios, { AxiosError, AxiosInstance } from 'axios';
import { IDEMPOTENCY_HEADER, newIdempotencyKey } from '@/utils/idempotency';
import { holdWritePayload } from '@/utils/holdNotes';
import { biblioWritePayload, itemWritePayload } from '@/utils/itemNotes';
import { buildMarcBatchImportParams } from '@/utils/deposits';
import { myLoansRequestParams } from '@/utils/loanClosure';
import type { ListDirection } from '@/utils/listSort';
import type {
  LoginRequest,
  AuthMeUser,
  LoginResponse,
  User,
  UserShortStaff,
  UserSort,
  PatronCardLookup,
  Biblio,
  BiblioShort,
  BiblioShortStaff,
  BiblioPublicView,
  BiblioShortPublic,
  CatalogNotice,
  LoanListItem,
  HoldListItem,
  ImportResult,
  Z3950SearchResult,
  MyLoan,
  MyHold,
  Stats,
  LoanSettings,
  LoanSettingsRenewAt,
  UpdateLoanSettingsRequest,
  Z3950Server,
  PaginatedResponse,
  ApiError,
  UpdateProfileRequest,
  ChangePasswordRequest,
  RequestPasswordResetRequest,
  ResetPasswordFromTokenRequest,
  Setup2FARequest,
  Setup2FAResponse,
  Verify2FARequest,
  Verify2FAResponse,
  VerifyRecoveryRequest,
  AdvancedStatsParams,
  LoanStatsResponse,
  MediaType,
  UserAggregateStats,
  CatalogStats,
  StatsSchema,
  StatsBuilderBody,
  StatsTableResponse,
  SavedStatsQuery,
  SavedStatsQueryWrite,
  Site,
  Item,
  CreateBiblioItemInput,
  CreateItem,
  UpdateItem,
  SetItemWeeding,
  ItemWithdrawal,
  WithdrawalWrite,
  BatchWithdrawalRequest,
  BatchWithdrawalResponse,
  WithdrawalList,
  WithdrawalListParams,
  WeedingCandidateList,
  WeedingCandidateListParams,
  EnqueueResult,
  MarcImportPreview,
  RecordValidationIssue,
  MarcBatchInfo,
  MarcBatchImportReport,
  Lender,
  LenderWrite,
  DepositLoss,
  DepositBatch,
  DepositBatchDetail,
  DepositBatchItem,
  DepositBatchStatus,
  DepositGlobalScanOut,
  DepositCopyState,
  CreateDepositBatch,
  UpdateDepositBatch,
  LoanMutationResult,
  TaskStartResponse,
  BackgroundTask,
  GenreCatalogEntry,
  PublicType,
  PublicTypeLoanSettings,
  PublicTypeLoanSettingInput,
  ReplacePublicTypeLoanSettingsRequest,
  CreatePublicType,
  UpdatePublicType,
  AdminConfigSectionKey,
  ConfigSectionInfo,
  AdminConfigResponse,
  Hold,
  ReindexSearchResponse,
  MaintenanceRequestAction,
  AuditLogPage,
  OverdueLoansPage,
  ReminderReport,
  Event,
  AnnouncementRecipientCount,
  EventsListResponse,
  CreateEvent,
  UpdateEvent,
  SchedulePeriod,
  ScheduleSlot,
  ScheduleClosure,
  CreateSchedulePeriod,
  UpdateSchedulePeriod,
  CreateScheduleSlot,
  CreateScheduleClosure,
  LibraryInfo,
  UpdateLibraryInfoRequest,
  HealthResponse,
  FirstSetupRequest,
  FirstSetupResponse,
  CreateHold,
  HoldsPolicy,
  HoldQuota,
  HoldPickListRow,
  ItemCheckIn,
  ShelfSetAsideRequest,
  LostFoundResolution,
  ResolveLostFoundRequest,
  ItemTransit,
  CreateTransit,
  TransitActionRequest,
  TransitWithHold,
  ListTransitsParams,
  FinesResponse,
  FineRule,
  CirculationFinePolicy,
  AccrueLoanResult,
  AccrueBatchReport,
  InventorySession,
  CreateInventorySession,
  CreateInventorySessionResponse,
  InventoryScan,
  InventoryReport,
  InventoryMissingRow,
  InventoryConsolidationPreview,
  ConsolidateInventorySession,
  InventoryConsolidationResult,
  HistoryPreference,
  ReadingHistoryEntry,
  BatchReturnResponse,
  BatchCreateResponse,
  MarkLostRequest,
  MarkMissingRequest,
  MarkItemFoundRequest,
  MarkDamagedRequest,
  MarkClaimedReturnedRequest,
  ResolveClaimsReturnedRequest,
  CirculationExceptionResponse,
  ClaimsReturnedQueueItem,
  OPACAvailability,
  Serie,
  CreateSerie,
  UpdateSerie,
  Collection,
  CreateCollection,
  UpdateCollection,
  AccountTypeDefinition,
  CreateAccountTypeRequest,
  UpdateAccountTypeRequest,
  EmailTemplateListItem,
  EmailTemplateDetail,
  UpdateEmailTemplateRequest,
  AcquisitionVendor,
  CreateVendor,
  UpdateVendor,
  VendorListResponse,
  AcquisitionFund,
  CreateFund,
  UpdateFund,
  FundListResponse,
  PurchaseOrderDetail,
  PurchaseOrderLine,
  PurchaseOrderListResponse,
  PurchaseOrderStatus,
  CreatePurchaseOrder,
  UpdatePurchaseOrder,
  CreateOrderLine,
  UpdateOrderLine,
  ReceivePurchaseOrder,
  ReceivePurchaseOrderResult,
  PurchaseSuggestion,
  PurchaseSuggestionListResponse,
  PurchaseSuggestionStatus,
  CreatePurchaseSuggestion,
  ReviewPurchaseSuggestion,
  PredictedSerialIssue,
  SerialFrequency,
  SerialIssue,
  SerialIssueStaffStatus,
  SerialNumberingPattern,
  SerialSubscription,
  SerialSubscriptionListResponse,
  SerialSubscriptionStatus,
  SerialSubscriptionWrite,
  CreateSerialGift,
  SerialGift,
  SerialGiftListResponse,
} from '@/types';
import { normalizePaginatedResponse } from '@/utils/serverJson';
import {
  normalizeFinePolicy,
  type GlobalUnpaidThresholdBody,
  type UpsertFineRuleBody,
} from '@/utils/finePolicy';
import { normalizeHoldQuota, normalizeHoldsPolicy } from '@/utils/holdsPolicy';
import { normalizePickList } from '@/utils/pickList';

function normalizeZ3950ServersPayload(data: unknown): Z3950Server[] {
  if (Array.isArray(data)) return data;
  if (data && typeof data === 'object') {
    const o = data as Record<string, unknown>;
    if (Array.isArray(o.servers)) return o.servers as Z3950Server[];
    if (Array.isArray(o.z3950Servers)) return o.z3950Servers as Z3950Server[];
  }
  return [];
}

function normalizeLoanMediaType(raw: unknown): MediaType | null {
  if (raw === null || raw === undefined || raw === '') return null;
  return raw as MediaType;
}

function sortLoanSettingsDefaultFirst(list: LoanSettings[]): LoanSettings[] {
  return [...list].sort((a, b) => {
    if (a.mediaType == null && b.mediaType != null) return -1;
    if (a.mediaType != null && b.mediaType == null) return 1;
    if (a.mediaType == null || b.mediaType == null) return 0;
    return String(a.mediaType).localeCompare(String(b.mediaType));
  });
}

function clampRenewWindowDays(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return 7;
  return Math.min(366, Math.max(0, Math.trunc(n)));
}

function sanitizeLoanSettingForPut(row: LoanSettings): LoanSettings {
  const renewWindowDays = clampRenewWindowDays(row.renewWindowDays);
  if (row.mediaType == null) {
    return {
      mediaType: null,
      maxLoans: row.maxLoans,
      maxRenewals: row.maxRenewals,
      durationDays: row.durationDays,
      renewAt: row.renewAt,
      renewWindowDays,
    };
  }
  return {
    mediaType: row.mediaType,
    maxLoans: row.maxLoans,
    maxRenewals: row.maxRenewals,
    durationDays: row.durationDays,
    renewAt: row.renewAt,
    renewWindowDays,
  };
}

function normalizeLoanRenewAt(raw: unknown): LoanSettingsRenewAt {
  return raw === 'at_due_date' ? 'at_due_date' : 'now';
}

function normalizePublicTypeRenewAt(raw: unknown): LoanSettingsRenewAt | null {
  if (raw == null || raw === '') return null;
  if (raw === 'at_due_date') return 'at_due_date';
  if (raw === 'now') return 'now';
  return null;
}

function normalizePublicTypeLoanSetting(raw: unknown): PublicTypeLoanSettings {
  const o = raw as Record<string, unknown>;
  const mediaType = normalizeLoanMediaType(o.mediaType ?? o.media_type);
  return {
    id: String(o.id ?? ''),
    publicTypeId: String(o.publicTypeId ?? o.public_type_id ?? ''),
    mediaType,
    duration: Number(o.duration ?? 0),
    nbMax: Number(o.nbMax ?? o.nb_max ?? 0),
    nbRenews: Number(o.nbRenews ?? o.nb_renews ?? 0),
    renewAt: normalizePublicTypeRenewAt(o.renewAt ?? o.renew_at),
  };
}

function sanitizePublicTypeLoanSettingInput(row: PublicTypeLoanSettingInput): PublicTypeLoanSettingInput {
  let mediaType: MediaType | null;
  const mt = row.mediaType;
  if (mt == null || mt === undefined) {
    mediaType = null;
  } else if (typeof mt === 'string' && mt.trim() === '') {
    mediaType = null;
  } else {
    mediaType = mt as MediaType;
  }
  return {
    mediaType,
    duration: Number(row.duration),
    nbMax: Number(row.nbMax),
    nbRenews: Number(row.nbRenews),
    renewAt: row.renewAt ?? null,
  };
}

function normalizePublicTypeLoanSettingsPutResponse(data: unknown): PublicTypeLoanSettings[] {
  if (Array.isArray(data)) {
    return sortPublicTypeLoanSettingsDefaultFirst(data.map(normalizePublicTypeLoanSetting));
  }
  if (data && typeof data === 'object') {
    const o = data as Record<string, unknown>;
    const arr = o.settings ?? o.loanSettings ?? o.loan_settings;
    if (Array.isArray(arr)) {
      return sortPublicTypeLoanSettingsDefaultFirst(arr.map(normalizePublicTypeLoanSetting));
    }
  }
  return [];
}

function sortPublicTypeLoanSettingsDefaultFirst(list: PublicTypeLoanSettings[]): PublicTypeLoanSettings[] {
  return [...list].sort((a, b) => {
    if (a.mediaType == null && b.mediaType != null) return -1;
    if (a.mediaType != null && b.mediaType == null) return 1;
    if (a.mediaType == null || b.mediaType == null) return 0;
    return String(a.mediaType).localeCompare(String(b.mediaType));
  });
}

function normalizeLoanSettingRow(raw: unknown): LoanSettings {
  const o = raw as Record<string, unknown>;
  const mediaType = normalizeLoanMediaType(o.mediaType ?? o.media_type);
  return {
    mediaType,
    maxLoans: Number(o.maxLoans ?? o.max_loans ?? 0),
    maxRenewals: Number(o.maxRenewals ?? o.max_renewals ?? 0),
    durationDays: Number(o.durationDays ?? o.duration_days ?? 0),
    renewAt: normalizeLoanRenewAt(o.renewAt ?? o.renew_at),
    renewWindowDays: clampRenewWindowDays(o.renewWindowDays ?? o.renew_window_days ?? 7),
  };
}

function normalizeLoanSettingsList(list: unknown[]): LoanSettings[] {
  return sortLoanSettingsDefaultFirst(list.map((item) => normalizeLoanSettingRow(item)));
}

function normalizeLoanSettingsResponse(data: unknown): { loanSettings: LoanSettings[] } {
  if (Array.isArray(data)) {
    return { loanSettings: normalizeLoanSettingsList(data) };
  }
  if (data && typeof data === 'object') {
    const o = data as Record<string, unknown>;
    if (Array.isArray(o.loanSettings)) {
      return { loanSettings: normalizeLoanSettingsList(o.loanSettings) };
    }
    if (Array.isArray(o.loan_settings)) {
      return { loanSettings: normalizeLoanSettingsList(o.loan_settings) };
    }
  }
  return { loanSettings: [] };
}

function normalizeRecordValidationIssue(raw: Record<string, unknown>): RecordValidationIssue {
  const sf = raw.subfield;
  return {
    tag: String(raw.tag ?? ''),
    subfield:
      sf == null || sf === ''
        ? null
        : typeof sf === 'string'
          ? sf.charAt(0)
          : String(sf).charAt(0),
    targetPath: String(raw.targetPath ?? raw.target_path ?? ''),
    value: String(raw.value ?? ''),
    pattern: String(raw.pattern ?? ''),
  };
}

function normalizeMarcImportPreview(raw: unknown): MarcImportPreview {
  const o = raw as Record<string, unknown>;
  const issuesRaw = o.validationIssues ?? o.validation_issues;
  const validationIssues: RecordValidationIssue[] = Array.isArray(issuesRaw)
    ? issuesRaw.map((item) => normalizeRecordValidationIssue(item as Record<string, unknown>))
    : [];
  const rest = { ...o };
  delete rest.validationIssues;
  delete rest.validation_issues;
  return { ...rest, validationIssues } as MarcImportPreview;
}

/** Maps `previews` (current API) or legacy `biblios` to `MarcImportPreview[]`. */
function normalizeEnqueueResult(
  data: EnqueueResult & { biblios?: unknown[] },
): EnqueueResult {
  const rawList = data.previews ?? data.biblios;
  const previews: MarcImportPreview[] = Array.isArray(rawList)
    ? rawList.map((p) => normalizeMarcImportPreview(p))
    : [];
  return { batchId: data.batchId, previews };
}

function readRecipientCount(data: AnnouncementRecipientCount | null | undefined): number {
  const count = data?.count;
  if (typeof count === 'number' && Number.isFinite(count)) return count;
  throw new Error('announcement recipient count missing');
}

const API_BASE_URL = '/api/v1';

/** Dump / restore can take a long time (large DB, pg_dump / psql). */
const MAINTENANCE_DATABASE_TIMEOUT_MS = 30 * 60 * 1000;

class ApiService {
  private client: AxiosInstance;
  private token: string | null = null;

  private shouldLogoutOnUnauthorized(error: AxiosError<ApiError>): boolean {
    if (error.response?.status !== 401) {
      return false;
    }

    const method = error.config?.method?.toLowerCase();
    const url = error.config?.url || '';

    // Wrong credentials return 401 — must not redirect or the login form reloads.
    if (method === 'post' && url.includes('/auth/login')) {
      return false;
    }

    // Wrong 2FA / recovery code while verifying — same as login, stay on the page.
    if (
      method === 'post' &&
      (url.includes('/auth/verify-2fa') || url.includes('/auth/verify-recovery'))
    ) {
      return false;
    }

    // Wrong current password during profile password update can return 401
    // while the current auth token is still valid.
    if (method === 'put' && url.endsWith('/auth/profile')) {
      return false;
    }

    // Validation errors on forced first-login password change can return 401
    // without invalidating the session token.
    if (method === 'post' && url.endsWith('/auth/change-password')) {
      return false;
    }

    // Public password reset: invalid/expired token returns 401 — must not clear session or redirect.
    if (method === 'post' && url.includes('/auth/request-password-reset')) {
      return false;
    }
    if (method === 'post' && url.includes('/auth/reset-password')) {
      return false;
    }

    // Public events unsubscribe: an invalid token is 401 and must stay on the page.
    if (method === 'post' && url.includes('/events/unsubscribe')) {
      return false;
    }

    return true;
  }

  constructor() {
    this.client = axios.create({
      baseURL: API_BASE_URL,
      headers: {
        'Content-Type': 'application/json',
      },
    });

    this.token = localStorage.getItem('auth_token');

    this.client.interceptors.request.use((config) => {
      if (this.token) {
        config.headers.Authorization = `Bearer ${this.token}`;
      }
      return config;
    });

    this.client.interceptors.response.use(
      (response) => response,
      (error: AxiosError<ApiError>) => {
        if (this.shouldLogoutOnUnauthorized(error)) {
          this.logout();
          window.location.href = '/';
        }
        return Promise.reject(error);
      }
    );
  }

  setToken(token: string) {
    this.token = token;
    localStorage.setItem('auth_token', token);
  }

  /** Current Bearer token (same as sent on API requests), for client-side claim reads only. */
  getToken(): string | null {
    return this.token;
  }

  setDeviceId(deviceId: string) {
    localStorage.setItem('device_id', deviceId);
  }

  getDeviceId(): string | null {
    return localStorage.getItem('device_id');
  }

  clearDeviceId() {
    localStorage.removeItem('device_id');
  }

  logout() {
    this.token = null;
    localStorage.removeItem('auth_token');
  }

  isAuthenticated(): boolean {
    return !!this.token;
  }

  // ─── Auth ───────────────────────────────────────────────────────

  async login(credentials: LoginRequest): Promise<LoginResponse> {
    const deviceId = this.getDeviceId();
    const loginData = deviceId ? { ...credentials, deviceId } : credentials;
    const response = await this.client.post<LoginResponse>('/auth/login', loginData);
    const responseData = response.data;

    if (responseData.deviceId) {
      this.setDeviceId(responseData.deviceId);
    }

    if (!responseData.requires2fa && responseData.token) {
      this.setToken(responseData.token);
    }
    return responseData;
  }

  async getProfile(): Promise<AuthMeUser> {
    const response = await this.client.get<AuthMeUser>('/auth/me');
    return response.data;
  }

  async updateProfile(data: UpdateProfileRequest): Promise<User> {
    const response = await this.client.put<User>('/auth/profile', data);
    return response.data;
  }

  async changePassword(data: ChangePasswordRequest): Promise<void> {
    await this.client.post('/auth/change-password', data);
  }

  async requestPasswordReset(data: RequestPasswordResetRequest): Promise<{ message: string }> {
    const response = await this.client.post<{ message: string }>('/auth/request-password-reset', data);
    return response.data;
  }

  async resetPasswordFromToken(data: ResetPasswordFromTokenRequest): Promise<{ message: string }> {
    const response = await this.client.post<{ message: string }>('/auth/reset-password', data);
    return response.data;
  }

  // 2FA
  async setup2FA(data: Setup2FARequest): Promise<Setup2FAResponse> {
    const response = await this.client.post<Setup2FAResponse>('/auth/setup-2fa', data);
    return response.data;
  }

  async verify2FA(data: Verify2FARequest): Promise<Verify2FAResponse> {
    const response = await this.client.post<Verify2FAResponse>('/auth/verify-2fa', data);
    this.setToken(response.data.token);
    return response.data;
  }

  async verifyRecovery(data: VerifyRecoveryRequest): Promise<Verify2FAResponse> {
    const response = await this.client.post<Verify2FAResponse>('/auth/verify-recovery', data);
    this.setToken(response.data.token);
    return response.data;
  }

  async disable2FA(): Promise<void> {
    await this.client.post('/auth/disable-2fa');
  }

  /**
   * Clear the temporary per-identifier sign-in block.
   * `DELETE /auth/rate-limit/{login}` → 204. The server trims and lowercases
   * the path segment the same way login attempts are keyed.
   */
  async clearAuthRateLimit(login: string): Promise<void> {
    const identifier = login.trim();
    await this.client.delete(`/auth/rate-limit/${encodeURIComponent(identifier)}`);
  }

  // ─── Biblios (notices bibliographiques) ─────────────────────────

  async getBiblios(params?: {
    title?: string;
    author?: string;
    isbn?: string;
    issn?: string;
    mediaType?: MediaType;
    audienceType?: string;
    freesearch?: string;
    page?: number;
    perPage?: number;
    archive?: boolean;
    serieId?: string;
    collectionId?: string;
    includeWithoutActiveItems?: boolean;
  }): Promise<PaginatedResponse<BiblioShortStaff>> {
    const response = await this.client.get('/biblios', { params });
    return normalizePaginatedResponse<BiblioShortStaff>(response.data);
  }

  async getBiblio(id: string, params?: { fullRecord?: boolean }): Promise<CatalogNotice> {
    const response = await this.client.get<CatalogNotice>(`/biblios/${id}`, { params });
    return response.data;
  }

  async createBiblio(
    payload: Omit<Partial<Biblio>, 'items'> & { items?: CreateBiblioItemInput[] },
    options?: { allowDuplicateIsbn?: boolean; confirmReplaceExistingId?: string | null }
  ): Promise<ImportResult<Biblio>> {
    const params: Record<string, unknown> = {
      allowDuplicateIsbn: options?.allowDuplicateIsbn === true,
    };
    if (options?.confirmReplaceExistingId != null) {
      params.confirmReplaceExistingId = options.confirmReplaceExistingId;
    }
    const response = await this.client.post<ImportResult<Biblio>>('/biblios', biblioWritePayload(payload), { params });
    return response.data;
  }

  async updateBiblio(id: string, biblio: Partial<Biblio>): Promise<Biblio> {
    const response = await this.client.put<Biblio>(`/biblios/${id}`, biblioWritePayload(biblio));
    return response.data;
  }

  async deleteBiblio(id: string, force = false): Promise<void> {
    await this.client.delete(`/biblios/${id}`, { params: { force } });
  }

  // ─── Series ──────────────────────────────────────────────────────

  async getSeries(params?: {
    name?: string;
    page?: number;
    perPage?: number;
  }): Promise<PaginatedResponse<Serie>> {
    const response = await this.client.get('/series', { params });
    return normalizePaginatedResponse<Serie>(response.data);
  }

  async getSerie(id: string): Promise<Serie> {
    const response = await this.client.get<Serie>(`/series/${id}`);
    return response.data;
  }

  async getSerieBiblios(id: string): Promise<BiblioShortStaff[]> {
    const response = await this.client.get<BiblioShortStaff[]>(`/series/${id}/biblios`);
    return response.data;
  }

  async createSerie(data: CreateSerie): Promise<Serie> {
    const response = await this.client.post<Serie>('/series', data);
    return response.data;
  }

  async updateSerie(id: string, data: UpdateSerie): Promise<Serie> {
    const response = await this.client.put<Serie>(`/series/${id}`, data);
    return response.data;
  }

  async deleteSerie(id: string): Promise<void> {
    await this.client.delete(`/series/${id}`);
  }

  // ─── Collections ─────────────────────────────────────────────────

  async getCollections(params?: {
    name?: string;
    page?: number;
    perPage?: number;
  }): Promise<PaginatedResponse<Collection>> {
    const response = await this.client.get('/collections', { params });
    return normalizePaginatedResponse<Collection>(response.data);
  }

  async getCollection(id: string): Promise<Collection> {
    const response = await this.client.get<Collection>(`/collections/${id}`);
    return response.data;
  }

  async getCollectionBiblios(id: string): Promise<BiblioShortStaff[]> {
    const response = await this.client.get<BiblioShortStaff[]>(`/collections/${id}/biblios`);
    return response.data;
  }

  async createCollection(data: CreateCollection): Promise<Collection> {
    const response = await this.client.post<Collection>('/collections', data);
    return response.data;
  }

  async updateCollection(id: string, data: UpdateCollection): Promise<Collection> {
    const response = await this.client.put<Collection>(`/collections/${id}`, data);
    return response.data;
  }

  async deleteCollection(id: string): Promise<void> {
    await this.client.delete(`/collections/${id}`);
  }

  // ─── Items (exemplaires physiques) ──────────────────────────────

  /** `PUT /items/:id` — path id is authoritative; body may omit `id` or match the path. */
  async updateItem(itemId: string, data: UpdateItem): Promise<Item> {
    const response = await this.client.put<Item>(`/items/${itemId}`, itemWritePayload(data));
    return response.data;
  }

  /** `POST /items/:id/weeding` — candidate / onShelf. `withdrawn` is rejected. */
  async setItemWeeding(itemId: string, data: SetItemWeeding): Promise<Item> {
    const response = await this.client.post<Item>(`/items/${itemId}/weeding`, data);
    return response.data;
  }

  /** `POST /items/:id/withdrawals` — one copy. */
  async withdrawItem(itemId: string, data: WithdrawalWrite): Promise<ItemWithdrawal> {
    const response = await this.client.post<ItemWithdrawal>(`/items/${itemId}/withdrawals`, data);
    return response.data;
  }

  /** `POST /items/withdrawals` — atomic batch, one reason and destination. */
  async withdrawItems(data: BatchWithdrawalRequest): Promise<BatchWithdrawalResponse> {
    const response = await this.client.post<BatchWithdrawalResponse>('/items/withdrawals', data);
    return response.data;
  }

  /**
   * Active withdrawal for one copy. `GET /items/:id/withdrawals`.
   * 404 means there is no active row.
   */
  async getActiveItemWithdrawal(itemId: string): Promise<ItemWithdrawal | null> {
    try {
      const response = await this.client.get<ItemWithdrawal>(`/items/${itemId}/withdrawals`);
      return response.data;
    } catch (err) {
      const axiosErr = err as AxiosError;
      if (axiosErr.response?.status === 404) return null;
      throw err;
    }
  }

  /** `GET /item-withdrawals/:id`, including a cancelled row. */
  async getWithdrawal(id: string): Promise<ItemWithdrawal> {
    const response = await this.client.get<ItemWithdrawal>(`/item-withdrawals/${id}`);
    return response.data;
  }

  async listItemWithdrawals(params: WithdrawalListParams): Promise<WithdrawalList> {
    const response = await this.client.get<WithdrawalList>('/item-withdrawals', { params });
    return response.data;
  }

  async listWeedingCandidates(params: WeedingCandidateListParams): Promise<WeedingCandidateList> {
    const response = await this.client.get<WeedingCandidateList>('/weeding-candidates', { params });
    return response.data;
  }

  async cancelItemWithdrawal(id: string): Promise<ItemWithdrawal> {
    const response = await this.client.post<ItemWithdrawal>(`/item-withdrawals/${id}/cancel`);
    return response.data;
  }

  async completeLegacyWithdrawal(id: string, data: WithdrawalWrite): Promise<ItemWithdrawal> {
    const response = await this.client.patch<ItemWithdrawal>(`/item-withdrawals/${id}`, data);
    return response.data;
  }

  /**
   * `POST /item-withdrawals/dispose`. `disposedAt` is optional RFC3339 (server default: now).
   * The batch is atomic.
   */
  async disposeItemWithdrawals(
    withdrawalIds: string[],
    disposedAt?: string,
  ): Promise<BatchWithdrawalResponse> {
    const response = await this.client.post<BatchWithdrawalResponse>('/item-withdrawals/dispose', {
      withdrawalIds,
      ...(disposedAt ? { disposedAt } : {}),
    });
    return response.data;
  }

  async exportItemWithdrawalsCsv(
    params: WithdrawalListParams,
  ): Promise<{ blob: Blob; filename: string }> {
    try {
      const response = await this.client.get('/item-withdrawals/export.csv', {
        params,
        responseType: 'blob',
      });
      const cd = response.headers['content-disposition'] as string | undefined;
      const quoted = cd?.match(/filename="([^"]+)"/);
      const plain = cd?.match(/filename=([^;\s]+)/);
      const raw = quoted?.[1] ?? plain?.[1]?.replace(/^"|"$/g, '');
      const filename = raw?.trim() || 'weeding.csv';
      return { blob: response.data as Blob, filename };
    } catch (err) {
      const axiosErr = err as AxiosError<Blob | ApiError>;
      const data = axiosErr.response?.data;
      if (data instanceof Blob && axiosErr.response) {
        const text = await data.text();
        try {
          axiosErr.response.data = JSON.parse(text) as ApiError;
        } catch {
          axiosErr.response.data = { message: text } as ApiError;
        }
      }
      throw axiosErr;
    }
  }

  async deleteItem(itemId: string, force = false): Promise<void> {
    await this.client.delete(`/items/${itemId}`, { params: { force } });
  }

  async createItem(biblioId: string, data: CreateItem): Promise<Item> {
    const response = await this.client.post<Item>(`/biblios/${biblioId}/items`, itemWritePayload(data));
    return response.data;
  }

  /**
   * `GET /items/:id` returns the bibliographic record with nested `items` (physical copies),
   * including the copy matching `id`.
   */
  async getItem(id: string): Promise<CatalogNotice> {
    const response = await this.client.get<CatalogNotice>(`/items/${id}`);
    return response.data;
  }

  /**
   * `GET /items/barcode/:barcode` — same shape as `GET /items/:id`, but addressed by the
   * physical copy's barcode. The returned `items` array contains only the matching copy.
   *
   * Errors: 404 if no active copy has this barcode; 410 if the bibliographic record is archived.
   */
  async getItemByBarcode(barcode: string): Promise<CatalogNotice> {
    const response = await this.client.get<CatalogNotice>(
      `/items/barcode/${encodeURIComponent(barcode)}`,
    );
    return response.data;
  }

  // ─── Users ──────────────────────────────────────────────────────

  /**
   * `GET /users/by-card/:cardNumber` — exact library card.
   * Loans read/write without users read: `{ id, cardNumber, initials, loanStatus }`.
   * Users read: the full user plus `loanStatus`.
   */
  async getUserByCard(cardNumber: string): Promise<PatronCardLookup> {
    const response = await this.client.get<PatronCardLookup>(
      `/users/by-card/${encodeURIComponent(cardNumber)}`,
    );
    return response.data;
  }

  async getUsers(params?: {
    name?: string;
    barcode?: string;
    accountType?: string;
    publicType?: number;
    subscriptionExpired?: boolean;
    overdueLoans?: boolean;
    unpaidFines?: boolean;
    sort?: UserSort;
    direction?: ListDirection;
    page?: number;
    perPage?: number;
  }): Promise<PaginatedResponse<UserShortStaff>> {
    const response = await this.client.get('/users', { params });
    return normalizePaginatedResponse<UserShortStaff>(response.data);
  }

  async getUser(id: string): Promise<User> {
    const response = await this.client.get<User>(`/users/${id}`);
    return response.data;
  }

  async createUser(user: Partial<User> & { password?: string }): Promise<User> {
    const response = await this.client.post<User>('/users', user);
    return response.data;
  }

  async updateUser(id: string, user: Partial<User> & { password?: string }): Promise<User> {
    const response = await this.client.put<User>(`/users/${id}`, user);
    return response.data;
  }

  async deleteUser(id: string, force = false): Promise<void> {
    await this.client.delete(`/users/${id}`, { params: { force } });
  }

  // ─── Loans ──────────────────────────────────────────────────────

  async getMyLoans(options?: {
    page?: number;
    perPage?: number;
    /** Closed loans for the caller only. Default requests stay open loans. */
    archived?: boolean;
  }): Promise<PaginatedResponse<MyLoan>> {
    const response = await this.client.get('/me/loans', {
      params: myLoansRequestParams(options),
    });
    return normalizePaginatedResponse<MyLoan>(response.data);
  }

  async getMyHolds(params?: {
    page?: number;
    perPage?: number;
    activeOnly?: boolean;
  }): Promise<PaginatedResponse<MyHold>> {
    const response = await this.client.get('/me/holds', {
      params: {
        page: params?.page,
        perPage: params?.perPage,
        activeOnly: params?.activeOnly,
      },
    });
    return normalizePaginatedResponse<MyHold>(response.data);
  }

  async getUserLoans(
    userId: string,
    options?: { archived?: boolean; page?: number; perPage?: number }
  ): Promise<PaginatedResponse<LoanListItem>> {
    const params: { archived?: true; page?: number; perPage?: number } = {};
    if (options?.page != null) params.page = options.page;
    if (options?.perPage != null) params.perPage = options.perPage;
    // Only the history call sets this. A loans-only desk must not send it.
    if (options?.archived === true) params.archived = true;
    const response = await this.client.get(`/users/${userId}/loans`, { params });
    return normalizePaginatedResponse<LoanListItem>(response.data);
  }

  /**
   * Download loans as MARC (JSON / ISO2709 / MARCXML). Uses Bearer auth; triggers browser save via blob on the client.
   */
  async exportUserLoansMarc(
    userId: string,
    options?: {
      archived?: boolean;
      format?: 'json' | 'marc21' | 'unimarc' | 'marcxml';
      encoding?: 'utf8' | 'marc8';
    }
  ): Promise<{ blob: Blob; filename: string }> {
    const params: Record<string, string | boolean> = {};
    if (options?.archived === true) params.archived = true;
    if (options?.format) params.format = options.format;
    if (options?.encoding) params.encoding = options.encoding;

    try {
      const response = await this.client.get(`/users/${userId}/loans/export`, {
        params,
        responseType: 'blob',
      });
      const cd = response.headers['content-disposition'] as string | undefined;
      const quoted = cd?.match(/filename="([^"]+)"/);
      const plain = cd?.match(/filename=([^;\s]+)/);
      const raw = quoted?.[1] ?? plain?.[1]?.replace(/^"|"$/g, '');
      const filename = raw?.trim() || 'loans-export';
      return { blob: response.data as Blob, filename };
    } catch (err) {
      const axiosErr = err as AxiosError<Blob | ApiError>;
      const data = axiosErr.response?.data;
      if (data instanceof Blob && axiosErr.response) {
        const text = await data.text();
        try {
          axiosErr.response.data = JSON.parse(text) as ApiError;
        } catch {
          axiosErr.response.data = { message: text } as ApiError;
        }
      }
      throw axiosErr;
    }
  }

  private idempotencyConfig(idempotencyKey?: string) {
    return {
      headers: { [IDEMPOTENCY_HEADER]: idempotencyKey ?? newIdempotencyKey() },
    };
  }

  async createLoan(data: {
    userId: string;
    itemId?: string;
    itemIdentification?: string;
    force?: boolean;
    /** Staff reason. Sent only when non-blank, next to `force`. */
    overrideReason?: string;
  }, idempotencyKey?: string): Promise<LoanMutationResult> {
    const { overrideReason, ...rest } = data;
    const reason = overrideReason?.trim();
    const body = reason ? { ...rest, overrideReason: reason } : rest;
    const response = await this.client.post('/loans', body, this.idempotencyConfig(idempotencyKey));
    return response.data;
  }

  async returnLoan(loanId: string): Promise<ItemCheckIn> {
    const response = await this.client.post<ItemCheckIn>(`/loans/${loanId}/return`);
    return response.data;
  }

  async renewLoan(
    loanId: string,
    idempotencyKey?: string,
    options?: { force?: boolean; overrideReason?: string },
  ): Promise<LoanMutationResult> {
    const response = await this.client.post(`/loans/${loanId}/renew`, undefined, {
      ...this.idempotencyConfig(idempotencyKey),
      params: this.renewParams(options),
    });
    return response.data;
  }

  /** `force=true`, plus `overrideReason` when the trimmed reason is non-blank. */
  private renewParams(options?: { force?: boolean; overrideReason?: string }) {
    if (!options?.force) return undefined;
    const reason = options.overrideReason?.trim();
    if (!reason) return { force: true };
    return { force: true, overrideReason: reason };
  }

  async returnLoanByBarcode(
    itemBarcode: string,
    setAside?: ShelfSetAsideRequest,
  ): Promise<ItemCheckIn> {
    const response = setAside
      ? await this.client.post<ItemCheckIn>(`/loans/items/${itemBarcode}/return`, {
          holdId: setAside.holdId,
          itemId: setAside.itemId,
        })
      : await this.client.post<ItemCheckIn>(`/loans/items/${itemBarcode}/return`);
    return response.data;
  }

  /** Resolve a lost copy found at the desk. `itemId` is the numeric item id, not the barcode. */
  async resolveLostFound(itemId: string, body: ResolveLostFoundRequest): Promise<LostFoundResolution> {
    const response = await this.client.post<LostFoundResolution>(
      `/loans/items/${encodeURIComponent(itemId)}/lost-found`,
      body,
    );
    return response.data;
  }

  async renewLoanByBarcode(
    itemBarcode: string,
    idempotencyKey?: string,
    options?: { force?: boolean; overrideReason?: string },
  ): Promise<LoanMutationResult> {
    const response = await this.client.post(`/loans/items/${itemBarcode}/renew`, undefined, {
      ...this.idempotencyConfig(idempotencyKey),
      params: this.renewParams(options),
    });
    return response.data;
  }

  /** Patron profile for an active loan (requires loans write). */
  async getLoanBorrower(loanId: string): Promise<UserShortStaff> {
    const response = await this.client.get<UserShortStaff>(`/loans/${loanId}/user`);
    return response.data;
  }

  async getOverdueLoans(params?: { page?: number; perPage?: number }): Promise<OverdueLoansPage> {
    const response = await this.client.get<OverdueLoansPage>('/loans/overdue', { params });
    return response.data;
  }

  async sendOverdueReminders(options?: { dryRun?: boolean }): Promise<ReminderReport> {
    const response = await this.client.post<ReminderReport>(
      '/loans/send-overdue-reminders',
      {},
      { params: { dryRun: options?.dryRun === true } }
    );
    return response.data;
  }

  async markLoanLost(loanId: string, data: MarkLostRequest = {}): Promise<CirculationExceptionResponse> {
    const response = await this.client.post<CirculationExceptionResponse>(`/loans/${loanId}/lost`, data);
    return response.data;
  }

  async markItemLost(itemId: string, data: MarkLostRequest = {}): Promise<CirculationExceptionResponse> {
    const response = await this.client.post<CirculationExceptionResponse>(
      `/items/${encodeURIComponent(itemId)}/lost`,
      data,
    );
    return response.data;
  }

  async markItemMissing(
    itemId: string,
    data: MarkMissingRequest = {},
  ): Promise<CirculationExceptionResponse> {
    const response = await this.client.post<CirculationExceptionResponse>(
      `/items/${encodeURIComponent(itemId)}/missing`,
      data,
    );
    return response.data;
  }

  async markItemFound(
    itemId: string,
    data: MarkItemFoundRequest = {},
  ): Promise<CirculationExceptionResponse> {
    const response = await this.client.post<CirculationExceptionResponse>(
      `/items/${encodeURIComponent(itemId)}/found`,
      data,
    );
    return response.data;
  }

  async markLoanDamaged(loanId: string, data: MarkDamagedRequest): Promise<CirculationExceptionResponse> {
    const response = await this.client.post<CirculationExceptionResponse>(`/loans/${loanId}/damaged`, data);
    return response.data;
  }

  async markLoanClaimedReturned(
    loanId: string,
    data: MarkClaimedReturnedRequest = {},
  ): Promise<CirculationExceptionResponse> {
    const response = await this.client.post<CirculationExceptionResponse>(
      `/loans/${loanId}/claimed-returned`,
      data,
    );
    return response.data;
  }

  async resolveClaimsReturned(
    loanId: string,
    data: ResolveClaimsReturnedRequest,
  ): Promise<CirculationExceptionResponse> {
    const response = await this.client.post<CirculationExceptionResponse>(
      `/loans/${loanId}/claims-returned/resolve`,
      data,
    );
    return response.data;
  }

  async getClaimsReturned(params?: { page?: number; perPage?: number }): Promise<PaginatedResponse<ClaimsReturnedQueueItem>> {
    const response = await this.client.get('/loans/claims-returned', { params });
    return normalizePaginatedResponse<ClaimsReturnedQueueItem>(response.data);
  }

  // ─── Batch operations ───────────────────────────────────────────

  async batchReturn(barcodes: string[]): Promise<BatchReturnResponse> {
    const response = await this.client.post<BatchReturnResponse>('/loans/batch-return', { barcodes });
    return response.data;
  }

  async batchCreate(data: {
    userId: string;
    barcodes: string[];
    force?: boolean;
  }): Promise<BatchCreateResponse> {
    const response = await this.client.post<BatchCreateResponse>('/loans/batch-create', data);
    return response.data;
  }

  // ─── Holds ──────────────────────────────────────────────────────

  async createHold(data: CreateHold): Promise<Hold> {
    const response = await this.client.post<Hold>(
      '/holds',
      holdWritePayload(data, { canWriteInternal: data.internalNote !== undefined }),
    );
    return response.data;
  }

  async getHoldsPolicy(): Promise<HoldsPolicy> {
    const response = await this.client.get<unknown>('/holds/policy');
    return normalizeHoldsPolicy(response.data);
  }

  async updateHoldsPolicy(policy: HoldsPolicy): Promise<HoldsPolicy> {
    const response = await this.client.put<unknown>('/holds/policy', {
      maxActiveHolds: policy.maxActiveHolds,
    });
    return normalizeHoldsPolicy(response.data);
  }

  async getHoldQuota(userId?: string): Promise<HoldQuota> {
    const response = await this.client.get<unknown>('/holds/quota', {
      params: userId ? { userId } : undefined,
    });
    return normalizeHoldQuota(response.data);
  }

  async cancelHold(holdId: string): Promise<Hold> {
    const response = await this.client.delete<Hold>(`/holds/${holdId}`);
    return response.data;
  }

  async getItemHolds(itemId: string): Promise<Hold[]> {
    const response = await this.client.get<Hold[]>(`/items/${itemId}/holds`);
    return response.data;
  }

  async getBiblioHolds(biblioId: string): Promise<Hold[]> {
    const response = await this.client.get<Hold[]>(`/biblios/${biblioId}/holds`);
    return response.data;
  }

  async getUserHolds(
    userId: string,
    options?: { page?: number; perPage?: number }
  ): Promise<PaginatedResponse<Hold>> {
    const response = await this.client.get(`/users/${userId}/holds`, {
      params: {
        page: options?.page,
        perPage: options?.perPage,
      },
    });
    const data = response.data;
    if (Array.isArray(data)) {
      const items = data as Hold[];
      const n = items.length;
      return {
        items,
        total: n,
        page: 1,
        perPage: Math.max(n, 1),
        pageCount: 1,
      };
    }
    return normalizePaginatedResponse<Hold>(data);
  }

  async getHoldPickList(siteId?: string): Promise<HoldPickListRow[]> {
    const response = await this.client.get<unknown>('/holds/pick-list', {
      params: siteId ? { siteId } : undefined,
    });
    return normalizePickList(response.data);
  }

  async markPickNotFound(holdId: string): Promise<void> {
    await this.client.post(`/holds/${holdId}/pick-not-found`);
  }

  async getHolds(params?: {
    page?: number;
    perPage?: number;
    /** When true, only pending + ready holds (ongoing). */
    activeOnly?: boolean;
  }): Promise<PaginatedResponse<HoldListItem>> {
    const response = await this.client.get('/holds', {
      params: {
        page: params?.page,
        perPage: params?.perPage,
        activeOnly: params?.activeOnly,
      },
    });
    return normalizePaginatedResponse<HoldListItem>(response.data);
  }

  // ─── Inter-site transits (hold fulfillment) ─────────────────────

  async listTransits(params?: ListTransitsParams): Promise<PaginatedResponse<ItemTransit>> {
    const response = await this.client.get('/transits', { params });
    return normalizePaginatedResponse<ItemTransit>(response.data);
  }

  async getTransit(id: string): Promise<TransitWithHold> {
    const response = await this.client.get<TransitWithHold>(`/transits/${id}`);
    return response.data;
  }

  async getHoldTransit(holdId: string): Promise<ItemTransit | null> {
    const response = await this.client.get<ItemTransit | null>(`/holds/${holdId}/transits`);
    return response.data ?? null;
  }

  async getItemTransit(itemId: string): Promise<ItemTransit | null> {
    const response = await this.client.get<ItemTransit | null>(`/items/${itemId}/transit`);
    return response.data ?? null;
  }

  async createHoldTransit(holdId: string, data: CreateTransit): Promise<TransitWithHold> {
    const response = await this.client.post<TransitWithHold>(`/holds/${holdId}/transits`, data);
    return response.data;
  }

  async shipTransit(id: string, data?: TransitActionRequest): Promise<ItemTransit> {
    const response = await this.client.post<ItemTransit>(`/transits/${id}/ship`, data ?? {});
    return response.data;
  }

  async receiveTransit(id: string, data?: TransitActionRequest): Promise<TransitWithHold> {
    const response = await this.client.post<TransitWithHold>(`/transits/${id}/receive`, data ?? {});
    return response.data;
  }

  async cancelTransit(id: string, data?: TransitActionRequest): Promise<TransitWithHold> {
    const response = await this.client.post<TransitWithHold>(`/transits/${id}/cancel`, data ?? {});
    return response.data;
  }

  // ─── Fines / Penalties ──────────────────────────────────────────

  async getUserFines(userId: string): Promise<FinesResponse> {
    const response = await this.client.get<FinesResponse>(`/users/${userId}/fines`);
    return response.data;
  }

  async payFine(id: string): Promise<void> {
    await this.client.post(`/fines/${id}/pay`);
  }

  async waiveFine(id: string): Promise<void> {
    await this.client.post(`/fines/${id}/waive`);
  }

  async getFineRules(): Promise<FineRule[]> {
    const response = await this.client.get<FineRule[]>('/fines/rules');
    return response.data;
  }

  async upsertFineRule(body: UpsertFineRuleBody): Promise<FineRule> {
    const response = await this.client.put<FineRule>('/fines/rules', body);
    return response.data;
  }

  async accrueLoanFine(loanId: string): Promise<AccrueLoanResult> {
    const response = await this.client.post<AccrueLoanResult>(`/loans/${loanId}/fines/accrue`);
    return response.data;
  }

  async accrueUserFines(userId: string): Promise<AccrueBatchReport> {
    const response = await this.client.post<AccrueBatchReport>(`/users/${userId}/fines/accrue`);
    return response.data;
  }

  async accrueOverdueFines(userId?: string): Promise<AccrueBatchReport> {
    const response = await this.client.post<AccrueBatchReport>('/fines/accrue', {
      userId,
    });
    return response.data;
  }

  async getFinePolicy(): Promise<CirculationFinePolicy> {
    const response = await this.client.get<unknown>('/fines/policy');
    return normalizeFinePolicy(response.data);
  }

  async updateFinePolicy(body: GlobalUnpaidThresholdBody): Promise<CirculationFinePolicy> {
    const response = await this.client.put<unknown>('/fines/policy', body);
    return normalizeFinePolicy(response.data);
  }

  // ─── Inventory ──────────────────────────────────────────────────

  async getInventorySessions(params?: {
    page?: number;
    perPage?: number;
    status?: 'open' | 'closed';
  }): Promise<PaginatedResponse<InventorySession>> {
    const response = await this.client.get('/inventory/sessions', { params });
    return normalizePaginatedResponse<InventorySession>(response.data);
  }

  async createInventorySession(data: CreateInventorySession): Promise<CreateInventorySessionResponse> {
    const response = await this.client.post<CreateInventorySessionResponse>(
      '/inventory/sessions',
      data
    );
    return response.data;
  }

  async getInventorySession(id: string): Promise<InventorySession> {
    const response = await this.client.get<InventorySession>(`/inventory/sessions/${id}`);
    return response.data;
  }

  async closeInventorySession(id: string): Promise<InventorySession> {
    const response = await this.client.post<InventorySession>(`/inventory/sessions/${id}/close`);
    return response.data;
  }

  async scanInventoryItem(sessionId: string, barcode: string): Promise<InventoryScan> {
    const response = await this.client.post<InventoryScan>(
      `/inventory/sessions/${sessionId}/scan`,
      { barcode }
    );
    return response.data;
  }

  async batchInventoryScans(sessionId: string, barcodes: string[]): Promise<TaskStartResponse> {
    const response = await this.client.post<TaskStartResponse>(
      `/inventory/sessions/${sessionId}/scans/batch`,
      { barcodes }
    );
    return response.data;
  }

  /**
   * Polls GET /tasks/:id until the inventory batch scan task completes or fails.
   * On success, returns scan rows in barcode order (same shape as the former synchronous response body).
   */
  async waitForInventoryBatchScanTask(
    taskId: string,
    onProgress?: (task: BackgroundTask) => void
  ): Promise<InventoryScan[]> {
    const baseMs = 500;
    const maxMs = 5000;
    let delay = baseMs;
    for (;;) {
      const task = await this.getTask(taskId);
      onProgress?.(task);
      if (task.status === 'completed') {
        const r = task.result;
        if (Array.isArray(r)) return r;
        throw new Error('Invalid inventory batch scan task result');
      }
      if (task.status === 'failed') {
        throw new Error(task.error ?? 'Inventory batch scan failed');
      }
      await new Promise<void>((resolve) => setTimeout(resolve, delay));
      delay = Math.min(delay * 1.5, maxMs);
    }
  }

  async getInventoryScans(
    sessionId: string,
    params?: { page?: number; perPage?: number }
  ): Promise<PaginatedResponse<InventoryScan>> {
    const response = await this.client.get(`/inventory/sessions/${sessionId}/scans`, { params });
    return normalizePaginatedResponse<InventoryScan>(response.data);
  }

  async getInventoryMissing(
    sessionId: string,
    params?: { page?: number; perPage?: number }
  ): Promise<PaginatedResponse<InventoryMissingRow>> {
    const response = await this.client.get(`/inventory/sessions/${sessionId}/missing`, { params });
    return normalizePaginatedResponse<InventoryMissingRow>(response.data);
  }

  async getInventoryReport(sessionId: string): Promise<InventoryReport> {
    const response = await this.client.get<InventoryReport>(
      `/inventory/sessions/${sessionId}/report`
    );
    return response.data;
  }

  async getInventoryConsolidationPreview(
    sessionId: string,
    params?: { page?: number; perPage?: number }
  ): Promise<InventoryConsolidationPreview> {
    const response = await this.client.get<InventoryConsolidationPreview>(
      `/inventory/sessions/${sessionId}/consolidate/preview`,
      { params }
    );
    return response.data;
  }

  async consolidateInventorySession(
    sessionId: string,
    body: ConsolidateInventorySession = {}
  ): Promise<TaskStartResponse> {
    const response = await this.client.post<TaskStartResponse>(
      `/inventory/sessions/${sessionId}/consolidate`,
      body
    );
    return response.data;
  }

  /**
   * Polls GET /tasks/:id until the inventory consolidation task completes or fails.
   */
  async waitForInventoryConsolidationTask(
    taskId: string,
    onProgress?: (task: BackgroundTask) => void
  ): Promise<InventoryConsolidationResult> {
    const baseMs = 500;
    const maxMs = 5000;
    let delay = baseMs;
    for (;;) {
      const task = await this.getTask(taskId);
      onProgress?.(task);
      if (task.status === 'completed') {
        const r = task.result;
        if (r && typeof r === 'object' && !Array.isArray(r) && 'sessionId' in r) {
          return r as InventoryConsolidationResult;
        }
        throw new Error('Invalid inventory consolidation task result');
      }
      if (task.status === 'failed') {
        throw new Error(task.error ?? 'Inventory consolidation failed');
      }
      await new Promise<void>((resolve) => setTimeout(resolve, delay));
      delay = Math.min(delay * 1.5, maxMs);
    }
  }

  // ─── Reading history (RGPD) ──────────────────────────────────────

  async getReadingHistory(userId: string): Promise<ReadingHistoryEntry[]> {
    const response = await this.client.get<ReadingHistoryEntry[]>(`/users/${userId}/history`);
    return response.data;
  }

  async getHistoryPreference(userId: string): Promise<HistoryPreference> {
    const response = await this.client.get<HistoryPreference>(`/users/${userId}/history/preference`);
    return response.data;
  }

  async updateHistoryPreference(userId: string, enabled: boolean): Promise<HistoryPreference> {
    const response = await this.client.put<HistoryPreference>(
      `/users/${userId}/history/preference`,
      { enabled }
    );
    return response.data;
  }

  // ─── Stats ──────────────────────────────────────────────────────

  async getStats(params?: {
    year?: number;
    mediaType?: MediaType;
    publicType?: string;
  }): Promise<Stats> {
    const response = await this.client.get('/stats', { params });
    const d = response.data as Partial<Stats> & { items?: Stats['biblios'] };
    // Server sends `items` (catalog totals); keep `biblios` as the frontend key
    const biblios =
      d.biblios ??
      d.items ?? {
        total: 0,
        byMediaType: [],
        byPublicType: [],
      };
    const users = d.users ?? {
      total: 0,
      active: 0,
      byAccountType: [],
    };
    const loans = d.loans ?? {
      active: 0,
      overdue: 0,
      returnedToday: 0,
      byMediaType: [],
    };
    return { biblios, users, loans };
  }

  async getUserAggregateStats(params: {
    startDate?: string;
    endDate?: string;
  }): Promise<UserAggregateStats> {
    const response = await this.client.get<UserAggregateStats>('/stats/users', { params });
    return response.data;
  }

  async getLoanStats(params: AdvancedStatsParams): Promise<LoanStatsResponse> {
    const response = await this.client.get<LoanStatsResponse>('/stats/loans', { params });
    return response.data;
  }

  async getCatalogStats(params?: {
    startDate?: string;
    endDate?: string;
    bySource?: boolean;
    byMediaType?: boolean;
    byPublicType?: boolean;
  }): Promise<CatalogStats> {
    const response = await this.client.get<CatalogStats>('/stats/catalog', { params });
    return response.data;
  }

  async getStatsSchema(): Promise<StatsSchema> {
    const response = await this.client.get<StatsSchema>('/stats/schema');
    return response.data;
  }

  async postStatsQuery(body: StatsBuilderBody): Promise<StatsTableResponse> {
    const response = await this.client.post<StatsTableResponse>('/stats/query', body);
    return response.data;
  }

  async getSavedStatsQueries(): Promise<SavedStatsQuery[]> {
    const response = await this.client.get<SavedStatsQuery[]>('/stats/saved');
    return response.data;
  }

  async createSavedStatsQuery(body: SavedStatsQueryWrite): Promise<SavedStatsQuery> {
    const response = await this.client.post<SavedStatsQuery>('/stats/saved', body);
    return response.data;
  }

  async updateSavedStatsQuery(id: number | string, body: SavedStatsQueryWrite): Promise<SavedStatsQuery> {
    const response = await this.client.put<SavedStatsQuery>(`/stats/saved/${id}`, body);
    return response.data;
  }

  async deleteSavedStatsQuery(id: number | string): Promise<{ ok: boolean }> {
    const response = await this.client.delete<{ ok: boolean }>(`/stats/saved/${id}`);
    return response.data;
  }

  async runSavedStatsQuery(id: number | string): Promise<StatsTableResponse> {
    const response = await this.client.get<StatsTableResponse>(`/stats/saved/${id}/run`);
    return response.data;
  }

  // ─── Settings (global loans + Z39.50; split API resources) ─────

  async getLoanSettings(): Promise<{ loanSettings: LoanSettings[] }> {
    const response = await this.client.get<unknown>('/loans/settings');
    return normalizeLoanSettingsResponse(response.data);
  }

  async updateLoanSettings(body: UpdateLoanSettingsRequest): Promise<{ loanSettings: LoanSettings[] }> {
    const sanitized: UpdateLoanSettingsRequest = {
      loanSettings: body.loanSettings.map(sanitizeLoanSettingForPut),
    };
    const response = await this.client.put<unknown>('/loans/settings', sanitized);
    return normalizeLoanSettingsResponse(response.data);
  }

  // ─── Email templates (library settings) ───────────────────────────

  async getEmailTemplates(): Promise<EmailTemplateListItem[]> {
    const response = await this.client.get<unknown>('/settings/email-templates');
    const data = response.data;
    if (Array.isArray(data)) return data as EmailTemplateListItem[];
    return normalizePaginatedResponse<EmailTemplateListItem>(data).items;
  }

  async getEmailTemplate(templateId: string, language: string): Promise<EmailTemplateDetail> {
    const response = await this.client.get<EmailTemplateDetail>(
      `/settings/email-templates/${encodeURIComponent(templateId)}/${encodeURIComponent(language)}`
    );
    return response.data;
  }

  async updateEmailTemplate(
    templateId: string,
    language: string,
    body: UpdateEmailTemplateRequest
  ): Promise<EmailTemplateDetail> {
    const response = await this.client.put<EmailTemplateDetail>(
      `/settings/email-templates/${encodeURIComponent(templateId)}/${encodeURIComponent(language)}`,
      body
    );
    return response.data;
  }

  async getZ3950Servers(): Promise<Z3950Server[]> {
    const response = await this.client.get<unknown>('/z3950/servers');
    return normalizeZ3950ServersPayload(response.data);
  }

  async updateZ3950Servers(servers: Z3950Server[]): Promise<Z3950Server[]> {
    const response = await this.client.put<unknown>('/z3950/servers', { z3950Servers: servers });
    const next = normalizeZ3950ServersPayload(response.data);
    return next.length > 0 ? next : servers;
  }

  // ─── Genres (catalog) ────────────────────────────────────────────

  async getGenres(): Promise<GenreCatalogEntry[]> {
    const response = await this.client.get<GenreCatalogEntry[]>('/genres');
    return Array.isArray(response.data) ? response.data : [];
  }

  // ─── Public types ────────────────────────────────────────────────

  async getPublicTypes(): Promise<PublicType[]> {
    const response = await this.client.get('/public-types');
    const data = response.data;
    if (Array.isArray(data)) return data;
    return normalizePaginatedResponse<PublicType>(data).items;
  }

  async getPublicType(id: string): Promise<[PublicType, PublicTypeLoanSettings[]]> {
    const response = await this.client.get<[PublicType, unknown]>(`/public-types/${id}`);
    const [pt, rawList] = response.data;
    const list = Array.isArray(rawList) ? rawList.map(normalizePublicTypeLoanSetting) : [];
    return [pt, sortPublicTypeLoanSettingsDefaultFirst(list)];
  }

  async createPublicType(data: CreatePublicType): Promise<PublicType> {
    const response = await this.client.post<PublicType>('/public-types', data);
    return response.data;
  }

  async updatePublicType(id: string, data: UpdatePublicType): Promise<PublicType> {
    const response = await this.client.put<PublicType>(`/public-types/${id}`, data);
    return response.data;
  }

  async deletePublicType(id: string): Promise<void> {
    await this.client.delete(`/public-types/${id}`);
  }

  /** Full replace of audience loan rules — PUT body `{ settings: [...] }`, response is the new rows. */
  async replacePublicTypeLoanSettings(
    publicTypeId: string,
    body: ReplacePublicTypeLoanSettingsRequest,
  ): Promise<PublicTypeLoanSettings[]> {
    const response = await this.client.put<unknown>(`/public-types/${publicTypeId}/loan-settings`, {
      settings: body.settings.map(sanitizePublicTypeLoanSettingInput),
    });
    return normalizePublicTypeLoanSettingsPutResponse(response.data);
  }

  // ─── Account types (library roles / permissions) ─────────────────

  async getAccountTypes(): Promise<AccountTypeDefinition[]> {
    const response = await this.client.get<unknown>('/account-types');
    const data = response.data;
    if (Array.isArray(data)) return data as AccountTypeDefinition[];
    return normalizePaginatedResponse<AccountTypeDefinition>(data).items;
  }

  async getAccountType(code: string): Promise<AccountTypeDefinition> {
    const response = await this.client.get<AccountTypeDefinition>(
      `/account-types/${encodeURIComponent(code)}`
    );
    return response.data;
  }

  async updateAccountType(code: string, body: UpdateAccountTypeRequest): Promise<AccountTypeDefinition> {
    const response = await this.client.put<AccountTypeDefinition>(
      `/account-types/${encodeURIComponent(code)}`,
      body
    );
    return response.data;
  }

  async createAccountType(body: CreateAccountTypeRequest): Promise<AccountTypeDefinition> {
    const response = await this.client.post<AccountTypeDefinition>('/account-types', body);
    return response.data;
  }

  async deleteAccountType(code: string): Promise<void> {
    await this.client.delete(`/account-types/${encodeURIComponent(code)}`);
  }

  // ─── Sites ─────────────────────────────────────────────────────

  async getSites(includeArchived = false): Promise<Site[]> {
    const response = await this.client.get('/sites', {
      params: { includeArchived },
    });
    const data = response.data;
    if (Array.isArray(data)) return data;
    return normalizePaginatedResponse<Site>(data).items;
  }

  async createSite(data: { name: string }): Promise<Site> {
    const response = await this.client.post<Site>('/sites', data);
    return response.data;
  }

  async updateSite(id: string, data: Partial<Site>): Promise<Site> {
    const response = await this.client.put<Site>(`/sites/${id}`, data);
    return response.data;
  }

  async renameSite(id: string, name: string): Promise<Site> {
    return this.updateSite(id, { name });
  }

  async archiveSite(id: string): Promise<Site> {
    const response = await this.client.post<Site>(`/sites/${id}/archive`);
    return response.data;
  }

  async mergeSites(siteIds: string[], name: string): Promise<Site> {
    const response = await this.client.post<Site>('/sites/merge', {
      siteIds,
      name,
    });
    return response.data;
  }

  // ─── Lenders and deposit batches ─────────────────────────────────

  async listLenders(includeArchived = false): Promise<Lender[]> {
    const response = await this.client.get<Lender[]>('/lenders', {
      params: includeArchived ? { includeArchived: true } : undefined,
    });
    return response.data;
  }

  async createLender(data: LenderWrite & { name: string }): Promise<Lender> {
    const response = await this.client.post<Lender>('/lenders', data);
    return response.data;
  }

  async updateLender(id: string, data: LenderWrite): Promise<Lender> {
    const response = await this.client.patch<Lender>(`/lenders/${id}`, data);
    return response.data;
  }

  /**
   * Lost or damaged deposit copies. `notified` false (the default) lists copies
   * not yet reported to the lender.
   */
  async listDepositLosses(params?: {
    lenderId?: string;
    notified?: boolean;
  }): Promise<DepositLoss[]> {
    const response = await this.client.get<DepositLoss[]>('/deposit-losses', {
      params: {
        ...(params?.lenderId ? { lenderId: params.lenderId } : {}),
        ...(params?.notified != null ? { notified: params.notified } : {}),
      },
    });
    return response.data;
  }

  /**
   * Records that the lender was told this copy was lost or damaged.
   * `notifiedOn` is `YYYY-MM-DD`. 422 `deposit_loss_not_declared`, 409 `deposit_loss_already_notified`.
   */
  async markDepositLossNotified(itemId: string, notifiedOn: string): Promise<DepositLoss> {
    const response = await this.client.post<DepositLoss>(`/items/${itemId}/deposit-loss-notified`, {
      notifiedOn,
    });
    return response.data;
  }

  /** Archives the lender. 422 `lender_has_active_batches` when a batch is still open. */
  async archiveLender(id: string): Promise<Lender> {
    const response = await this.client.delete<Lender>(`/lenders/${id}`);
    return response.data;
  }

  async listDepositBatches(params?: {
    lenderId?: string;
    status?: DepositBatchStatus;
  }): Promise<DepositBatch[]> {
    const response = await this.client.get<DepositBatch[]>('/deposit-batches', {
      params: {
        ...(params?.lenderId ? { lenderId: params.lenderId } : {}),
        ...(params?.status ? { status: params.status } : {}),
      },
    });
    return response.data;
  }

  async getDepositBatch(id: string): Promise<DepositBatchDetail> {
    const response = await this.client.get<DepositBatchDetail>(`/deposit-batches/${id}`);
    return response.data;
  }

  async createDepositBatch(data: CreateDepositBatch): Promise<DepositBatch> {
    const response = await this.client.post<DepositBatch>('/deposit-batches', data);
    return response.data;
  }

  async updateDepositBatch(id: string, data: UpdateDepositBatch): Promise<DepositBatch> {
    const response = await this.client.patch<DepositBatch>(`/deposit-batches/${id}`, data);
    return response.data;
  }

  async listDepositBatchItems(id: string, state?: DepositCopyState): Promise<DepositBatchItem[]> {
    const response = await this.client.get<DepositBatchItem[]>(`/deposit-batches/${id}/items`, {
      params: state ? { state } : undefined,
    });
    return response.data;
  }

  /**
   * `active` → `returning`. Idempotent. Provided by server PR 2.
   * The body is assumed to be the updated batch.
   */
  async startDepositReturn(id: string): Promise<DepositBatch> {
    const response = await this.client.post<DepositBatch>(`/deposit-batches/${id}/start-return`);
    return response.data;
  }

  /** `returning` → `active`. Clears scan-out timestamps on the batch copies. */
  async cancelDepositReturn(id: string): Promise<DepositBatch> {
    const response = await this.client.post<DepositBatch>(`/deposit-batches/${id}/cancel-return`);
    return response.data;
  }

  /**
   * Marks one copy returned. Idempotent. Provided by server PR 2.
   * `alreadyScanned` is assumed when the copy was already scanned out.
   */
  async scanOutDepositCopy(id: string, barcode: string): Promise<unknown> {
    const response = await this.client.post(`/deposit-batches/${id}/scan-out`, { barcode });
    return response.data;
  }

  /** Scan-out while a return is in progress; the batch is resolved from the barcode. */
  async scanOutDepositCopyGlobal(barcode: string): Promise<DepositGlobalScanOut> {
    const response = await this.client.post<DepositGlobalScanOut>('/deposit-batches/scan-out', { barcode });
    return response.data;
  }

  /**
   * `returning` → `closed`. Provided by server PR 2.
   * Assumed body: `{ returned, missing }` with barcode and title only.
   */
  async closeDepositBatch(id: string): Promise<unknown> {
    const response = await this.client.post(`/deposit-batches/${id}/close`);
    return response.data;
  }

  // ─── Z39.50 ──────────────────────────────────────────────────────

  async searchZ3950(params: {
    isbn?: string;
    title?: string;
    author?: string;
    serverId?: string;
    maxResults?: number;
  }): Promise<Z3950SearchResult> {
    const cqlParts: string[] = [];

    if (params.isbn) cqlParts.push(`isbn="${params.isbn.trim()}"`);
    if (params.title) cqlParts.push(`title = "${params.title.trim()}"`);
    if (params.author) cqlParts.push(`author = "${params.author.trim()}"`);

    const cqlQuery = cqlParts.length > 0 ? cqlParts.join(' AND ') : '';

    const requestParams: Record<string, unknown> = {
      query: cqlQuery,
      serverId: params.serverId,
    };
    if (params.maxResults != null) {
      requestParams.maxResults = params.maxResults;
    }

    const response = await this.client.get('/z3950/search', { params: requestParams });
    return response.data;
  }

  async importZ3950(
    biblioId: string,
    items?: { barcode: string; callNumber?: string }[],
    siteId?: string,
    options?: { confirmReplaceExistingId?: string | null }
  ): Promise<ImportResult<Biblio>> {
    const itemsWithSite =
      items?.map((item) => itemWritePayload({ ...item, siteId })) ?? undefined;

    const response = await this.client.post<ImportResult<Biblio>>('/z3950/import', {
      biblioId,
      items: itemsWithSite,
      siteId,
      ...(options?.confirmReplaceExistingId != null && {
        confirmReplaceExistingId: options.confirmReplaceExistingId,
      }),
    });
    return response.data;
  }

  // ─── MARC / UNIMARC ──────────────────────────────────────────────

  async uploadUnimarc(
    file: File,
    options?: {
      siteId?: string | number | null;
      encoding?: string;
    },
  ): Promise<EnqueueResult> {
    const formData = new FormData();
    formData.append('file', file);

    const params: Record<string, string | number> = {};
    const siteId = options?.siteId;
    if (siteId != null && String(siteId) !== '') params.siteId = siteId;
    if (options?.encoding) params.encoding = options.encoding;

    const response = await this.client.post<
      EnqueueResult & { biblios?: BiblioShort[] }
    >('/biblios/load-marc', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      params: Object.keys(params).length > 0 ? params : undefined,
    });
    return normalizeEnqueueResult(response.data);
  }

  async listMarcBatches(): Promise<MarcBatchInfo[]> {
    const response = await this.client.get<MarcBatchInfo[]>('/biblios/list-marc-batches');
    return response.data;
  }

  async loadMarcBatch(batchId: string): Promise<EnqueueResult> {
    const response = await this.client.get<EnqueueResult & { biblios?: BiblioShort[] }>(
      `/biblios/marc-batch/${batchId}`,
    );
    return normalizeEnqueueResult(response.data);
  }

  async scanDepositMarcDuplicates(
    batchId: string,
    depositBatchId: string,
    options?: { recordId?: number },
  ) {
    const response = await this.client.post<import('@/types').DepositDuplicateScanReport>(
      '/biblios/import-marc-batch/scan-deposit-duplicates',
      null,
      {
        params: {
          batchId,
          deposit_batch_id: depositBatchId,
          ...(options?.recordId != null ? { recordId: options.recordId } : {}),
        },
      },
    );
    return response.data;
  }

  async importMarcBatch(
    batchId: string,
    siteId?: string | number | null,
    options?: {
      recordId?: number;
      allowDuplicateIsbn?: boolean;
      confirmReplaceExistingId?: string | number | boolean | null;
      /** Active deposit batch. Official query name is `deposit_batch_id`. */
      depositBatchId?: string | null;
      depositDuplicateAction?: 'overwrite' | 'relabel' | 'ignore';
      depositDuplicateApplyAll?: boolean;
    },
  ): Promise<TaskStartResponse> {
    const params = buildMarcBatchImportParams({
      batchId,
      siteId,
      recordId: options?.recordId,
      allowDuplicateIsbn: options?.allowDuplicateIsbn,
      confirmReplaceExistingId: options?.confirmReplaceExistingId,
      depositBatchId: options?.depositBatchId,
      depositDuplicateAction: options?.depositDuplicateAction,
      depositDuplicateApplyAll: options?.depositDuplicateApplyAll,
    });

    const response = await this.client.post<TaskStartResponse>('/biblios/import-marc-batch', null, {
      params,
    });
    const raw = response.data as TaskStartResponse & { task_id?: string };
    const taskId = String(raw.taskId ?? raw.task_id ?? '');
    if (!taskId) {
      throw new Error('Missing taskId in import-marc-batch response');
    }
    return { taskId };
  }

  /**
   * Polls GET /tasks/:id until a MARC batch import task completes or fails.
   */
  async waitForMarcBatchImportTask(
    taskId: string,
    onProgress?: (task: BackgroundTask) => void,
  ): Promise<MarcBatchImportReport> {
    const baseMs = 500;
    const maxMs = 5000;
    let delay = baseMs;
    const id = String(taskId);
    for (;;) {
      const task = await this.getTask(id);
      onProgress?.(task);
      if (task.status === 'completed') {
        const result = task.result;
        if (result && typeof result === 'object') {
          return result as MarcBatchImportReport;
        }
        throw new Error('Invalid MARC batch import task result');
      }
      if (task.status === 'failed') {
        throw new Error(task.error ?? 'MARC batch import failed');
      }
      await new Promise<void>((resolve) => setTimeout(resolve, delay));
      delay = Math.min(delay * 1.5, maxMs);
    }
  }

  // ─── Export ──────────────────────────────────────────────────────

  async exportBibliosCsv(params?: {
    title?: string;
    author?: string;
    isbn?: string;
    mediaType?: MediaType;
  }): Promise<Blob> {
    const response = await this.client.get('/biblios/export.csv', {
      params,
      responseType: 'blob',
    });
    return response.data;
  }

  /** Original PDF of an event (public, like `GET /events/{id}`): always served as an attachment. */
  getEventPdfUrl(id: string): string {
    return `${API_BASE_URL}/events/${encodeURIComponent(id)}/attachment/pdf`;
  }

  // ─── Cover images (proxy) ────────────────────────────────────────

  getCoverUrl(isbn: string, size: 'S' | 'M' | 'L' = 'M'): string {
    return `${API_BASE_URL}/covers/isbn/${isbn}?size=${size}`;
  }

  // ─── OPAC (public unauthenticated) ───────────────────────────────

  async getOPACBiblios(params?: {
    freesearch?: string;
    title?: string;
    author?: string;
    isbn?: string;
    mediaType?: MediaType;
    page?: number;
    perPage?: number;
  }): Promise<PaginatedResponse<BiblioShortPublic>> {
    const response = await this.client.get('/opac/biblios', {
      params,
    });
    return normalizePaginatedResponse<BiblioShortPublic>(response.data);
  }

  async getOPACBiblio(id: string): Promise<BiblioPublicView> {
    const response = await this.client.get<BiblioPublicView>(`/opac/biblios/${id}`);
    return response.data;
  }

  async getOPACAvailability(biblioId: string): Promise<OPACAvailability> {
    const response = await this.client.get<OPACAvailability>(
      `/opac/biblios/${biblioId}/availability`
    );
    return response.data;
  }

  // ─── Admin: dynamic server config ────────────────────────────────

  async getAdminConfig(): Promise<AdminConfigResponse> {
    const response = await this.client.get<AdminConfigResponse>('/admin/config');
    return response.data;
  }

  async putAdminConfigSection(
    section: AdminConfigSectionKey,
    value: Record<string, unknown>
  ): Promise<ConfigSectionInfo> {
    const response = await this.client.put<ConfigSectionInfo>(`/admin/config/${section}`, {
      value,
    });
    return response.data;
  }

  async deleteAdminConfigSection(section: AdminConfigSectionKey): Promise<ConfigSectionInfo> {
    const response = await this.client.delete<ConfigSectionInfo>(`/admin/config/${section}`);
    return response.data;
  }

  async postAdminEmailTest(to: string): Promise<void> {
    await this.client.post('/admin/config/email/test', { to });
  }

  async postAdminReindexSearch(): Promise<ReindexSearchResponse> {
    const response = await this.client.post<ReindexSearchResponse>('/admin/reindex-search');
    return response.data;
  }

  async postMaintenance(actions: MaintenanceRequestAction[]): Promise<TaskStartResponse> {
    const response = await this.client.post<TaskStartResponse>('/maintenance', { actions });
    return response.data;
  }

  /**
   * GET /maintenance/database/dump — SQL attachment (admin).
   * Parses filename from Content-Disposition when present.
   */
  async getMaintenanceDatabaseDump(): Promise<{ blob: Blob; filename: string }> {
    try {
      const response = await this.client.get('/maintenance/database/dump', {
        responseType: 'blob',
        timeout: MAINTENANCE_DATABASE_TIMEOUT_MS,
      });
      const cd = response.headers['content-disposition'] as string | undefined;
      const quoted = cd?.match(/filename="([^"]+)"/);
      const plain = cd?.match(/filename=([^;\s]+)/);
      const raw = quoted?.[1] ?? plain?.[1]?.replace(/^"|"$/g, '');
      const filename = raw?.trim() || 'elidune-database-dump.dump';
      return { blob: response.data as Blob, filename };
    } catch (err) {
      const axiosErr = err as AxiosError<Blob | ApiError>;
      const data = axiosErr.response?.data;
      if (data instanceof Blob && axiosErr.response) {
        const text = await data.text();
        try {
          axiosErr.response.data = JSON.parse(text) as ApiError;
        } catch {
          axiosErr.response.data = { message: text } as ApiError;
        }
      }
      throw axiosErr;
    }
  }

  /**
   * POST /maintenance/database/restore — `pg_dump -Fc` archive body (admin). Expects 204 No Content on success.
   */
  async postMaintenanceDatabaseRestore(sqlFile: Blob): Promise<void> {
    await this.client.post('/maintenance/database/restore', sqlFile, {
      headers: { 'Content-Type': 'application/octet-stream' },
      timeout: MAINTENANCE_DATABASE_TIMEOUT_MS,
    });
  }

  // ─── Background tasks ────────────────────────────────────────────

  async getTask(id: string): Promise<BackgroundTask> {
    const response = await this.client.get<BackgroundTask>(`/tasks/${id}`);
    return response.data;
  }

  async listTasks(): Promise<BackgroundTask[]> {
    const response = await this.client.get<BackgroundTask[]>('/tasks');
    return response.data;
  }

  // ─── Audit log ───────────────────────────────────────────────────

  async getAuditLog(params?: {
    eventType?: string;
    entityType?: string;
    entityId?: number;
    userId?: number;
    fromDate?: string;
    toDate?: string;
    outcome?: 'success' | 'failure';
    errorCode?: string;
    page?: number;
    perPage?: number;
  }): Promise<AuditLogPage> {
    const response = await this.client.get<AuditLogPage>('/audit', { params });
    return response.data;
  }

  async exportAuditLog(params?: {
    format?: 'json' | 'csv';
    eventType?: string;
    entityType?: string;
    entityId?: number;
    userId?: number;
    fromDate?: string;
    toDate?: string;
    outcome?: 'success' | 'failure';
    errorCode?: string;
  }): Promise<Blob> {
    const response = await this.client.get('/audit/export', {
      params,
      responseType: 'blob',
    });
    return response.data;
  }

  // ─── Events ──────────────────────────────────────────────────────

  async getEvents(params?: {
    startDate?: string;
    endDate?: string;
    eventType?: number;
    page?: number;
    perPage?: number;
  }): Promise<EventsListResponse> {
    const response = await this.client.get<EventsListResponse>('/events', { params });
    return response.data;
  }

  async getEvent(id: string): Promise<Event> {
    const response = await this.client.get<Event>(`/events/${id}`);
    return response.data;
  }

  async createEvent(data: CreateEvent): Promise<Event> {
    const response = await this.client.post<Event>('/events', data);
    return response.data;
  }

  async updateEvent(id: string, data: UpdateEvent): Promise<Event> {
    const response = await this.client.put<Event>(`/events/${id}`, data);
    return response.data;
  }

  async deleteEvent(id: string): Promise<void> {
    await this.client.delete(`/events/${id}`);
  }

  async sendEventAnnouncement(id: string): Promise<void> {
    await this.client.post(`/events/${id}/send-announcement`, {});
  }

  /** Patrons who would actually receive this announcement. Body is `{ count }`. */
  async getEventAnnouncementRecipientCount(id: string): Promise<number> {
    const response = await this.client.get<AnnouncementRecipientCount>(
      `/events/${id}/announcement-recipients/count`
    );
    return readRecipientCount(response.data);
  }

  /**
   * Confirm opt-out from the email link. The signed token is the only credential.
   * `204` on success, `400` when the token is invalid or expired.
   */
  async unsubscribeFromEvents(token: string): Promise<number> {
    const response = await this.client.post('/events/unsubscribe', { token });
    return response.status;
  }

  // ─── Library info ─────────────────────────────────────────────────

  async getLibraryInfo(): Promise<LibraryInfo> {
    const response = await this.client.get<LibraryInfo>('/library-info');
    return response.data;
  }

  async updateLibraryInfo(data: UpdateLibraryInfoRequest): Promise<LibraryInfo> {
    const response = await this.client.put<LibraryInfo>('/library-info', data);
    return response.data;
  }

  // ─── Schedules — Periods ─────────────────────────────────────────

  async getSchedulePeriods(): Promise<SchedulePeriod[]> {
    const response = await this.client.get('/schedules/periods');
    const data = response.data;
    if (Array.isArray(data)) return data;
    return normalizePaginatedResponse<SchedulePeriod>(data).items;
  }

  async createSchedulePeriod(data: CreateSchedulePeriod): Promise<SchedulePeriod> {
    const response = await this.client.post<SchedulePeriod>('/schedules/periods', data);
    return response.data;
  }

  async updateSchedulePeriod(id: string, data: UpdateSchedulePeriod): Promise<SchedulePeriod> {
    const response = await this.client.put<SchedulePeriod>(`/schedules/periods/${id}`, data);
    return response.data;
  }

  async deleteSchedulePeriod(id: string): Promise<void> {
    await this.client.delete(`/schedules/periods/${id}`);
  }

  // ─── Schedules — Slots ───────────────────────────────────────────

  async getScheduleSlots(periodId: string): Promise<ScheduleSlot[]> {
    const response = await this.client.get(`/schedules/periods/${periodId}/slots`);
    const data = response.data;
    if (Array.isArray(data)) return data;
    return normalizePaginatedResponse<ScheduleSlot>(data).items;
  }

  async createScheduleSlot(periodId: string, data: CreateScheduleSlot): Promise<ScheduleSlot> {
    const response = await this.client.post<ScheduleSlot>(
      `/schedules/periods/${periodId}/slots`,
      data
    );
    return response.data;
  }

  async deleteScheduleSlot(id: string): Promise<void> {
    await this.client.delete(`/schedules/slots/${id}`);
  }

  // ─── Schedules — Closures ────────────────────────────────────────

  async getScheduleClosures(params?: {
    startDate?: string;
    endDate?: string;
  }): Promise<ScheduleClosure[]> {
    const response = await this.client.get('/schedules/closures', { params });
    const data = response.data;
    if (Array.isArray(data)) return data;
    return normalizePaginatedResponse<ScheduleClosure>(data).items;
  }

  async createScheduleClosure(data: CreateScheduleClosure): Promise<ScheduleClosure> {
    const response = await this.client.post<ScheduleClosure>('/schedules/closures', data);
    return response.data;
  }

  async deleteScheduleClosure(id: string): Promise<void> {
    await this.client.delete(`/schedules/closures/${id}`);
  }

  // ─── Health & first setup ────────────────────────────────────────

  async getHealth(): Promise<HealthResponse> {
    const response = await this.client.get<HealthResponse>('/health');
    return response.data;
  }

  /** Initial server configuration (no auth). Same session shape as login on success. */
  async postFirstSetup(data: FirstSetupRequest): Promise<FirstSetupResponse> {
    const response = await this.client.post<FirstSetupResponse>('/first_setup', data);
    const body = response.data;
    if (body.token) {
      this.setToken(body.token);
    }
    return body;
  }

  // ─── Acquisitions ────────────────────────────────────────────────

  async getVendors(params?: {
    q?: string;
    includeArchived?: boolean;
    page?: number;
    perPage?: number;
  }): Promise<VendorListResponse> {
    const response = await this.client.get<VendorListResponse>('/acquisitions/vendors', { params });
    return response.data;
  }

  async getVendor(id: string): Promise<AcquisitionVendor> {
    const response = await this.client.get<AcquisitionVendor>(`/acquisitions/vendors/${id}`);
    return response.data;
  }

  async createVendor(data: CreateVendor): Promise<AcquisitionVendor> {
    const response = await this.client.post<AcquisitionVendor>('/acquisitions/vendors', data);
    return response.data;
  }

  async updateVendor(id: string, data: UpdateVendor): Promise<AcquisitionVendor> {
    const response = await this.client.put<AcquisitionVendor>(`/acquisitions/vendors/${id}`, data);
    return response.data;
  }

  async archiveVendor(id: string): Promise<void> {
    await this.client.delete(`/acquisitions/vendors/${id}`);
  }

  async getFunds(params?: {
    q?: string;
    fiscalYear?: number;
    page?: number;
    perPage?: number;
  }): Promise<FundListResponse> {
    const response = await this.client.get<FundListResponse>('/acquisitions/funds', { params });
    return response.data;
  }

  async getFund(id: string): Promise<AcquisitionFund> {
    const response = await this.client.get<AcquisitionFund>(`/acquisitions/funds/${id}`);
    return response.data;
  }

  async createFund(data: CreateFund): Promise<AcquisitionFund> {
    const response = await this.client.post<AcquisitionFund>('/acquisitions/funds', data);
    return response.data;
  }

  async updateFund(id: string, data: UpdateFund): Promise<AcquisitionFund> {
    const response = await this.client.put<AcquisitionFund>(`/acquisitions/funds/${id}`, data);
    return response.data;
  }

  async getPurchaseOrders(params?: {
    q?: string;
    status?: PurchaseOrderStatus;
    vendorId?: string;
    fundId?: string;
    page?: number;
    perPage?: number;
  }): Promise<PurchaseOrderListResponse> {
    const response = await this.client.get<PurchaseOrderListResponse>('/acquisitions/orders', {
      params,
    });
    return response.data;
  }

  async getPurchaseOrder(id: string): Promise<PurchaseOrderDetail> {
    const response = await this.client.get<PurchaseOrderDetail>(`/acquisitions/orders/${id}`);
    return response.data;
  }

  async createPurchaseOrder(data: CreatePurchaseOrder): Promise<PurchaseOrderDetail> {
    const response = await this.client.post<PurchaseOrderDetail>('/acquisitions/orders', data);
    return response.data;
  }

  async updatePurchaseOrder(id: string, data: UpdatePurchaseOrder): Promise<PurchaseOrderDetail> {
    const response = await this.client.put<PurchaseOrderDetail>(`/acquisitions/orders/${id}`, data);
    return response.data;
  }

  async addPurchaseOrderLine(orderId: string, data: CreateOrderLine): Promise<PurchaseOrderLine> {
    const response = await this.client.post<PurchaseOrderLine>(
      `/acquisitions/orders/${orderId}/lines`,
      data,
    );
    return response.data;
  }

  async updatePurchaseOrderLine(
    orderId: string,
    lineId: string,
    data: UpdateOrderLine,
  ): Promise<PurchaseOrderLine> {
    const response = await this.client.put<PurchaseOrderLine>(
      `/acquisitions/orders/${orderId}/lines/${lineId}`,
      data,
    );
    return response.data;
  }

  async deletePurchaseOrderLine(orderId: string, lineId: string): Promise<void> {
    await this.client.delete(`/acquisitions/orders/${orderId}/lines/${lineId}`);
  }

  async submitPurchaseOrder(id: string): Promise<PurchaseOrderDetail> {
    const response = await this.client.post<PurchaseOrderDetail>(`/acquisitions/orders/${id}/submit`);
    return response.data;
  }

  async cancelPurchaseOrder(id: string): Promise<PurchaseOrderDetail> {
    const response = await this.client.post<PurchaseOrderDetail>(`/acquisitions/orders/${id}/cancel`);
    return response.data;
  }

  async receivePurchaseOrder(
    id: string,
    data: ReceivePurchaseOrder,
  ): Promise<ReceivePurchaseOrderResult> {
    const response = await this.client.post<ReceivePurchaseOrderResult>(
      `/acquisitions/orders/${id}/receive`,
      data,
    );
    return response.data;
  }

  async getPurchaseOrderAudit(id: string): Promise<AuditLogPage> {
    const response = await this.client.get<AuditLogPage>(`/acquisitions/orders/${id}/audit`);
    return response.data;
  }

  async getPurchaseSuggestions(params?: {
    status?: PurchaseSuggestionStatus;
    page?: number;
    perPage?: number;
  }): Promise<PurchaseSuggestionListResponse> {
    const response = await this.client.get<PurchaseSuggestionListResponse>('/suggestions', {
      params,
    });
    return response.data;
  }

  async getPurchaseSuggestion(id: string): Promise<PurchaseSuggestion> {
    const response = await this.client.get<PurchaseSuggestion>(`/suggestions/${id}`);
    return response.data;
  }

  async createPurchaseSuggestion(data: CreatePurchaseSuggestion): Promise<PurchaseSuggestion> {
    const response = await this.client.post<PurchaseSuggestion>('/suggestions', data);
    return response.data;
  }

  async acceptPurchaseSuggestion(
    id: string,
    data?: ReviewPurchaseSuggestion,
  ): Promise<PurchaseSuggestion> {
    const response = await this.client.post<PurchaseSuggestion>(
      `/suggestions/${id}/accept`,
      data ?? {},
    );
    return response.data;
  }

  async refusePurchaseSuggestion(
    id: string,
    data?: ReviewPurchaseSuggestion,
  ): Promise<PurchaseSuggestion> {
    const response = await this.client.post<PurchaseSuggestion>(
      `/suggestions/${id}/refuse`,
      data ?? {},
    );
    return response.data;
  }

  // ─── Serials ────────────────────────────────────────────────────

  async listSerialFrequencies(): Promise<{ frequencies: SerialFrequency[]; total: number }> {
    const response = await this.client.get<{ frequencies: SerialFrequency[]; total: number }>(
      '/serials/frequencies',
      { params: { perPage: 100 } },
    );
    return response.data;
  }

  async listSerialPatterns(): Promise<{ patterns: SerialNumberingPattern[]; total: number }> {
    const response = await this.client.get<{ patterns: SerialNumberingPattern[]; total: number }>(
      '/serials/numbering-patterns',
      { params: { perPage: 100 } },
    );
    return response.data;
  }

  async predictSerialIssues(body: {
    frequencyId: string;
    patternId: string;
    firstIssueDate: string;
    starting: { x: number; y: number; z: number };
    inner: { x: number; y: number; z: number };
    startSlot: number;
    length: { kind: string; count: number };
    irregularities: number[];
    recurringSkips: Array<{ month: number; day?: number }>;
    combinedIssues: Array<{ months: number[]; monthName: string }>;
  }): Promise<{ issues: PredictedSerialIssue[] }> {
    const response = await this.client.post<{ issues: PredictedSerialIssue[] }>('/serials/predictions', body);
    return response.data;
  }

  async listSerialSubscriptions(params: {
    q?: string;
    siteId?: string;
    vendorId?: string;
    status?: SerialSubscriptionStatus;
    page?: number;
    perPage?: number;
    sort?: 'title' | 'vendor' | 'itemCount';
    direction?: 'asc' | 'desc';
  }): Promise<SerialSubscriptionListResponse> {
    const response = await this.client.get<SerialSubscriptionListResponse>('/serials/subscriptions', { params });
    return response.data;
  }

  async listSerialGifts(params: {
    q?: string;
    siteId?: string;
    page?: number;
    perPage?: number;
  }): Promise<SerialGiftListResponse> {
    const response = await this.client.get<SerialGiftListResponse>('/serials/gifts', { params });
    return response.data;
  }

  async createSerialGift(body: CreateSerialGift): Promise<SerialGift> {
    const response = await this.client.post<SerialGift>('/serials/gifts', body);
    return response.data;
  }

  async getSerialSubscription(id: string): Promise<SerialSubscription> {
    const response = await this.client.get<SerialSubscription>(`/serials/subscriptions/${id}`);
    return response.data;
  }

  async createSerialSubscription(body: SerialSubscriptionWrite): Promise<SerialSubscription> {
    const response = await this.client.post<SerialSubscription>('/serials/subscriptions', body);
    return response.data;
  }

  async updateSerialSubscription(id: string, body: SerialSubscriptionWrite): Promise<SerialSubscription> {
    const response = await this.client.put<SerialSubscription>(`/serials/subscriptions/${id}`, body);
    return response.data;
  }

  async generateSerialIssues(id: string): Promise<{ subscription: SerialSubscription; issues: SerialIssue[] }> {
    const response = await this.client.post<{ subscription: SerialSubscription; issues: SerialIssue[] }>(
      `/serials/subscriptions/${id}/generate`,
    );
    return response.data;
  }

  async receiveSerialIssue(
    subscriptionId: string,
    issueId: string,
    body: { barcode?: string | null; receivedOn?: string | null },
  ): Promise<SerialIssue> {
    const response = await this.client.post<SerialIssue>(
      `/serials/subscriptions/${subscriptionId}/issues/${issueId}/receive`,
      body,
    );
    return response.data;
  }

  async setSerialIssueStatus(
    subscriptionId: string,
    issueId: string,
    status: SerialIssueStaffStatus,
  ): Promise<SerialIssue> {
    const response = await this.client.post<SerialIssue>(
      `/serials/subscriptions/${subscriptionId}/issues/${issueId}/status`,
      { status },
    );
    return response.data;
  }

  async markSerialIssuesLate(id: string): Promise<{ issues: SerialIssue[] }> {
    const response = await this.client.post<{ issues: SerialIssue[] }>(`/serials/subscriptions/${id}/mark-late`);
    return response.data;
  }

  async createSerialSupplement(
    id: string,
    body: { plannedDate: string; displayLabel: string; notes?: string | null },
  ): Promise<SerialIssue> {
    const response = await this.client.post<SerialIssue>(`/serials/subscriptions/${id}/supplements`, body);
    return response.data;
  }
}

export const api = new ApiService();
export default api;
