/** Întrebările primite de la Volt, în forma cerută de API-ul de teste. */
export function mapVoltTestQuestions(rawQuestions, minAnswers = 2) {
	if (!Array.isArray(rawQuestions)) return [];
	return rawQuestions
		.map((q, index) => {
			const options = Array.isArray(q.options) ? q.options : (Array.isArray(q.answers) ? q.answers : []);
			const marked = options.some((option) => option && typeof option === 'object' && option.is_correct);
			const correctIndex = !marked && q.correct_answer != null && q.correct_answer !== '' ? Number(q.correct_answer) : -1;
			return {
				...(q.id ? { id: Number(q.id) } : {}),
				type: q.type || 'multiple_choice',
				content: String(q.question || q.content || ''),
				answers: options.map((option, optionIndex) => ({
					text: String(option && typeof option === 'object' ? (option.text || option.label || '') : option),
					is_correct: marked ? Boolean(option?.is_correct) : optionIndex === correctIndex,
				})),
				points: Number(q.points) || 1,
				order: index,
				explanation: q.explanation || '',
			};
		})
		.filter((q) => q.content && q.answers.length >= minAnswers);
}

/** Testul existent, pe scurt, pentru cererea către Volt. */
export function testForPrompt(test) {
	return JSON.stringify({
		title: test.title,
		description: test.description || '',
		questions: test.questions.map((question) => ({
			...(question.id ? { id: question.id } : {}),
			question: question.content,
			type: question.type,
			options: (question.answers || []).map((answer) => ({ text: answer.text, is_correct: Boolean(answer.is_correct) })),
		})),
	});
}

const sameText = (a, b) => String(a || '').trim() === String(b || '').trim();

/**
 * Unește propunerea lui Volt cu testul existent. Salvarea trimite lista completă, iar serverul șterge
 * întrebările care lipsesc din ea, deci la „adaugă” cele vechi trebuie puse la loc aici.
 */
export function mergeTestEdit(current, proposal) {
	const proposed = mapVoltTestQuestions(proposal?.questions, 0);
	const findOriginal = (question) => current.find((item) => item.id && item.id === question.id)
		|| current.find((item) => sameText(item.content, question.content));
	const adds = proposal?.mode === 'add' || (proposal?.mode !== 'replace' && !proposed.some(findOriginal));
	const isValidNew = (question) => question.answers.length >= 2;

	const questions = adds
		? [...current, ...proposed.filter((question) => isValidNew(question) && !findOriginal(question))]
		: proposed.flatMap((question) => {
			const original = findOriginal(question);
			const { id: _id, points: _points, ...changes } = question;
			if (!original) return isValidNew(question) ? [{ ...changes, points: question.points }] : [];
			return [{
				...original,
				content: changes.content,
				explanation: changes.explanation || original.explanation,
				answers: changes.answers.length ? changes.answers : original.answers,
			}];
		});

	const kept = new Set(questions.map((question) => question.id).filter(Boolean));
	return {
		questions: questions.map((question, order) => ({ ...question, order })),
		removed: current.filter((question) => question.id && !kept.has(question.id)).length,
	};
}
