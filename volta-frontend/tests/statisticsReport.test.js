import test from 'node:test';
import assert from 'node:assert/strict';
import { expandStatisticsReport } from '../src/utils/statisticsReport.js';

test('raportul compact redevine liste de obiecte cu titlul testului', () => {
	const report = expandStatisticsReport({
		courses: [{ id: 1 }],
		enrollments: { columns: ['user_id', 'course_id'], rows: [[7, 1]] },
		test_results: { columns: ['kind', 'test_id', 'passed'], rows: [['test', 3, true], ['exam', 3, false]] },
		test_titles: { 'test:3': 'Test', 'exam:3': 'Examen' },
	});
	assert.deepEqual(report.enrollments, [{ user_id: 7, course_id: 1 }]);
	assert.deepEqual(report.test_results, [
		{ kind: 'test', test_id: 3, passed: true, test_title: 'Test' },
		{ kind: 'exam', test_id: 3, passed: false, test_title: 'Examen' },
	]);
	assert.deepEqual(report.courses, [{ id: 1 }]);
});

test('raportul în forma veche trece neschimbat', () => {
	const old = { enrollments: [{ user_id: 1 }], test_results: [] };
	assert.equal(expandStatisticsReport(old), old);
});
