import { test, expect } from '@playwright/test';
import { login, studentEmail } from './helpers.js';

// Ca un cursant: clic pe variantă. Bifa nativă e ascunsă sub căsuța desenată, deci nu se apasă direct.
const chooseAnswer = (page, text) => page
	.locator('label.student-exam-answer-option')
	.filter({ has: page.getByText(text, { exact: true }) })
	.click();

// Fluxul principal al cursantului: cursul atribuit → lecțiile → testul final → rezultatul.
// Testele depind unele de altele (testul final la sfârșit), deci rulează în ordine.
test.describe.configure({ mode: 'serial' });

test.beforeEach(async ({ page }, testInfo) => {
	await login(page, studentEmail(testInfo));
});

test('cursantul ajunge la cursurile lui după autentificare', async ({ page }) => {
	await expect(page).toHaveURL(/\/courses$/);
	// Cursul apare și în cardul „Continuă”, și în listă (nu e în nicio mapă, deci stă în afara mapelor).
	const resume = page.getByRole('region', { name: 'Continuă învățarea' });
	await expect(resume.getByRole('heading', { name: 'Curs E2E' })).toBeVisible();
	// curs neînceput: același text ca în Profil
	await expect(resume.getByRole('button', { name: 'Începe cursul' })).toBeVisible();
	await page.goto('/profile');
	await expect(page.getByRole('main').getByText('Începe cursul')).toBeVisible();
});

test('din meniu, lecția blocată rămâne blocată și nu termină lecția curentă', async ({ page }, testInfo) => {
	test.skip(testInfo.project.name !== 'desktop', 'meniul lateral e vizibil direct doar pe desktop');
	await page.goto('/courses/1');
	await expect(page.getByRole('heading', { name: 'Lecția 1' })).toBeVisible();
	await page.getByRole('complementary').getByRole('button', { name: /Lecția 2/ }).click();
	await expect(page.getByText('Lecția este blocată. Completează lecțiile anterioare.').first()).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Lecția 1' })).toBeVisible();
	// lecția 1 nu s-a marcat terminată: lecția 2 e tot blocată
	await page.reload();
	await expect(page.getByRole('complementary').getByRole('button', { name: /Blocat.*Lecția 2/ })).toBeVisible();
});

test('cursantul deschide cursul și trece la lecția următoare', async ({ page }) => {
	await page.goto('/courses/1');
	await expect(page.getByRole('heading', { name: 'Lecția 1' })).toBeVisible();
	await expect(page.getByText('Conținutul lecției 1')).toBeVisible();

	await page.getByRole('button', { name: 'Lecția următoare' }).click();
	await expect(page.getByRole('heading', { name: 'Lecția 2' })).toBeVisible();
	await expect(page.getByText('Conținutul lecției 2')).toBeVisible();

	await page.goto('/courses');
	await expect(page.getByRole('button', { name: 'Continuă lecția' })).toBeVisible();
});

test('o lecție blocată arată motivul o singură dată, fără notificare în plus', async ({ page }) => {
	// deblocare secvențială: lecția 3 cere lecțiile anterioare
	await page.goto('/courses/1/lessons/3');
	await expect(page.getByRole('heading', { name: 'Lecție blocată' })).toBeVisible();
	await expect(page.getByText('Lecția este blocată. Completează lecțiile anterioare.')).toHaveCount(1);
	await expect(page.getByRole('button', { name: 'Înapoi la curs' })).toBeVisible();
});

test('testul final se deschide abia după toate lecțiile', async ({ page }) => {
	// deblocare secvențială: testul de la nivel de curs cere toate lecțiile terminate
	await page.goto('/courses/1/exams/1');
	await expect(page.getByText('Testul este blocat. Termină mai întâi lecțiile și testele dinaintea lui.')).toBeVisible();

	await page.goto('/courses/1?lesson=2');
	await expect(page.getByRole('heading', { name: 'Lecția 2' })).toBeVisible();
	await page.getByRole('button', { name: 'Lecția următoare' }).click();
	await expect(page.getByRole('heading', { name: 'Lecția 3' })).toBeVisible();
	await page.getByRole('button', { name: 'Urmează testul' }).click();
	await expect(page).toHaveURL(/\/courses\/1\/exams\/1/);
});

