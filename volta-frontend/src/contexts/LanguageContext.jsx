import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { LanguageContext } from './LanguageContextShared.js';
import { getLanguage, setLanguage, subscribeLanguage } from '../i18n/languageStore.js';

export function LanguageProvider({ children }) {
	const [lang, setLangState] = useState(getLanguage);

	useEffect(() => subscribeLanguage(setLangState), []);

	const setLang = useCallback((next) => {
		setLangState(setLanguage(next));
	}, []);

	const value = useMemo(() => ({ lang, setLang }), [lang, setLang]);

	return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}
