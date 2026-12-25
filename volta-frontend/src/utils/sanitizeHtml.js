import DOMPurify from 'dompurify';

const HTTP = /^https?:$/;
/** Fișierele noastre încorporate în lecții: PDF-uri din storage și adresele builderului. */
const OWN_FRAME_PATH = /\.pdf$|\/builder-media\/\d+\/\d+$|\/builder\/media\/\d+\/file$/i;

/** Întoarce adresa doar dacă poate fi deschisă fără să ruleze cod (fără javascript:, data: etc.). */
export function safeUrl(value) {
	const raw = String(value ?? '').trim();
	if (!raw) return '';
	try {
		const url = new URL(raw, window.location.href);
		return HTTP.test(url.protocol) || ['mailto:', 'tel:', 'blob:'].includes(url.protocol) ? raw : '';
	} catch {
		return '';
	}
}

/** Playere externe (alt domeniu, deci izolate de browser) sau PDF-urile noastre. */
export function safeFrameUrl(value) {
	const raw = safeUrl(value);
	if (!raw) return '';
	const url = new URL(raw, window.location.href);
	if (!HTTP.test(url.protocol)) return '';
	return url.host !== window.location.host || OWN_FRAME_PATH.test(url.pathname) ? raw : '';
}

if (DOMPurify.isSupported) {
	DOMPurify.addHook('afterSanitizeAttributes', (node) => {
		if (node.tagName === 'IFRAME' && !safeFrameUrl(node.getAttribute('src'))) {
			node.remove();
		}
		if (node.tagName === 'A' && node.getAttribute('target') === '_blank') {
			node.setAttribute('rel', 'noopener noreferrer');
		}
	});
}

/** Curăță HTML-ul scris în editor înainte să ajungă în pagină; păstrează stilurile, video-urile și PDF-urile. */
export function sanitizeHtml(html) {
	if (!html || typeof html !== 'string') return '';
	if (!DOMPurify.isSupported) return html; // fără browser (teste Node) nu se afișează nimic
	return DOMPurify.sanitize(html, {
		USE_PROFILES: { html: true },
		ADD_TAGS: ['iframe'],
		ADD_ATTR: ['target', 'allow', 'allowfullscreen', 'frameborder', 'scrolling', 'referrerpolicy', 'contenteditable'],
		FORBID_TAGS: ['style', 'form'],
	});
}

/** Textul din HTML. Documentul creat aici e inert: nu încarcă imagini și nu rulează handlere, spre deosebire de innerHTML. */
export function htmlToText(html) {
	if (typeof DOMParser === 'undefined') return String(html ?? '').replace(/<[^>]*>/g, ''); // teste Node
	return new DOMParser().parseFromString(String(html ?? ''), 'text/html').body.textContent || '';
}
