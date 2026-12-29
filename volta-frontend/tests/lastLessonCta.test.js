import test from 'node:test';
import assert from 'node:assert/strict';
import { lastLessonCta } from '../src/utils/lastLessonCta.js';

test('butonul de la ultima lecție spune ce urmează', () => {
	assert.equal(lastLessonCta(null), 'Urmează testul');
	assert.equal(lastLessonCta({ next_exam: { id: 1, can_take: true } }), 'Urmează testul');
	assert.equal(lastLessonCta({ next_exam: { id: 1, can_take: false } }), 'Vezi rezultatul');
	// lecția încă neterminată: testul e blocat, deci nu apare în next_exam
	assert.equal(lastLessonCta({ next_exam: null, course_level_tests: [{ passed: false }] }), 'Urmează testul');
	assert.equal(lastLessonCta({ next_exam: null, modules: [{ lessons: [{ tests: [{ passed: true }] }] }] }), 'Finalizează cursul');
	assert.equal(lastLessonCta({ next_exam: null }), 'Finalizează cursul');
});
