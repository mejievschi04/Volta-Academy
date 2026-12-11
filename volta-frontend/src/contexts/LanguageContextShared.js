import { createContext, useCallback, useContext } from 'react';
import { translate } from '../i18n/translate.js';
import { dateLocale as dateLocaleFor } from '../i18n/languageStore.js';

export const LanguageContext = createContext(null);

export function useLanguage() {
	const context = useContext(LanguageContext);
	if (!context) {
		throw new Error('useLanguage must be used within LanguageProvider');
	}
	return context;
}

export function useT() {
	const { lang } = useLanguage();
	return useCallback((text, vars) => translate(text, vars, lang), [lang]);
}

export function useDateLocale() {
	const { lang } = useLanguage();
	return dateLocaleFor(lang);
}
