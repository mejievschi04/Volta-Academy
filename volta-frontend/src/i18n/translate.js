import { getLanguage } from './languageStore.js';
import { ru } from './ru.js';

export function translate(text, vars, lang = getLanguage()) {
	if (text == null || text === '') return text ?? '';
	const source = String(text);
	const template = lang === 'ru' ? (ru[source] ?? source) : source;
	if (!vars) return template;
	return template.replace(/\{(\w+)\}/g, (_, key) => (vars[key] == null ? '' : String(vars[key])));
}

export const t = translate;
