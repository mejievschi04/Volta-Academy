import { test, expect } from '@playwright/test';
import { login, ADMIN_EMAIL } from './helpers.js';

const REPORTS = [
	{ page: '/admin/statistics', name: 'Raport pe instruire', file: 'Raport_instruire' },
	{ page: '/admin/events', name: 'Raport prezență', file: 'Prezenta_evenimente' },
];

for (const report of REPORTS) {
	test(`${report.name} se descarcă pe an, pe lună sau pe o perioadă aleasă`, async ({ page }) => {
		await login(page, ADMIN_EMAIL);
		await page.goto(report.page);
		const box = page.getByRole('group', { name: report.name });
		const button = box.getByRole('button');
		const filename = async () => {
			const download = page.waitForEvent('download');
			await button.click();
			return (await download).suggestedFilename();
		};
		const year = new Date().getFullYear();
		const period = box.getByLabel(/^Luna sau perioada/);

		expect(await filename()).toBe(`${report.file}_${year}.xlsx`);
		await period.selectOption({ label: 'Martie' });
		await box.getByLabel(/^Anul/).selectOption(String(year - 1));
		expect(await filename()).toBe(`${report.file}_${year - 1}-03.xlsx`);

		await period.selectOption({ label: 'Perioadă aleasă' });
		await expect(button).toBeDisabled();
		await box.getByLabel('De la').fill('2026-05-10');
		await box.getByLabel('Până la').fill('2026-02-01');
		await expect(box.getByRole('alert')).toBeVisible();
		await expect(button).toBeDisabled();
		await box.getByLabel('De la').fill('2026-01-15');
		expect(await filename()).toBe(`${report.file}_2026-01-15_2026-02-01.xlsx`);
		// controalele încap în pagină, inclusiv pe telefon
		expect(await box.evaluate((el) => el.getBoundingClientRect().right <= window.innerWidth + 1 && el.scrollWidth <= el.clientWidth + 1)).toBe(true);
	});
}
