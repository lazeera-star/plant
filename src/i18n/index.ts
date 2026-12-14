import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import type { SupportedLanguage } from '../types';
import en from './locales/en';
import hi from './locales/hi';

export interface LanguageMetadata {
  code: SupportedLanguage;
  nativeName: string;
  englishName: string;
  dir: 'ltr' | 'rtl';
  speechLocale: string;
}

export const SUPPORTED_LANGUAGES: LanguageMetadata[] = [
  { code: 'en', nativeName: 'English', englishName: 'English', dir: 'ltr', speechLocale: 'en-IN' },
  { code: 'hi', nativeName: 'हिन्दी', englishName: 'Hindi', dir: 'ltr', speechLocale: 'hi-IN' },
];

export function getLanguageMeta(code: string): LanguageMetadata {
  return SUPPORTED_LANGUAGES.find((l) => l.code === code) || SUPPORTED_LANGUAGES[0];
}

export function applyDocumentLanguage(code: SupportedLanguage): void {
  const meta = getLanguageMeta(code);
  if (typeof document !== 'undefined') {
    document.documentElement.lang = meta.code;
    document.documentElement.dir = meta.dir;
  }
}

void i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    hi: { translation: hi },
  },
  lng: 'en',
  fallbackLng: 'en',
  interpolation: {
    escapeValue: false,
  },
});

export default i18n;
