import { useState, useRef, useEffect } from 'react';
import { useNavigate, Navigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import {
  Search,
  LogIn,
  Shield,
  ArrowLeft,
  KeyRound,
  Eye,
  EyeOff,
  UserRound,
  CircleCheck,
  CircleAlert,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import LegalModalLink from '@/components/legal/LegalModalLink';
import { useAuth } from '@/contexts/AuthContext';
import { useLibrary } from '@/contexts/LibraryContext';
import { Card, Input, Button, LibraryInfoSection, SectionTabBar } from '@/components/common';
import { useLibrarySchedule } from '@/hooks/common/useLibrarySchedule';
import api from '@/services/api';
import { loginFailureMessage } from '@/utils/apiError';
import type { MediaType } from '@/types';
import PublicEventsPanel from '@/components/events/PublicEventsPanel';
import OpacCatalogResults from '@/components/opac/OpacCatalogResults';
import { formLabelClass } from '@/utils/formControl';

const MEDIA_FILTERS: Array<{ key: MediaType | ''; labelKey: string }> = [
  { key: '', labelKey: 'opac.filterAll' },
  { key: 'printedText', labelKey: 'opac.filterBooks' },
  { key: 'videoDvd', labelKey: 'opac.filterDvd' },
  { key: 'periodic', labelKey: 'opac.filterMagazines' },
  { key: 'comics', labelKey: 'opac.filterComics' },
];

// ── Two-factor verification ──────────────────────────────────────────────────

function TwoFactorVerification() {
  const { t } = useTranslation();
  const { pending2FA, verify2FA, verifyRecovery, cancel2FA } = useAuth();
  const navigate = useNavigate();

  const [code, setCode] = useState(['', '', '', '', '', '']);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [recoveryCode, setRecoveryCode] = useState('');
  const [trustDevice, setTrustDevice] = useState(false);
  const inputRefs = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => { inputRefs.current[0]?.focus(); }, []);

  const handleCodeChange = (index: number, value: string) => {
    const digits = value.replace(/\D/g, '');
    const newCode = [...code];
    if (digits.length > 1) {
      // OTP autofill (autocomplete="one-time-code") or typed-over field: spread from this box.
      const chars = digits.slice(0, 6 - index).split('');
      chars.forEach((d, i) => { newCode[index + i] = d; });
      setCode(newCode);
      inputRefs.current[Math.min(index + chars.length, 5)]?.focus();
      return;
    }
    newCode[index] = digits;
    setCode(newCode);
    if (digits && index < 5) inputRefs.current[index + 1]?.focus();
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent) => {
    if (e.key === 'Backspace' && !code[index] && index > 0)
      inputRefs.current[index - 1]?.focus();
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    const newCode = [...code];
    for (let i = 0; i < pasted.length; i++) newCode[i] = pasted[i];
    setCode(newCode);
    inputRefs.current[Math.min(pasted.length, 5)]?.focus();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setIsLoading(true);
    try {
      let needPwdChange = false;
      if (useRecoveryCode) {
        needPwdChange = (await verifyRecovery(recoveryCode.trim())).mustChangePassword ?? false;
      } else {
        const fullCode = code.join('');
        if (fullCode.length !== 6) { setError(t('auth.2fa.invalidCode')); setIsLoading(false); return; }
        needPwdChange = (await verify2FA(fullCode, trustDevice)).mustChangePassword ?? false;
      }
      navigate(needPwdChange ? '/change-password' : '/home');
    } catch {
      setError(t('auth.2fa.invalidCode'));
      setCode(['', '', '', '', '', '']);
      inputRefs.current[0]?.focus();
    } finally {
      setIsLoading(false);
    }
  };

  const methodLabel = pending2FA?.method === 'email'
    ? t('auth.2fa.emailMethod')
    : t('auth.2fa.totpMethod');

  return (
    <Card className="w-full max-w-md">
      <div className="text-center mb-8">
        <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-amber-100 dark:bg-amber-900/50 mb-4">
          <Shield className="h-8 w-8 text-amber-600 dark:text-amber-400" />
        </div>
        <h2 id="two-factor-title" className="text-2xl font-bold text-gray-900 dark:text-white">{t('auth.2fa.title')}</h2>
        <p className="text-gray-500 dark:text-gray-400 mt-1">
          {useRecoveryCode ? t('auth.2fa.recoverySubtitle') : methodLabel}
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {useRecoveryCode ? (
          <Input
            label={t('auth.2fa.recoveryCode')}
            type="text"
            value={recoveryCode}
            onChange={(e) => setRecoveryCode(e.target.value)}
            placeholder={t('auth.2fa.recoveryPlaceholder')}
            leftIcon={<KeyRound className="h-4 w-4" />}
            autoFocus
          />
        ) : (
          <fieldset className="border-0 p-0 m-0">
            <legend className="sr-only">{t('auth.2fa.codeLegend')}</legend>
            <div className="flex justify-center gap-2" onPaste={handlePaste}>
              {code.map((digit, index) => (
                <input
                  key={index}
                  ref={(el) => { inputRefs.current[index] = el; }}
                  type="text"
                  inputMode="numeric"
                  autoComplete={index === 0 ? 'one-time-code' : 'off'}
                  maxLength={index === 0 ? 6 : 1}
                  onFocus={(e) => e.target.select()}
                  value={digit}
                  onChange={(e) => handleCodeChange(index, e.target.value)}
                  onKeyDown={(e) => handleKeyDown(index, e)}
                  aria-label={t('auth.2fa.digitLabel', { n: index + 1 })}
                  className="w-12 h-14 text-center text-2xl font-mono font-bold border-2 border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 transition-colors"
                />
              ))}
            </div>
          </fieldset>
        )}

        {error && (
          <div role="alert" className="p-3 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800">
            <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
          </div>
        )}

        {!useRecoveryCode && (
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={trustDevice} onChange={(e) => setTrustDevice(e.target.checked)}
              className="w-4 h-4 text-amber-600 bg-gray-100 border-gray-300 rounded focus:ring-amber-500 dark:ring-offset-gray-800 focus:ring-2 dark:bg-gray-700 dark:border-gray-600" />
            <span className="text-sm text-gray-700 dark:text-gray-300">{t('auth.2fa.trustDevice')}</span>
          </label>
        )}

        <Button type="submit" className="w-full" size="lg" isLoading={isLoading}
          disabled={useRecoveryCode ? !recoveryCode.trim() : code.some((d) => !d)}>
          {t('auth.2fa.verify')}
        </Button>
      </form>

      <div className="mt-6 space-y-3">
        <button type="button"
          onClick={() => { setUseRecoveryCode(!useRecoveryCode); setError(''); setCode(['','','','','','']); setRecoveryCode(''); setTrustDevice(false); }}
          className="w-full text-sm text-amber-600 dark:text-amber-400 hover:underline">
          {useRecoveryCode ? t('auth.2fa.useCode') : t('auth.2fa.useRecovery')}
        </button>
        <button type="button" onClick={cancel2FA}
          className="w-full flex items-center justify-center gap-2 text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300">
          <ArrowLeft className="h-4 w-4" />
          {t('auth.2fa.backToLogin')}
        </button>
      </div>
    </Card>
  );
}

// ── OPAC / Login page ────────────────────────────────────────────────────────

export default function LoginPage() {
  const { t } = useTranslation();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loginError, setLoginError] = useState('');
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);
  /** Below lg the login form is folded behind a "Se connecter" button (desktop always shows it). */
  const [mobileLoginOpen, setMobileLoginOpen] = useState(false);
  const usernameRef = useRef<HTMLInputElement>(null);

  const [searchInput, setSearchInput] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [activeMediaType, setActiveMediaType] = useState<MediaType | ''>('');
  const [opacPage, setOpacPage] = useState(1);
  const [resultsTab, setResultsTab] = useState<'events' | 'catalog'>('events');

  const searchRef = useRef<HTMLInputElement>(null);
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent);

  const { login, isAuthenticated, pending2FA, mustChangePassword } = useAuth();
  const { libraryName, libraryInfo } = useLibrary();
  const { scheduleSlots } = useLibrarySchedule();
  const navigate = useNavigate();

  const hasQuery = activeSearch.length > 0 || activeMediaType !== '';

  const { data: opacData, isLoading: opacLoading } = useQuery({
    queryKey: ['opac-biblios', activeSearch, activeMediaType, opacPage],
    queryFn: () =>
      api.getOPACBiblios({
        freesearch: activeSearch || undefined,
        mediaType: (activeMediaType as MediaType) || undefined,
        page: opacPage,
        perPage: 20,
      }),
    enabled: hasQuery,
    staleTime: 2 * 60 * 1000,
  });


  const [prevOpacFilters, setPrevOpacFilters] = useState({ activeSearch, activeMediaType });
  if (activeSearch !== prevOpacFilters.activeSearch || activeMediaType !== prevOpacFilters.activeMediaType) {
    setPrevOpacFilters({ activeSearch, activeMediaType });
    setOpacPage(1);
  }

  useEffect(() => {
    if (mobileLoginOpen) usernameRef.current?.focus();
  }, [mobileLoginOpen]);

  // Ctrl/Cmd+K focuses the search bar
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (mustChangePassword) return <Navigate to="/change-password" replace />;
  if (isAuthenticated) return <Navigate to="/home" replace />;

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setActiveSearch(searchInput.trim());
    setResultsTab('catalog');
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    setIsLoggingIn(true);
    try {
      const { requires2FA, mustChangePassword: needPwd } = await login({ username, password });
      if (!requires2FA) navigate(needPwd ? '/change-password' : '/home');
    } catch (error) {
      setLoginError(loginFailureMessage(error, t));
      setPassword('');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const libraryTitle = libraryInfo?.name?.trim() || libraryName?.trim() || t('auth.loginTitle');

  return (
    <div className="flex min-h-screen flex-col bg-gray-50 dark:bg-gray-950">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[80] focus:rounded-lg focus:bg-amber-600 focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-white focus:shadow-lg"
      >
        {t('nav.skipToContent')}
      </a>

      {/* 2FA modal overlay */}
      {pending2FA && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="two-factor-title"
        >
          <TwoFactorVerification />
        </div>
      )}

      <main
        id="main-content"
        className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-4 px-3 pb-6 pt-1 sm:gap-6 sm:px-6"
      >
        {/* ── Hero: identity + catalogue search ─────────────────────────── */}
        <section
          aria-labelledby="opac-title"
          className="relative shrink-0 overflow-hidden rounded-2xl border border-amber-100 bg-gradient-to-br from-amber-50 via-white to-white p-5 shadow-sm sm:p-8 lg:p-10 dark:border-gray-800 dark:from-amber-950/40 dark:via-gray-900 dark:to-gray-900"
        >
          <img
            src="/elidune_logo.png"
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute -right-6 -top-6 h-48 w-48 select-none object-contain opacity-[0.08] sm:h-64 sm:w-64 dark:opacity-[0.06]"
          />
          <div className="relative max-w-3xl">
            <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-400">
              {t('opac.catalogEyebrow')}
            </p>
            <h1
              id="opac-title"
              className="mb-5 text-2xl font-bold tracking-tight text-gray-900 sm:mb-6 sm:text-4xl dark:text-white"
            >
              {libraryTitle}
            </h1>

            <form role="search" onSubmit={handleSearch} className="flex gap-2">
              <div className="min-w-0 flex-1">
                <Input
                  ref={searchRef}
                  type="search"
                  enterKeyHint="search"
                  aria-label={t('opac.searchLabel')}
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder={t('opac.searchPlaceholder')}
                  leftIcon={<Search className="h-4 w-4" />}
                  className="bg-white shadow-sm dark:bg-gray-950"
                  rightIcon={
                    searchInput ? undefined : <kbd
                      aria-hidden="true"
                      className="pointer-events-none mr-1 hidden rounded border border-gray-200 bg-gray-50 px-1.5 py-0.5 font-sans text-[11px] font-medium text-gray-500 lg:inline-block dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400"
                    >
                      {isMac ? '⌘' : 'Ctrl'} K
                    </kbd>
                  }
                />
              </div>
              <Button type="submit" className="shrink-0" leftIcon={<Search className="h-4 w-4" aria-hidden="true" />}>
                <span className="max-sm:sr-only">{t('common.search')}</span>
              </Button>
            </form>

            <div
              role="group"
              aria-label={t('opac.mediaFilterLabel')}
              className="-mx-5 mt-4 flex gap-2 overflow-x-auto px-5 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0"
            >
              {MEDIA_FILTERS.map((f) => {
                const active = activeMediaType === f.key;
                return (
                  <button
                    key={f.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setActiveMediaType(f.key);
                      setResultsTab('catalog');
                    }}
                    className={`shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 max-lg:min-h-10 ${
                      active
                        ? 'border-amber-600 bg-amber-600 text-white dark:border-amber-500 dark:bg-amber-600'
                        : 'border-gray-200 bg-white text-gray-700 hover:border-amber-300 hover:text-amber-700 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-300 dark:hover:border-amber-700 dark:hover:text-amber-400'
                    }`}
                  >
                    {t(f.labelKey)}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* ── Results + reader login ─────────────────────────────────────
            Mobile: login first (right below the search), then events/catalog.
            lg+: events/catalog left, sticky login panel right. ─────────── */}
        <div className="grid min-h-min flex-1 grid-cols-1 items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <aside
            aria-labelledby="reader-login-title"
            className="lg:sticky lg:top-4 lg:col-start-2 lg:row-start-1"
          >
            <Card padding="none" className="overflow-hidden">
              <div className="h-1 bg-gradient-to-r from-amber-400 to-amber-600" aria-hidden="true" />
              <div className="p-5">
                <div className={`flex items-center gap-3 ${mobileLoginOpen ? 'mb-5' : 'lg:mb-5'}`}>
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-400">
                    <UserRound className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <h2 id="reader-login-title" className="text-base font-semibold text-gray-900 dark:text-white">
                      {t('opac.readerSpace')}
                    </h2>
                    <p className="text-xs text-gray-500 dark:text-gray-400">{t('opac.readerSpaceSubtitle')}</p>
                  </div>
                  {mobileLoginOpen ? (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="ml-auto lg:hidden"
                      onClick={() => setMobileLoginOpen(false)}
                      aria-label={t('common.close')}
                      aria-expanded
                      aria-controls="reader-login-form"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  ) : (
                    <Button
                      className="ml-auto shrink-0 lg:hidden"
                      onClick={() => setMobileLoginOpen(true)}
                      aria-expanded={false}
                      aria-controls="reader-login-form"
                      leftIcon={<LogIn className="h-4 w-4" aria-hidden="true" />}
                    >
                      {t('auth.loginButton')}
                    </Button>
                  )}
                </div>

                <div id="reader-login-form" className={mobileLoginOpen ? undefined : 'max-lg:hidden'}>
                  <form onSubmit={handleLogin} className="space-y-4" aria-describedby={loginError ? 'login-error' : undefined}>
                    <div>
                      <label htmlFor="login-username" className={formLabelClass()}>
                        {t('auth.identifier')}
                      </label>
                      <Input
                        ref={usernameRef}
                        id="login-username"
                        type="text"
                        value={username}
                        onChange={(e) => {
                          setUsername(e.target.value);
                          if (loginError) setLoginError('');
                        }}
                        placeholder={t('auth.yourIdentifier')}
                        required
                        autoComplete="username"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        aria-invalid={loginError ? 'true' : undefined}
                      />
                    </div>

                    <div>
                      <div className="mb-1 flex items-baseline justify-between gap-2">
                        <label htmlFor="login-password" className={formLabelClass({ marginBottom: false })}>
                          {t('auth.password')}
                        </label>
                        <Link
                          to="/forgot-password"
                          className="text-xs font-medium text-amber-700 hover:underline dark:text-amber-400"
                        >
                          {t('auth.passwordReset.forgotLink')}
                        </Link>
                      </div>
                      <Input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          if (loginError) setLoginError('');
                        }}
                        onKeyUp={(e) => setCapsLockOn(e.getModifierState('CapsLock'))}
                        onBlur={() => setCapsLockOn(false)}
                        placeholder={t('auth.yourPassword')}
                        required
                        autoComplete="current-password"
                        aria-invalid={loginError ? 'true' : undefined}
                        warning={capsLockOn ? t('auth.capsLockOn') : undefined}
                        rightIcon={
                          <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            className="flex h-8 w-8 items-center justify-center rounded-md text-gray-400 hover:text-gray-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 max-lg:h-10 max-lg:w-10 dark:hover:text-gray-300"
                            aria-label={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
                            aria-pressed={showPassword}
                          >
                            {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </button>
                        }
                      />
                    </div>

                    {loginError && (
                      <div
                        id="login-error"
                        role="alert"
                        className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300"
                      >
                        <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>{loginError}</span>
                      </div>
                    )}

                    <Button
                      type="submit"
                      variant="primary"
                      className="w-full"
                      isLoading={isLoggingIn}
                      leftIcon={<LogIn className="h-4 w-4" aria-hidden="true" />}
                    >
                      {t('auth.loginButton')}
                    </Button>
                  </form>

                  <div className="mt-5 rounded-xl bg-gray-50 p-3 dark:bg-gray-800/50">
                    <p className="mb-2 text-xs font-medium text-gray-700 dark:text-gray-300">
                      {t('opac.featuresIntro')}
                    </p>
                    <ul className="space-y-1.5">
                      {['opac.featureReserve', 'opac.featureRenew', 'opac.featureHistory'].map((key) => (
                        <li key={key} className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-400">
                          <CircleCheck className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                          {t(key)}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            </Card>
          </aside>

          {/* Events / catalogue — first column on desktop */}
          <section aria-label={t('opac.searchResults')} className="flex min-h-0 flex-col self-stretch lg:col-start-1 lg:row-start-1">
            <Card padding="none" className="flex flex-1 flex-col overflow-hidden">
              <SectionTabBar
                className="flex-shrink-0 border-gray-200 bg-gray-50/80 px-2 dark:border-gray-800 dark:bg-gray-900/50"
                ariaLabel={t('opac.searchResults')}
                activeTab={resultsTab}
                onSelectTab={setResultsTab}
                tabs={[
                  { id: 'events', label: t('opac.tabEvents') },
                  { id: 'catalog', label: t('opac.tabCatalog') },
                ]}
              />

              {resultsTab === 'events' ? (
                <div className="flex min-h-[24rem] min-w-0 flex-1 flex-col">
                  <PublicEventsPanel queryKey={['public-events-login']} emptyMessage={t('opac.eventsEmpty')} />
                </div>
              ) : (
                <OpacCatalogResults
                  key={`${activeSearch}|${activeMediaType}`}
                  hasQuery={hasQuery}
                  isLoading={opacLoading}
                  data={opacData}
                  page={opacPage}
                  onPageChange={setOpacPage}
                  activeSearch={activeSearch}
                  onReset={() => {
                    setSearchInput('');
                    setActiveSearch('');
                    setActiveMediaType('');
                    searchRef.current?.focus();
                  }}
                />
              )}
            </Card>
          </section>
        </div>

        {/* ── Library info ─────────────────────────────────────────────── */}
        <div className="shrink-0">
          <LibraryInfoSection info={libraryInfo} slots={scheduleSlots} />
        </div>
      </main>

      {/* ── Footer ─────────────────────────────────────────────────────── */}
      <footer className="shrink-0 border-t border-gray-200 px-4 py-3 text-xs text-gray-500 dark:border-gray-800 dark:text-gray-400">
        <div className="mx-auto flex w-full max-w-[1600px] flex-col-reverse items-center gap-2 sm:flex-row sm:justify-between">
          <p>
            {t('common.poweredBy')}{' '}
            <LegalModalLink
              modal="about"
              className="font-semibold text-amber-700 hover:underline dark:text-amber-400"
            >
              Elidune
            </LegalModalLink>
          </p>
          <nav aria-label={t('opac.footerNav')} className="flex items-center gap-4">
            <LegalModalLink modal="about" className="hover:text-gray-700 dark:hover:text-gray-200 transition-colors">
              {t('nav.about')}
            </LegalModalLink>
            <LegalModalLink modal="privacy" className="hover:text-gray-700 dark:hover:text-gray-200 transition-colors">
              {t('nav.privacy')}
            </LegalModalLink>
          </nav>
        </div>
      </footer>
    </div>
  );
}
