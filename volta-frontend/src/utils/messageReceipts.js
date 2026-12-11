import { dateLocale } from '../i18n/languageStore.js';
import { t } from '../i18n/translate.js';

// Confirmări de citire în chat (ca pe Viber): ✓ trimis, ✓✓ văzut.

const pad = (n) => String(n).padStart(2, '0');

/** „azi la 14:32”, „ieri la 09:05”, „3 dec. la 18:00” (anul apare doar dacă nu e cel curent). */
export function formatSeenTime(iso, now = new Date()) {
	if (!iso) return '';
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return '';
	const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
	const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
	const days = Math.round((startOfDay(now) - startOfDay(date)) / 86400000);
	if (days === 0) return t('azi la {time}', { time });
	if (days === 1) return t('ieri la {time}', { time });
	const day = date.toLocaleDateString(dateLocale(), {
		day: 'numeric',
		month: 'short',
		...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}),
	});
	return t('{day} la {time}', { day, time });
}

/** Textul de lângă bife: „Văzut azi la 14:32” / „Văzut de 2 din 5” / „Trimis”. */
export function receiptLabel(receipt, isGroup, now = new Date()) {
	const seen = receipt?.seen_count ?? 0;
	const total = receipt?.recipients_count ?? 0;
	if (seen <= 0) return t('Trimis');
	if (!isGroup) return receipt?.seen_at ? t('Văzut {when}', { when: formatSeenTime(receipt.seen_at, now) }) : t('Văzut');
	if (seen >= total) return t('Văzut de toți');
	return t('Văzut de {seen} din {total}', { seen, total });
}

/** Cheie scurtă ca să știm dacă s-a schimbat cine a văzut. */
export function receiptSignature(receipt) {
	if (!receipt) return '';
	return `${receipt.seen_count ?? 0}/${receipt.recipients_count ?? 0}@${receipt.seen_at ?? ''}`;
}
