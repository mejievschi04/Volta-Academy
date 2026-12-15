import test from 'node:test';
import assert from 'node:assert/strict';
import { conversationTargets, editActions } from '../src/utils/voltActions.js';
import { mapVoltTestQuestions, mergeTestEdit } from '../src/utils/voltTestDraft.js';

const noPage = { page: 'other', courseId: null, testId: null, mapId: null };
const withCards = (...cards) => conversationTargets(cards.map((card) => ({ role: 'assistant', card })));

test('Volt: fără nimic deschis sau creat nu există acțiuni de modificare', () => {
	assert.deepEqual(editActions(noPage, withCards()), []);
});

test('Volt: ce ai creat în conversație se modifică printr-o acțiune care îl numește', () => {
	const targets = withCards(
		{ type: 'course', state: 'saved', id: 7, plan: { title: 'Siguranța' } },
		{ type: 'test', state: 'pending', id: null, title: 'Triaj' },
	);
	const actions = editActions(noPage, targets);
	assert.deepEqual(actions.map((action) => action.label), ['Modifică „Siguranța”', 'Modifică „Triaj”']);
	assert.equal(actions[1].target.card.title, 'Triaj');
});

test('Volt: pagina deschisă și conversația apar separat, iar ciorna pentru aceeași țintă se continuă', () => {
	const onTest = { ...noPage, page: 'test_builder', testId: 9 };
	const other = editActions(onTest, withCards({ type: 'test', state: 'saved', id: 5, title: 'Triaj' }));
	assert.deepEqual(other.map((action) => action.id), ['edit_test:page', 'edit_test:chat']);
	assert.deepEqual(other[0].target, { id: 9 });

	const same = editActions(onTest, withCards({ type: 'test', state: 'pending', id: 9, title: 'Deschis' }));
	assert.deepEqual(same.map((action) => action.id), ['edit_test:page']);
	assert.equal(same[0].target.card.state, 'pending');
});

test('Volt: ciornele la care s-a renunțat nu mai au acțiune de modificare', () => {
	assert.deepEqual(editActions(noPage, withCards({ type: 'test', state: 'dismissed', id: 5, title: 'Triaj' })), []);
});

const current = [
	{ id: 1, type: 'multiple_choice', content: 'A?', points: 5, metadata: { image: 'x' }, answers: [{ text: 'da', is_correct: true }, { text: 'nu', is_correct: false }] },
	{ id: 2, type: 'open_text', content: 'B?', points: 3, answers: [] },
];
const fresh = { question: 'C?', options: ['x', 'y'], correct_answer: 1 };

test('Volt: adăugarea de întrebări le păstrează pe cele existente', () => {
	for (const proposal of [{ mode: 'add', questions: [fresh] }, { questions: [fresh] }]) {
		const { questions, removed } = mergeTestEdit(current, proposal);
		assert.deepEqual(questions.map((q) => q.content), ['A?', 'B?', 'C?']);
		assert.equal(questions[0].id, 1);
		assert.equal(removed, 0);
	}
});

test('Volt: la rescriere se păstrează id-ul, punctajul și imaginea, iar ștergerile se numără', () => {
	const { questions, removed } = mergeTestEdit(current, { mode: 'replace', questions: [{ id: 1, question: 'A mai greu?', options: ['da', 'nu'], correct_answer: 1 }] });
	assert.equal(questions.length, 1);
	assert.equal(questions[0].id, 1);
	assert.equal(questions[0].points, 5);
	assert.deepEqual(questions[0].metadata, { image: 'x' });
	assert.equal(questions[0].content, 'A mai greu?');
	assert.equal(questions[0].answers[1].is_correct, true);
	assert.equal(removed, 1);
});

test('Volt: răspunsul corect vine fie ca index, fie marcat pe variante', () => {
	const [byIndex, byFlag] = mapVoltTestQuestions([
		fresh,
		{ question: 'D?', options: [{ text: 'x', is_correct: false }, { text: 'y', is_correct: true }], correct_answer: null },
	]);
	assert.deepEqual(byIndex.answers.map((a) => a.is_correct), [false, true]);
	assert.deepEqual(byFlag.answers.map((a) => a.is_correct), [false, true]);
});
