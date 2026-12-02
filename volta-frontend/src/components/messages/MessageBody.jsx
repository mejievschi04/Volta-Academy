import React, { useMemo } from 'react';

const ALLOWED = new Set(['P', 'BR', 'STRONG', 'EM', 'U']);

/** Păstrează doar paragrafe, rânduri noi, bold, cursiv, subliniat — fără atribute. */
function sanitizeMessageHtml(html) {
	if (typeof DOMParser === 'undefined') return '';
	const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
	const clean = (node) => {
		[...node.childNodes].forEach((child) => {
			if (child.nodeType === Node.TEXT_NODE) return;
			if (child.nodeType !== Node.ELEMENT_NODE || ['SCRIPT', 'STYLE', 'TEMPLATE'].includes(child.tagName)) {
				child.remove();
				return;
			}
			clean(child);
			if (ALLOWED.has(child.tagName)) {
				[...child.attributes].forEach((attr) => child.removeAttribute(attr.name));
			} else {
				child.replaceWith(...child.childNodes);
			}
		});
	};
	clean(doc.body);
	return doc.body.innerHTML;
}

export default function MessageBody({ content, format }) {
	const html = useMemo(() => (format === 'html' ? sanitizeMessageHtml(String(content ?? '')) : null), [content, format]);
	if (html !== null) {
		return <div className="messages-message-text messages-message-text--rich" dangerouslySetInnerHTML={{ __html: html }} />;
	}
	return <p>{content || ''}</p>;
}
