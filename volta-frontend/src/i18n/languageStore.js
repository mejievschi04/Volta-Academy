export const LANGUAGE_STORAGE_KEY = 'volta-ui-language';

let language = readStoredLanguage();

const listeners = new Set();

function readStoredLanguage() {
	try {
		const stored = localStorage.getItem(LANGUAGE_STORAGE_KEY);
		if (stored === 'ru' || stored === 'ro') return stored;
	} catch {
		/* ignore */
	}
	return 'ro';
}

function applyDocumentLanguage(lang) {
	if (typeof document === 'undefined') return;
	document.documentElement.lang = lang === 'ru' ? 'ru' : 'ro';
}

applyDocumentLanguage(language);

export function getLanguage() {
	return language;
}

export function dateLocale(lang = language) {
	return lang === 'ru' ? 'ru-RU' : 'ro-RO';
}

export function setLanguage(next) {
	const lang = next === 'ru' ? 'ru' : 'ro';
	language = lang;
	try {
		localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
	} catch {
		/* ignore */
	}
	applyDocumentLanguage(lang);
	listeners.forEach((listener) => listener(lang));
	return lang;
}

export function subscribeLanguage(listener) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}
