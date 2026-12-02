// Mesajele din chat: „text” (simplu, ca toate mesajele vechi) sau „html” (doar bold, cursiv, subliniat).
// Backendul curăță HTML-ul; aici doar îl transformăm pentru afișare, previzualizare și editare.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };

function decodeEntities(text) {
	return text.replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (match, code) => {
		const key = code.toLowerCase();
		if (ENTITIES[key] !== undefined) return ENTITIES[key];
		if (key.startsWith('#x')) return String.fromCodePoint(parseInt(key.slice(2), 16));
		if (key.startsWith('#')) return String.fromCodePoint(parseInt(key.slice(1), 10));
		return match;
	});
}

export function escapeHtml(text) {
	return String(text ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

/** Textul simplu al unui mesaj (pentru lista de conversații și comparații). */
export function messagePlainText(content, format) {
	const value = String(content ?? '');
	if (format !== 'html') return value.trim();
	const withBreaks = value.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>\s*<p[^>]*>/gi, '\n');
	return decodeEntities(withBreaks.replace(/<[^>]*>/g, '')).trim();
}

/** HTML pentru editor dintr-un mesaj existent (text simplu → paragraf cu rânduri). */
export function messageToEditorHtml(content, format) {
	if (format === 'html') return String(content ?? '');
	const text = String(content ?? '');
	if (!text) return '';
	return `<p>${escapeHtml(text).replace(/\n/g, '<br>')}</p>`;
}

/** True dacă HTML-ul din editor folosește bold / cursiv / subliniat. */
export function hasInlineFormatting(html) {
	return /<(strong|em|u)\b/i.test(String(html ?? ''));
}
