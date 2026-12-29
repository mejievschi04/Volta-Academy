import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { login, ADMIN_EMAIL } from './helpers.js';

test('fișierul exportat din Setări se importă înapoi', async ({ page }, info) => {
	await login(page, ADMIN_EMAIL);
	await page.goto('/admin/settings');
	await page.getByRole('button', { name: 'Backup', exact: true }).or(page.getByRole('tab', { name: 'Backup' })).first().click();
	await expect(page.getByText('Ultimul backup automat:')).toBeVisible();

	const download = page.waitForEvent('download');
	await page.getByRole('button', { name: /Exportă Date/ }).click();
	const file = await (await download).path();
	expect(JSON.parse(await readFile(file, 'utf8')).users.length).toBeGreaterThan(0);

	await page.locator('input[type="file"]').setInputFiles({ name: 'volta-backup.json', mimeType: 'application/json', buffer: await readFile(file) });
	await page.getByRole('dialog').getByRole('button', { name: 'Importă' }).click();
	await expect(page.getByText(/Backup-ul a fost importat cu succes/)).toBeVisible();
	await page.screenshot({ path: info.outputPath('backup.png') });
});

test('jurnalul se filtrează după autentificare', async ({ page }, info) => {
	await login(page, ADMIN_EMAIL);
	await page.goto('/admin/activity-logs');
	await page.getByText('Arată și ce fac eu în platformă').click();
	await page.getByLabel('Tip eveniment').selectOption('logged_in');
	await expect(page.getByText(/Admin E2E s-a autentificat/).first()).toBeVisible();
	await page.screenshot({ path: info.outputPath('jurnal.png') });
});
