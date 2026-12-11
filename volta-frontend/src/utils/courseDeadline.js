import { dateLocale } from '../i18n/languageStore.js';
import { t } from '../i18n/translate.js';

export function courseDeadlineInputValue(value) {
	if (!value) return '';
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return '';
	const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
	return local.toISOString().slice(0, 16);
}

export function courseDeadlineLabel(course, { completed = false, now = Date.now() } = {}) {
	if (!course?.deadline_at) return '';
	const deadline = new Date(course.deadline_at);
	if (Number.isNaN(deadline.getTime())) return '';
	const isComplete = completed || Boolean(course.completed_at) || course.status === 'completed';
	const label = !isComplete && deadline.getTime() < now ? t('Termen depășit') : t('Termen-limită');
	const formatted = new Intl.DateTimeFormat(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(deadline);
	return `${label} · ${formatted}`;
}
