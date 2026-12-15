/** Acțiunile lui Volt. Alegi una înainte să scrii, ca Volt să nu ghicească din text ce vrei. */
export const CREATE_ACTIONS = [
	{ id: 'ask', label: 'Întreabă Volt', placeholder: 'Întreabă despre cursuri, cursanți sau rezultate' },
	{ id: 'course', label: 'Creează curs', placeholder: 'Despre ce este cursul? Scrie tema sau atașează un document.' },
	{ id: 'test', label: 'Creează test', placeholder: 'Descrie testul: subiect, nivel, câte întrebări' },
	{ id: 'map', label: 'Creează mapă', placeholder: 'Descrie mapa și ce cursuri intră în ea' },
	{ id: 'report', label: 'Raport Excel', placeholder: 'Ce date vrei? Ex: rata de finalizare pe cursuri, luna aceasta' },
	{ id: 'guides', label: 'Întreabă ghidurile', placeholder: 'Întreabă despre documentele încărcate în Ghiduri' },
];

const KINDS = {
	course: { page: 'courseId', open: 'Modifică cursul deschis', fallback: 'Modifică cursul din conversație', placeholder: 'Ce schimbăm în curs? Ex: adaugă o lecție despre…' },
	test: { page: 'testId', open: 'Modifică testul deschis', fallback: 'Modifică testul din conversație', placeholder: 'Ce schimbăm în test? Ex: mai adaugă 2 întrebări' },
	map: { page: 'mapId', open: 'Modifică mapa deschisă', fallback: 'Modifică mapa din conversație', placeholder: 'Ce schimbăm în mapă?' },
};

/**
 * Ce s-a lucrat în conversație, din cardurile ei: cea mai recentă ciornă de fiecare fel.
 * Cardurile la care s-a renunțat sau care au fost înlocuite nu mai contează.
 */
export function conversationTargets(messages) {
	const targets = { course: null, test: null, map: null };
	const courseTitles = {};
	messages.forEach((message, index) => {
		const card = message.card;
		if (!card || card.state === 'dismissed' || card.state === 'replaced') return;
		if (card.type === 'course') {
			const title = card.plan?.title || card.plan?.course?.title || null;
			courseTitles[card.id] = title;
			targets.course = { id: card.id, index, card, title };
		} else if (card.type === 'plan') {
			targets.course = { id: card.id, index, card, title: courseTitles[card.id] ?? targets.course?.title ?? null };
		} else if (card.type === 'test') {
			targets.test = { id: card.id ?? null, index, card, title: card.title };
		} else if (card.type === 'map') {
			targets.map = { id: card.id ?? null, index, card, title: card.name };
		}
	});
	return targets;
}

/**
 * Acțiunile de modificare: pentru ce e deschis în pagină și pentru ce ai creat în conversație.
 * Fiecare își numește ținta, ca să știi exact ce se schimbă.
 */
export function editActions(pageContext, targets) {
	return Object.entries(KINDS).flatMap(([kind, copy]) => {
		const pageId = pageContext[copy.page] ?? null;
		const chat = targets[kind];
		const actions = [];
		if (pageId) {
			// o ciornă din conversație pentru același element se continuă, nu se pierde
			const target = chat && chat.id === pageId ? chat : { id: pageId };
			actions.push({ id: `edit_${kind}:page`, kind, label: copy.open, placeholder: copy.placeholder, target });
		}
		if (chat && (!pageId || chat.id !== pageId)) {
			actions.push({
				id: `edit_${kind}:chat`,
				kind,
				label: chat.title ? `Modifică „${chat.title}”` : copy.fallback,
				placeholder: copy.placeholder,
				target: chat,
			});
		}
		return actions;
	});
}
