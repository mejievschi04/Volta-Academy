import { test, expect } from '@playwright/test';
import { login, studentEmail, ADMIN_EMAIL } from './helpers.js';

/** Textul butoanelor vizibile nu iese din ele. */
const overflowing = (locator) => locator.evaluateAll((els) => els.filter((el) => el.offsetWidth > 0 && el.scrollWidth > el.clientWidth + 1).map((el) => el.innerText));

test('adminul vede secțiunea activă, titlul filei și butoane întregi', async ({ page }, info) => {
	await login(page, ADMIN_EMAIL);
	await page.goto('/admin/content?tab=tests');
	await expect(page).toHaveTitle('Teste · Volta Academy');
	const actions = page.locator('.admin-content-card__action');
	await expect(actions.first()).toBeVisible();
	expect(await overflowing(actions)).toEqual([]);
	await expect(page.locator('.modern-nav-group-label')).toHaveClass(/is-active/);

	await page.goto('/admin/content');
	await expect(page).toHaveTitle('Mape · Volta Academy');
	const search = page.getByPlaceholder('Caută mape...');
	await expect(search).toBeVisible();
	expect(await search.evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft))).toBeGreaterThanOrEqual(36);

	await page.goto('/admin/users');
	await expect(page).toHaveTitle('Utilizatori · Volta Academy');
	await expect(page.locator('.admin-users-role-badge').first()).toBeVisible();
	const badgeFits = await page.locator('.admin-users-role-badge').first().evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
	expect(badgeFits).toBe(true);

	const courses = await page.evaluate(async () => (await fetch('/api/admin/courses?per_page=50', { credentials: 'include', headers: { Accept: 'application/json' } })).json());
	const courseId = (courses.data || courses).find((c) => c.title === 'Curs E2E').id;
	await page.goto(`/admin/courses/${courseId}`);
	const label = page.locator('.admin-course-overview-action-btn.va-btn-danger span');
	await expect(label).toBeVisible();
	expect(await label.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(255, 255, 255)');

	const users = await page.evaluate(async () => (await fetch('/api/admin/users?per_page=50', { credentials: 'include', headers: { Accept: 'application/json' } })).json());
	await page.goto(`/admin/users/${users.data.find((u) => u.name === `Cursant E2E ${info.project.name}`).id}/profile`);
	const cardActions = page.locator('.va-up-card-actions > *');
	await expect(cardActions.first()).toBeVisible();
	expect(await overflowing(cardActions)).toEqual([]);
	// butoanele stau sub titlu, nu îl strivesc
	const titleBox = await page.locator('.va-up-card-title').first().boundingBox();
	const actionBox = await cardActions.first().boundingBox();
	expect(actionBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height);
});

test('editorul de lecții și lecția respectă tema întunecată', async ({ page }) => {
	await login(page, ADMIN_EMAIL);
	await page.evaluate(() => localStorage.setItem('volta-ui-theme', 'dark'));
	const courses = await page.evaluate(async () => (await fetch('/api/admin/courses?per_page=50', { credentials: 'include', headers: { Accept: 'application/json' } })).json());
	const courseId = (courses.data || courses).find((c) => c.title === 'Curs E2E').id;
	await page.goto(`/admin/courses/${courseId}/builder`);
	const block = page.locator('.lesson-tiptap .ProseMirror > p').first();
	await expect(block).toBeVisible();
	expect(await page.locator('.admin-course-builder-workspace-clean').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(30, 41, 59)');
	expect(await block.evaluate((el) => getComputedStyle(el).filter)).toContain('invert(1)');
});

test('cursantul vede titlul filei și textele în rusă', async ({ page }, info) => {
	await login(page, studentEmail(info));
	await page.evaluate(() => { localStorage.setItem('volta-ui-theme', 'dark'); localStorage.setItem('volta-ui-language', 'ru'); });
	await page.goto('/courses/1');
	await expect(page.locator('.lessons-page-lesson-eyebrow')).toBeVisible();
	await expect(page).toHaveTitle('Уроки · Volta Academy');
	await expect(page.locator('.lesson-pull-refresh')).not.toContainText('Trage');
});

test('pe telefon, fila selectată de la Teste se poate citi în ambele teme', async ({ page }, testInfo) => {
	test.skip(testInfo.project.name !== 'mobile', 'filele apar doar pe telefon');
	await login(page, studentEmail(testInfo));
	for (const theme of ['light', 'dark']) {
		await page.evaluate((value) => localStorage.setItem('volta-ui-theme', value), theme);
		await page.goto('/monthly-tests');
		const colors = await page.locator('.tests-section-tab.is-active').evaluate((tab) => {
			const style = getComputedStyle(tab);
			return [style.color, style.backgroundColor];
		});
		expect(colors[0]).not.toBe(colors[1]);
	}
});
