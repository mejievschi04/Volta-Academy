import { test, expect } from '@playwright/test';
import { login, ADMIN_EMAIL } from './helpers.js';

test.beforeEach(async ({ page }) => {
	await login(page, ADMIN_EMAIL);
});

const isoDay = (offsetDays) => {
	const date = new Date();
	date.setDate(date.getDate() + offsetDays);
	const pad = (n) => String(n).padStart(2, '0');
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
};

test('adminul pornește un stagiu, îl vede în listă și îl încheie cu istoric', async ({ page }, testInfo) => {
	const name = `Stagiar nou ${testInfo.project.name}`;
	await page.goto('/admin/internships');
	await expect(page.getByRole('heading', { name: 'Stagiari', level: 1 })).toBeVisible();
	// statutul nu apare pe pagină (nici file, nici coloană)
	await expect(page.getByRole('columnheader', { name: 'Statut' })).toHaveCount(0);
	await expect(page.getByRole('button', { name: /^În curs/ })).toHaveCount(0);

	await page.getByRole('button', { name: 'Stagiar nou', exact: true }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByLabel('Cursant').fill(name);
	await dialog.getByRole('list', { name: 'Cursanți găsiți' }).getByRole('button', { name: 'Alege' }).click();
	await expect(dialog.getByText(`intern-${testInfo.project.name}@e2e.test`)).toBeVisible();
	await dialog.getByLabel('Telefon').fill('069 123 456');
	await dialog.getByLabel('Magazin').selectOption({ label: 'Echipa E2E' });
	await dialog.getByLabel('Post').selectOption({ label: 'Vânzător' });
	await dialog.getByLabel('Program de stagiu').selectOption({ label: 'Mapă E2E' });
	await dialog.getByLabel('Start').fill(isoDay(-60));
	await dialog.getByLabel('Termen (DDL)').fill(isoDay(-1));
	await page.screenshot({ path: testInfo.outputPath('new.png') });
	await dialog.getByRole('button', { name: 'Pornește stagiul' }).click();
	await expect(page.getByText(/Programul i-a fost atribuit/)).toBeVisible();

	const row = page.locator('.internship-grid tbody tr').filter({ hasText: name });
	await expect(row.first()).toContainText('Echipa E2E');
	await expect(row.first()).toContainText('Vânzător');
	await expect(row.first()).toContainText('neaccesat');
	await expect(row.first()).toContainText('(depășit)');
	await expect(row.first()).toContainText('069 123 456');
	await expect(row.first().locator('progress')).toBeVisible();

	// exportul descarcă lista ca .xlsx
	const downloadPromise = page.waitForEvent('download');
	await page.getByRole('button', { name: 'Export Excel' }).click();
	const download = await downloadPromise;
	expect(download.suggestedFilename()).toMatch(/^Stagiari_\d{4}-\d{2}-\d{2}\.xlsx$/);
	await page.screenshot({ path: testInfo.outputPath('list.png') });

	// lista de utilizatori îl arată ca stagiar
	await page.goto('/admin/users');
	await page.getByLabel('Angajați / stagiari').selectOption('interns');
	const userRow = page.locator('.admin-users-table tbody tr').filter({ hasText: name });
	await expect(userRow.getByText('Stagiar', { exact: true })).toBeVisible();
	await page.screenshot({ path: testInfo.outputPath('users.png') });

	// încheiat din fereastra stagiarului: statutul și motivul rămân în istoric
	await page.goto('/admin/internships');
	// cel mai nou stagiu e primul (la rulări repetate cursantul are și stagii încheiate)
	await row.first().getByRole('button', { name }).click();
	await dialog.getByLabel('Statut', { exact: true }).selectOption({ label: 'S-a retras' });
	await dialog.getByLabel('Motivul schimbării').fill('A plecat din companie');
	await expect(dialog.getByText('Suspendă și contul')).toBeVisible();
	await dialog.getByRole('button', { name: 'Salvează' }).click();
	await expect(dialog).toHaveCount(0);

	await row.first().getByRole('button', { name }).click();
	await expect(dialog.getByText('Activ → S-a retras')).toBeVisible();
	await expect(dialog.getByText('A plecat din companie')).toBeVisible();
	await page.screenshot({ path: testInfo.outputPath('history.png') });
});
