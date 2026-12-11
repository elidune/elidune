import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';

// French is the product default and fallback: always bundled. Other locales
// (~170 KB each) are separate chunks fetched only when that language is active.
import frTranslation from './fr/translation.json';
import {
  I18N_STORAGE_KEY,
  PUBLIC_LANGUAGE_STORAGE_KEY,
  SUPPORTED_LANGUAGES,
  supportedLanguageCode,
  type SupportedLanguage,
} from './languages';
import { syncHtmlLang } from '../utils/uiLanguage';

export {
  fromI18nLanguage,
  fromServerLanguage,
  I18N_STORAGE_KEY,
  LANGUAGE_FLAGS,
  LANGUAGE_NAMES,
  PUBLIC_LANGUAGE_OPTIONS,
  PUBLIC_LANGUAGE_STORAGE_KEY,
  SERVER_LANGUAGES,
  SUPPORTED_LANGUAGES,
  supportedLanguageCode,
  toServerLanguage,
} from './languages';
export type { ServerLanguage, SupportedLanguage } from './languages';

/** True when a session token is already in localStorage (i18n init is before AuthContext). */
function hasStoredAuthToken(): boolean {
  try {
    return typeof localStorage !== 'undefined' && !!localStorage.getItem('auth_token');
  } catch {
    return false;
  }
}

const isAuthenticatedAtInit = hasStoredAuthToken();

if (!isAuthenticatedAtInit) {
  try {
    // Drop the signed-in language cache. Anonymous choice lives in a separate key.
    localStorage.removeItem(I18N_STORAGE_KEY);
  } catch {
    // Ignore quota / private-mode failures; detection still uses navigator.
  }
}

const resources = {
  fr: { translation: frTranslation },
};

type TranslationModule = { default: Record<string, unknown> };
const lazyLocales: Record<Exclude<SupportedLanguage, 'fr'>, () => Promise<TranslationModule>> = {
  en: () => import('./en/translation.json'),
  de: () => import('./de/translation.json'),
  es: () => import('./es/translation.json'),
};

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources,
    partialBundledLanguages: true,
    // Unsupported tags (for example navigator `it`) must not become English.
    fallbackLng: 'fr',
    supportedLngs: [...SUPPORTED_LANGUAGES],
    // Map navigator values like `fr-FR` onto supported `fr` (not the fallback).
    nonExplicitSupportedLngs: true,
    load: 'languageOnly',

    interpolation: {
      escapeValue: false, // React already escapes
    },

    detection: {
      // Signed in: last account language until LanguageContext applies user.language.
      // Anonymous: explicit public choice, then the browser. Do not cache the
      // detected language — only the selector writes the public key.
      order: ['localStorage', 'navigator', 'htmlTag'],
      lookupLocalStorage: isAuthenticatedAtInit ? I18N_STORAGE_KEY : PUBLIC_LANGUAGE_STORAGE_KEY,
      caches: isAuthenticatedAtInit ? ['localStorage'] : [],
    },

    react: {
      useSuspense: false,
    },
  });

/**
 * Loads the translation chunk for `language` if it is not bundled yet.
 * Resolves immediately for French or an already loaded locale.
 */
export async function ensureLanguageLoaded(language: string | null | undefined): Promise<void> {
  const code = supportedLanguageCode(language);
  if (!code || code === 'fr' || i18n.hasResourceBundle(code, 'translation')) return;
  const mod = await lazyLocales[code]();
  i18n.addResourceBundle(code, 'translation', mod.default, true, true);
}

/** Resolves once the initially detected language is ready (awaited before first render). */
export const i18nReady: Promise<void> = ensureLanguageLoaded(i18n.resolvedLanguage ?? i18n.language).catch(
  (error: unknown) => {
    console.error('Failed to load translations:', error);
  },
);

syncHtmlLang(i18n.resolvedLanguage ?? i18n.language);
i18n.on('languageChanged', (language) => {
  syncHtmlLang(language);
  const code = supportedLanguageCode(language);
  if (code && code !== 'fr' && !i18n.hasResourceBundle(code, 'translation')) {
    // Switch again once the chunk is in, so react-i18next re-renders with real strings.
    void ensureLanguageLoaded(code)
      .then(() => {
        if (supportedLanguageCode(i18n.language) === code) void i18n.changeLanguage(code);
      })
      .catch((error: unknown) => console.error('Failed to load translations:', error));
  }
});

export default i18n;