test('„Înapoi” de pe curs nu se întoarce la testul deschis înainte', async ({ page }, testInfo) => {
	test.skip(testInfo.project.name !== 'desktop', 'meniul cursului (cu „Înapoi”) e vizibil direct doar pe desktop');
	await page.goto('/courses');
	await page.goto('/courses/1?lesson=3');
	await page.getByRole('button', { name: 'Urmează testul' }).click();
	await expect(page).toHaveURL(/\/courses\/1\/exams\/1/);
	await page.locator('main').getByRole('link', { name: 'Înapoi la curs' }).first().click();
	await expect(page).toHaveURL(/\/courses\/1(\?|$)/);
	await page.locator('.lessons-page-sidebar-back-btn').click();
	await expect(page).toHaveURL(/\/courses$/);
});

test('cursantul susține testul final și vede rezultatul', async ({ page }) => {
	await page.goto('/courses/1/exams/1');
	// ecranul de start: încercarea (și cronometrul) pornește doar la „Începe testul”
	await expect(page.getByRole('heading', { name: 'Întrebări' })).toHaveCount(0);
	await expect(page.getByText('Încercări rămase')).toBeVisible();
	await page.getByRole('button', { name: 'Începe testul' }).click();
	// titlul testului nu se mai afișează pe pagina lui; prima întrebare arată că testul s-a deschis
	await expect(page.getByText('Care este capitala României?').first()).toBeVisible();

	// Verificăm varianta bifată, nu lista de întrebări: pe telefon lista nu apare (doar săgeți și „1 / 2”).
	await chooseAnswer(page, 'București');
	await expect(page.getByLabel('București')).toBeChecked();
	await page.getByRole('button', { name: 'Întrebarea următoare' }).click();
	await chooseAnswer(page, '4');
	await expect(page.getByLabel('4', { exact: true })).toBeChecked();

	await page.getByRole('button', { name: 'Trimite testul' }).click();
	// trimiterea consumă o încercare, deci cere confirmare
	await page.getByRole('dialog').getByRole('button', { name: 'Trimite testul' }).click();

	const main = page.locator('main');
	await expect(main.getByText('Promovat')).toBeVisible();
	await expect(main.getByText('100%')).toBeVisible();
	await expect(main.getByText('2 / 2')).toBeVisible();
	// Pe telefon detaliile fiecărui răspuns sunt restrânse; întrebarea și „Corect” se văd pe ambele ecrane.
	await expect(main.getByText('Care este capitala României?').first()).toBeVisible();
	await expect(main.getByText('Corect', { exact: false }).first()).toBeVisible();

	await main.getByRole('link', { name: 'Pagina principală' }).click();
	await expect(page).toHaveURL(/\/courses$/);
});

test('rezultatul apare în istoricul testelor', async ({ page }) => {
	await page.goto('/exam-results');
	await expect(page.getByRole('heading', { name: 'Rezultate teste' })).toBeVisible();
	// Rezultatele stau în mape pe curs, închise implicit: testul apare după ce deschizi mapa cursului.
	const courseFolder = page.getByRole('button', { name: /Curs E2E/ });
	await expect(courseFolder).toHaveAttribute('aria-expanded', 'false');
	// Testele din curs și testele lunare sunt în taburi separate; implicit e deschis cel cu rezultate.
	await expect(page.getByRole('tab', { name: /Teste din cursuri/ })).toHaveAttribute('aria-selected', 'true');
	await courseFolder.click();
	await expect(page.getByText('Test final E2E').first()).toBeVisible();
	// Cardul e compact: întrebările se văd doar după „Vezi răspunsurile”.
	await expect(page.getByText('Care este capitala României?')).toHaveCount(0);
	// Întrebările se cer la deschidere; dacă cererea pică, se reia la următoarea deschidere.
	const details = /\/api\/exam-results\/\d+/;
	await page.route(details, (route) => route.abort());
	await page.getByRole('button', { name: /Vezi răspunsurile/ }).first().click();
	await expect(page.getByText('Nu s-au putut încărca răspunsurile.')).toBeVisible();
	await page.unroute(details);
	await page.getByRole('button', { name: 'Ascunde răspunsurile' }).first().click();
	await page.getByRole('button', { name: /Vezi răspunsurile/ }).first().click();
	await expect(page.getByText('Care este capitala României?').first()).toBeVisible();
	await expect(page.getByText('Nu s-au putut încărca răspunsurile.')).toHaveCount(0);
});
