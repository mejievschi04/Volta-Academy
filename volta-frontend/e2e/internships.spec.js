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

test('adminul creează o grupă, adaugă un stagiar în ea și îl încheie cu istoric', async ({ page }, testInfo) => {
	const name = `Stagiar nou ${testInfo.project.name}`;
	// nume unic la fiecare rulare: grupele rămân în baza de test
	const groupName = `Grupa E2E ${testInfo.project.name} ${Date.now()}`;
	await page.goto('/admin/internships');
	await expect(page.getByRole('heading', { name: 'Stagiari', level: 1 })).toBeVisible();
	// statutul nu apare ca filă sau coloană
	await expect(page.getByRole('columnheader', { name: 'Statut' })).toHaveCount(0);

	// grupa: cursurile (dintr-o mapă), testul final și termenul se pun o singură dată
	await page.getByRole('button', { name: 'Grupă nouă', exact: true }).click();
	const dialog = page.getByRole('dialog');
	await dialog.getByLabel('Numele grupei').fill(groupName);
	await dialog.getByLabel('Adaugă toate cursurile dintr-o mapă').selectOption({ label: 'Mapă E2E' });
	await expect(dialog.getByRole('heading', { name: /^Cursuri \([1-9]\d*\)$/ })).toBeVisible();
	await dialog.getByLabel('Termen (DDL)').fill(isoDay(-1));
	await page.screenshot({ path: testInfo.outputPath('group.png') });
	await dialog.getByRole('button', { name: 'Creează grupa' }).click();
	await expect(dialog).toHaveCount(0);
	const groups = page.getByRole('navigation', { name: 'Grupe de stagiu' });
	await expect(groups.getByRole('button', { name: groupName })).toHaveAttribute('aria-pressed', 'true');
	await expect(page.getByRole('heading', { name: groupName, level: 2 })).toBeVisible();

	// stagiar nou: grupa deschisă e aleasă deja, detaliile rare stau strânse
	await page.getByRole('button', { name: 'Stagiar nou', exact: true }).click();
	await dialog.getByLabel('Cursanți').fill(name);
	await dialog.getByRole('list', { name: 'Cursanți găsiți' }).getByRole('button', { name: 'Alege' }).click();
	await expect(dialog.getByRole('list', { name: 'Cursanți aleși' })).toContainText(`intern-${testInfo.project.name}@e2e.test`);
	await expect(dialog.getByLabel('Grupă', { exact: true })).toHaveValue(/\d+/);
	await dialog.getByLabel('Post').selectOption({ label: 'Vânzător' });
	await dialog.getByLabel('Magazin').selectOption({ label: 'Echipa E2E' });
	await dialog.getByLabel('Telefon').fill('069 123 456');
	await expect(dialog.getByLabel('Sector')).toBeHidden();
	await dialog.getByText('Mai multe detalii').click();
	await dialog.getByLabel('Start').fill(isoDay(-60));
	await page.screenshot({ path: testInfo.outputPath('new.png') });
	await dialog.getByRole('button', { name: 'Pornește stagiul' }).click();
	await expect(page.getByText(/Stagiul a pornit\. A primit \d+ curs/)).toBeVisible();

	const row = page.locator('.internship-grid tbody tr').filter({ hasText: name });
	await expect(row).toHaveCount(1);
	await expect(row).toContainText('Echipa E2E');
	await expect(row).toContainText('Vânzător');
	await expect(row).toContainText('neaccesat');
	// termenul vine de la grupă și e depășit
	await expect(row).toContainText('(depășit)');
	await expect(row).toContainText('069 123 456');
	await expect(row.locator('progress')).toBeVisible();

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

	// încheiat din fereastra stagiarului: iese din listă, dar rămâne cu istoric la stagiile încheiate
	await page.goto('/admin/internships');
	await row.getByRole('button', { name }).click();
	await dialog.getByLabel('Statut', { exact: true }).selectOption({ label: 'S-a retras' });
	await dialog.getByLabel('Motivul schimbării').fill('A plecat din companie');
	await expect(dialog.getByText('Suspendă și contul')).toBeVisible();
	await dialog.getByRole('button', { name: 'Salvează' }).click();
	await expect(dialog).toHaveCount(0);
	await expect(row).toHaveCount(0);

	await page.getByLabel('Arată și stagiile încheiate').check();
	// cel mai nou stagiu e primul (la rulări repetate cursantul are și stagii încheiate mai vechi)
	await expect(row.first()).toContainText('S-a retras');
	await row.first().getByRole('button', { name }).click();
	await expect(dialog.getByText('Activ → S-a retras')).toBeVisible();
	await expect(dialog.getByText('A plecat din companie')).toBeVisible();
	await page.screenshot({ path: testInfo.outputPath('history.png') });
});
