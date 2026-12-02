import { test, expect } from '@playwright/test';
import { login, ADMIN_EMAIL } from './helpers.js';

/** Pornește (sau redeschide) conversația directă cu cursantul, prin API, din pagina autentificată. */
async function openDirectConversation(page, name) {
	const ok = await page.evaluate(async (studentName) => {
		const xsrf = decodeURIComponent((document.cookie.match(/XSRF-TOKEN=([^;]+)/) || [])[1] || '');
		const headers = { Accept: 'application/json', 'Content-Type': 'application/json', 'X-XSRF-TOKEN': xsrf };
		const users = await fetch(`/api/messages/available-users?q=${encodeURIComponent(studentName)}`, { headers, credentials: 'include' });
		const student = (await users.json()).data.find((u) => u.name === studentName);
		const created = await fetch('/api/messages/conversations', {
			method: 'POST',
			headers,
			credentials: 'include',
			body: JSON.stringify({ type: 'direct', participant_id: student.id }),
		});
		return created.ok;
	}, name);
	expect(ok).toBeTruthy();
}

// Autorul își poate edita mesajul din chat; mesajul rămâne marcat „editat” și după reîncărcare.
test('editează un mesaj trimis de mine', async ({ page }, testInfo) => {
	const studentName = `Cursant E2E ${testInfo.project.name}`;
	await login(page, ADMIN_EMAIL);

	await openDirectConversation(page, studentName);

	await page.goto('/messages');
	await page.locator('.messages-conversation-item', { hasText: studentName }).first().click();

	const original = `Ne vedem la ora 5 (${Date.now()})`;
	const edited = original.replace('ora 5', 'ora 6');
	await page.getByLabel('Scrie un mesaj').fill(original);
	await page.getByRole('button', { name: 'Trimite mesajul' }).click();

	const bubble = page.locator('.messages-message.own', { hasText: original });
	await expect(bubble.getByRole('button', { name: 'Editează mesajul' })).toBeAttached();
	await bubble.hover();
	const editButton = bubble.getByRole('button', { name: 'Editează mesajul' });
	// creionul trebuie să se vadă (un stil global de buton îl strivea la 0px)
	const iconWidth = await editButton.locator('svg').evaluate((el) => el.getBoundingClientRect().width);
	expect(iconWidth).toBeGreaterThan(12);
	await editButton.click();

	const input = page.getByLabel('Modifică mesajul');
	await expect(input).toHaveValue(original);
	await input.fill(edited);
	await input.press('Enter');

	const editedBubble = page.locator('.messages-message.own', { hasText: edited });
	await expect(editedBubble).toContainText('editat');
	await expect(page.getByLabel('Modifică mesajul')).toHaveCount(0);
	await testInfo.attach('mesaj-editat', { body: await page.screenshot(), contentType: 'image/png' });

	await page.reload();
	await page.locator('.messages-conversation-item', { hasText: studentName }).first().click();
	await expect(page.locator('.messages-message.own', { hasText: edited })).toContainText('editat');
});

// Shift+Enter trece pe rând nou fără să trimită; Enter trimite, iar mesajul își păstrează rândurile.
test('Shift+Enter adaugă un rând nou, Enter trimite', async ({ page }, testInfo) => {
	const studentName = `Cursant E2E ${testInfo.project.name}`;
	await login(page, ADMIN_EMAIL);
	await openDirectConversation(page, studentName);

	await page.goto('/messages');
	await page.locator('.messages-conversation-item', { hasText: studentName }).first().click();

	const stamp = Date.now();
	const input = page.getByLabel('Scrie un mesaj');
	await input.click();
	await input.pressSequentially(`Primul rând ${stamp}`);
	await input.press('Shift+Enter');
	await input.pressSequentially('Al doilea rând');

	await expect(input).toHaveValue(`Primul rând ${stamp}\nAl doilea rând`);
	await expect(page.locator('.messages-message.own', { hasText: `Primul rând ${stamp}` })).toHaveCount(0);

	await input.press('Enter');
	await expect(input).toHaveValue('');
	const bubble = page.locator('.messages-message.own', { hasText: `Primul rând ${stamp}` });
	await expect(bubble.locator('p')).toHaveText(`Primul rând ${stamp}\nAl doilea rând`);
	// mesajul salvat (nu cel optimist) are butonul de editare; abia apoi măsurăm
	await expect(bubble.getByRole('button', { name: 'Editează mesajul' })).toBeAttached();
	const lines = await bubble.locator('p').evaluate(
		(el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight),
	);
	expect(lines).toBeGreaterThan(1.5);
});
