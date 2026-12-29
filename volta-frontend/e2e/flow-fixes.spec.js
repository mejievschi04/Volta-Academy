import { test, expect } from '@playwright/test';
import { login, studentEmail, ADMIN_EMAIL } from './helpers.js';

const shot = (page, info, name) => page.screenshot({ path: info.outputPath(`${name}.png`) });

/** Cerere ca utilizatorul autentificat în pagină. */
const api = (page, method, path, body) => page.evaluate(async ([m, p, b]) => {
	const token = decodeURIComponent((document.cookie.match(/XSRF-TOKEN=([^;]+)/) || [])[1] || '');
	const r = await fetch(`/api${p}`, {
		method: m, credentials: 'include',
		headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-XSRF-TOKEN': token },
		body: b ? JSON.stringify(b) : undefined,
	});
	return { status: r.status, body: await r.json().catch(() => null) };
}, [method, path, body]);

test('un examen nou păstrează pragul de 70% și nu se publică fără întrebări', async ({ page }, info) => {
	await login(page, ADMIN_EMAIL);
	const title = `Examen prag ${info.project.name}`;
	await page.goto('/admin/content?tab=exams');
	await page.getByRole('button', { name: /Creează examen|Examen nou/ }).first().click();
	const dialog = page.getByRole('dialog');
	await dialog.getByRole('textbox').first().fill(title);
	await dialog.getByRole('button', { name: /Creează|Continuă/ }).click();
	await expect(page.getByRole('heading', { name: title })).toBeVisible();
	await page.getByRole('button', { name: 'Salvează', exact: true }).click();
	await expect(page.getByText('Examen salvat cu succes.')).toBeVisible();

	const list = await api(page, 'GET', '/admin/exams?per_page=100');
	const exam = (list.body.data || list.body).find((e) => e.title === title);
	expect(Number(exam.passing_score)).toBe(70);

	await page.locator('.admin-exams-builder-actions').getByRole('switch').or(page.locator('.va-publish-switch')).first().click();
	await expect(page.getByText('Examenul nu poate fi publicat fără întrebări. Alege cel puțin o întrebare.')).toBeVisible();
	await shot(page, info, 'examen');
});

test('eroarea dintr-o fereastră apare deasupra ei, iar editorul din Bibliotecă are meniul de admin', async ({ page }, info) => {
	await login(page, ADMIN_EMAIL);
	await page.goto('/library/compose');
	const nav = page.locator('.modern-nav-group-label, [class*="modern-nav"]').first();
	await expect(nav).toBeAttached();
	await page.waitForLoadState('networkidle');
	await shot(page, info, 'compose');

	const layers = await page.evaluate(() => Number(getComputedStyle(document.querySelector('.toast-container')).zIndex));
	expect(layers).toBeGreaterThan(9999);
});

test('săgețile de la ordonare se văd, iar testul verificat manual se confirmă', async ({ page, browser }, info) => {
	await login(page, ADMIN_EMAIL);
	const made = await api(page, 'POST', '/admin/tests', {
		title: `Ordonare ${info.project.name}`, type: 'graded', max_attempts: 1, passing_score: 50, requires_manual_verification: true, question_source: 'direct',
		questions: [{ type: 'ordering', content: 'Pune în ordine', points: 1, answers: [{ text: 'Unu', order: 0 }, { text: 'Doi', order: 1 }] }],
	});
	expect(made.status, JSON.stringify(made.body)).toBeLessThan(300);
	const id = (made.body.test || made.body).id;
	expect((await api(page, 'POST', `/admin/tests/${id}/publish`)).status).toBe(200);

	const student = await browser.newPage();
	await login(student, studentEmail(info));
	// kind: testele și examenele au id-uri separate, care se pot suprapune
	const direct = await api(student, 'GET', `/exams/${id}?kind=test&start=1`);
	expect(direct.status).toBe(200);
	await student.goto(`/exams/${id}?kind=test`);
	const start = student.getByRole('button', { name: 'Începe testul' });
	await expect(start.or(student.locator('.student-exam-order-move').first())).toBeVisible();
	if (await start.isVisible()) await start.click();
	const icon = student.locator('.student-exam-order-move svg').first();
	await expect(icon).toBeVisible();
	expect((await icon.boundingBox()).width).toBeGreaterThanOrEqual(16);
	await shot(student, info, 'ordonare');
	const qid = (direct.body.exam || direct.body).questions[0].id;
	const sent = await api(student, 'POST', `/exams/${id}/submit?kind=test`, { answers: { [qid]: [0, 1] } });
	expect(sent.body.result.status).toBe('pending_review');

	await page.goto('/admin/content?tab=manual-review&kind=tests');
	await page.locator('li', { hasText: `Ordonare ${info.project.name}` }).getByRole('button', { name: 'Verifică' }).click();
	await expect(page.getByRole('dialog')).toContainText('Scor automat');
	await shot(page, info, 'confirmare');
	await page.getByRole('button', { name: 'Confirmă rezultatul' }).click();
	await expect(page.getByText('Verificarea a fost salvată.')).toBeVisible();
	await student.close();
});
