import { test, expect } from '@playwright/test';
import { login, studentEmail, ADMIN_EMAIL } from './helpers.js';

const bell = (page) => page.getByRole('button', { name: 'Deschide notificările' }).first();
const badge = (page) => page.locator('.admin-topnav-notification-badge').first();
const NOTE = { id: 9001, type: 'course_completed', title: 'Curs finalizat de probă', description: 'Un cursant a finalizat un curs.', action_url: null, severity: 'info', read_at: null, created_at: '2026-12-01T10:00:00Z', stored: true };

/** Notificările vin dintr-un server simulat, ca testele celorlalte pagini să-și păstreze notificarea din seeder. */
async function mockInbox(page) {
	const inbox = { unread: [NOTE], failRead: false };
	await page.route('**/api/badges', (route) => route.fulfill({ json: { notifications: inbox.unread.length, messages: 0, pending_reviews: 0 } }));
	await page.route('**/api/notifications?*', (route) => route.fulfill({ json: { data: inbox.unread } }));
	const read = (route) => {
		if (inbox.failRead) return route.fulfill({ status: 500, json: { message: 'eroare' } });
		inbox.unread = [];
		return route.fulfill({ json: { message: 'ok' } });
	};
	await page.route('**/api/notifications/mark-all-read', read);
	await page.route('**/api/notifications/*/read', read);
	return inbox;
}

test('clopoțelul adminului merge și pe Mesagerie, Bibliotecă și Ghiduri', async ({ page }) => {
	await login(page, ADMIN_EMAIL);
	await mockInbox(page);
	for (const url of ['/messages', '/library', '/guides']) {
		await page.goto(url);
		await expect(badge(page)).toHaveText('1');
		await bell(page).click();
		await expect(page.locator('.va-notif-drawer-body')).toContainText(NOTE.title);
	}
});

test('numărul de pe clopoțel dispare imediat după citire', async ({ page }) => {
	await login(page, ADMIN_EMAIL);
	await mockInbox(page);
	await page.goto('/admin');
	await expect(badge(page)).toHaveText('1');
	await bell(page).click();
	await page.getByRole('button', { name: 'Marchează toate ca citite' }).click();
	await expect(page.locator('.va-notif-drawer-historic-item')).toContainText(NOTE.title);
	await page.locator('.va-notif-drawer-close').click();
	await expect(badge(page)).toHaveCount(0, { timeout: 2000 });
});

test('dacă serverul nu confirmă citirea, notificarea rămâne la Primite', async ({ page }) => {
	await login(page, ADMIN_EMAIL);
	const inbox = await mockInbox(page);
	inbox.failRead = true;
	await page.goto('/admin');
	await bell(page).click();
	await page.locator('.va-notif-drawer-row--action').click();
	await page.getByRole('tab', { name: /Primite/ }).click();
	await expect(page.locator('.va-notif-drawer-row--action')).toContainText(NOTE.title);
	await expect(badge(page)).toHaveText('1');
});

test('istoricul notificărilor nu se vede din alt cont, pe același browser', async ({ page }, info) => {
	await login(page, studentEmail(info));
	await mockInbox(page);
	await page.goto('/courses');
	await bell(page).click();
	await page.getByRole('button', { name: 'Marchează toate ca citite' }).click();
	await expect(page.locator('.va-notif-drawer-historic-item')).toHaveCount(1);

	await page.context().clearCookies();
	await login(page, `access-${info.project.name}@e2e.test`);
	// contul nou are ecranul obligatoriu de feedback peste pagină, deci verificăm datele, nu panoul
	const visible = await page.evaluate(async () => {
		const me = await (await fetch('/api/auth/me', { credentials: 'include', headers: { Accept: 'application/json' } })).json();
		const id = me.user?.id ?? me.id;
		return { own: localStorage.getItem(`va_notif_inbox_student_${id}`), shared: localStorage.getItem('va_notif_inbox_student') };
	});
	expect(visible).toEqual({ own: null, shared: null });
});
