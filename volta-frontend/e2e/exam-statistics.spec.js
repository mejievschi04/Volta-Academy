import { test, expect } from '@playwright/test';
import { login, ADMIN_EMAIL } from './helpers.js';

const at = '2026-12-10T10:00:00Z';
const row = (id, name, percentage) => ({
	id, attempt_number: 1, score: percentage / 10, total_points: 10, percentage, passed: percentage >= 70, completed_at: at,
	needs_manual_review: false, status: 'completed', allowed_attempts: 1, user: { id, name, email: `${id}@e2e.test`, teams: ['Vânzări'] },
});

/** Datele examenului sunt simulate; calculele de pe server sunt verificate în ExamStatisticsReportTest. */
async function mockExam(page, asked) {
	const team = { id: 5, name: 'Vânzări' };
	const students = [901, 902, 903].map((id) => ({ id, name: `Elev ${id}`, email: `${id}@e2e.test`, teams: [team], created_at: at }));
	await page.route('**/api/admin/statistics/course-test-detail*', (route) => route.fulfill({ json: {
		courses: [], students, teams: [team], enrollments: [], course_tests: [], meta: {},
		test_results: [[901, 90], [902, 40]].map(([id, percentage]) => ({
			kind: 'exam', user_id: id, test_id: 77, test_title: 'Examen final de probă', passed: percentage >= 70, percentage, completed_at: at, attempt_number: 1, needs_manual_review: false,
		})),
	} }));
	await page.route('**/api/admin/exams/77/statistics*', (route) => {
		asked.push(new URL(route.request().url()).searchParams.toString());
		return route.fulfill({ json: { summary: { attempts_count: 2, unique_students: 2, pass_count: 1, fail_count: 1, pending_review_count: 0, average_percentage: 65, high_percentage: 90, low_percentage: 40, average_score: 6.5, passing_score: 70 } } });
	});
	await page.route('**/api/admin/exams/77/results*', (route) => route.fulfill({ json: [row(901, 'Elev 901', 90), row(902, 'Elev 902', 40)] }));
	await page.route('**/api/admin/exams/77/question-analytics*', (route) => route.fulfill({ json: [{
		question_id: 1, question_text: 'Cea mai grea întrebare', question_type: 'single_choice', points: 2, presented_count: 2, answered_count: 2, skipped_count: 0,
		correct_count: 1, correct_rate: 50, difficulty_index: 0.5, average_points_earned: 1,
		option_stats: [{ index: 0, text: 'Corect', count: 1, percentage: 50, is_correct: true }, { index: 1, text: 'Greșit', count: 1, percentage: 50, is_correct: false }],
	}] }));
}

test('un examen din Statistică deschide același raport ca un test', async ({ page }) => {
	const asked = [];
	await login(page, ADMIN_EMAIL);
	await mockExam(page, asked);
	await page.goto('/admin/statistics');
	await page.getByRole('button', { name: /^Examene/ }).click();
	await page.getByLabel('Dată început').fill('2026-12-01');
	const examRow = page.getByRole('button', { name: /Examen final de probă/ });
	await expect(examRow.locator('td').nth(2)).toHaveText('1');
	await examRow.click();

	await expect(page.locator('.test-stats__kpis')).toContainText('50%');
	await expect(page.locator('.test-stats__insights')).toContainText('Cea mai grea întrebare');
	// graficele se desenează cu animație: așteptăm feliile și cele două coloane (40% și 90%)
	await expect(page.locator('.recharts-pie-sector')).toHaveCount(2);
	await expect.poll(() => page.locator('.recharts-bar-rectangle path').evaluateAll((bars) => bars.filter((bar) => bar.getBoundingClientRect().height > 20).length)).toBe(2);
	expect(asked.at(-1)).toContain('date_from=2026-12-01');

	await page.getByLabel('Filtrează statistica examenului după echipă').selectOption('5');
	await expect.poll(() => asked.at(-1)).toContain('team_id=5');

	await page.getByRole('tab', { name: 'Analiză întrebări' }).click();
	await expect(page.locator('.test-stats__option')).toHaveCount(2);
	await page.getByRole('tab', { name: 'Utilizatori' }).click();
	await expect(page.locator('.admin-test-result-card')).toHaveCount(2);

	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Exportă Excel' }).click();
	expect((await download).suggestedFilename()).toContain('examen-final');
	await page.getByRole('button', { name: 'Înapoi la examene' }).click();
	await expect(examRow).toBeVisible();
});
