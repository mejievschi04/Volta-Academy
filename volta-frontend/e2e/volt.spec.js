import { Buffer } from 'node:buffer';
import { test, expect } from '@playwright/test';
import { ADMIN_EMAIL, login } from './helpers.js';

const sse = (text) => `${text.match(/[\s\S]{1,40}/g).map((content) => `data: ${JSON.stringify({ content })}\n\n`).join('')}data: [DONE]\n\n`;

const ANSWER = `Luna aceasta **3 cursuri** au fost terminate.

| Curs | Finalizare |
| --- | --- |
| Siguranța muncii | 82% |
| Primul ajutor | 64% |

1. Trimite un memento celor rămași în urmă.
2. Verifică lecția 4, unde se opresc cei mai mulți.`;

/** Serverul de test nu are provider AI: pornim Volt și răspundem noi în locul lui. */
async function openVolt(page, path = null) {
	await page.route(/\/api\/(auth\/)?(login|me|user)$/, async (route) => {
		const response = await route.fetch();
		const body = await response.json().catch(() => null);
		if (!body?.user) return route.fulfill({ response });
		return route.fulfill({ response, json: { ...body, user: { ...body.user, capabilities: { ...body.user.capabilities, volt: true } } } });
	});
	await login(page, ADMIN_EMAIL);
	if (path) await page.goto(path);
	await page.getByRole('button', { name: 'Deschide Volt' }).click();
	await expect(page.getByRole('heading', { name: 'Cu ce te ajut?' })).toBeVisible();
}

const chooseAction = (page, name) => page.getByRole('group', { name: 'Ce face Volt' }).getByRole('button', { name }).click();

const mockStream = (page, endpoint, text, onRequest) => page.route(`**/api/admin/ai/${endpoint}`, (route) => {
	onRequest?.(route.request().postDataJSON());
	return route.fulfill({ contentType: 'text/event-stream', body: sse(text) });
});

test('Volt răspunde în conversație, cu text formatat, și poate începe una nouă', async ({ page }, testInfo) => {
	await mockStream(page, 'generate-course', ANSWER);
	await openVolt(page);
	const field = page.getByRole('textbox', { name: 'Mesaj pentru Volt' });
	await expect(page.getByRole('group', { name: 'Ce face Volt' }).getByRole('button').first()).toBeFocused();
	await page.screenshot({ path: testInfo.outputPath('home.png') });

	// fără o acțiune aleasă nu se poate scrie
	await expect(field).toBeDisabled();
	await expect(page.getByRole('button', { name: 'Atașează PDF, Word sau TXT' })).toBeDisabled();
	await chooseAction(page, 'Întreabă Volt');
	await expect(field).toBeFocused();
	await field.fill('Ce rată de finalizare avem?');
	await page.screenshot({ path: testInfo.outputPath('chosen.png') });
	await field.press('Shift+Enter');
	await expect(field).toHaveValue('Ce rată de finalizare avem?\n');
	await field.press('Enter');

	await expect(page.getByRole('table')).toContainText('Siguranța muncii');
	await expect(page.getByRole('log').locator('strong')).toHaveText('3 cursuri');
	await expect(field).toHaveValue('');
	await page.screenshot({ path: testInfo.outputPath('thread.png') });

	// închis și redeschis, conversația e tot acolo
	await page.keyboard.press('Escape');
	await expect(field).toBeHidden();
	await page.getByRole('button', { name: 'Deschide Volt' }).click();
	await expect(page.getByRole('table')).toBeVisible();

	await page.getByRole('button', { name: 'Conversație nouă' }).click();
	await expect(page.getByRole('heading', { name: 'Cu ce te ajut?' })).toBeVisible();
	// conversația nouă pornește iar fără acțiune, cu caseta blocată
	await expect(field).toBeDisabled();
});

test('Volt creează și modifică un test fără să părăsești conversația', async ({ page }, testInfo) => {
	const title = `Triaj ${testInfo.project.name}`;
	const requests = [];
	const replies = [
		{ title, questions: [
			{ question: 'Care este numărul de urgență?', options: ['112', '911'], correct_answer: 0 },
			{ question: 'Ce verifici prima dată?', options: ['Respirația', 'Temperatura'], correct_answer: 0 },
		] },
		{ title, mode: 'add', questions: [{ question: 'Cine sună la 112?', options: ['Oricine', 'Doar medicul'], correct_answer: 0 }] },
	];
	await page.route('**/api/admin/ai/generate-test', (route) => {
		requests.push(route.request().postDataJSON());
		return route.fulfill({ contentType: 'text/event-stream', body: sse(JSON.stringify(replies[requests.length - 1])) });
	});
	await openVolt(page, '/admin/content?tab=tests');
	const url = page.url();
	const field = page.getByRole('textbox', { name: 'Mesaj pentru Volt' });
	await chooseAction(page, 'Creează test');
	await field.fill('Primul ajutor, 2 întrebări');
	await field.press('Enter');

	const drafts = page.getByRole('region', { name: `Test: ${title}` });
	await drafts.getByText('Care este numărul de urgență?').click();
	await expect(drafts.getByText('911')).toBeVisible();
	await expect(page.getByRole('log')).not.toContainText('"questions"');
	await page.screenshot({ path: testInfo.outputPath('draft.png') });
	await drafts.getByRole('button', { name: 'Salvează testul' }).click();
	await expect(drafts.getByText('Salvat ca ciornă')).toBeVisible();
	expect(page.url()).toBe(url);

	// după creare, următorul mesaj modifică testul acesta, iar acțiunea aleasă se vede
	await expect(page.getByRole('button', { name: `Modifică „${title}”` })).toHaveAttribute('aria-pressed', 'true');
	await field.fill('Mai adaugă o întrebare');
	await field.press('Enter');
	await expect(drafts).toHaveCount(2);
	expect(requests[1].prompt).toContain('Care este numărul de urgență?');
	await expect(drafts.last()).toContainText('Întrebări acum: 2. După salvare: 3.');
	const saved = page.waitForResponse((response) => response.request().method() === 'PUT' && /\/admin\/tests\/\d+$/.test(response.url()));
	await drafts.last().getByRole('button', { name: 'Salvează modificările' }).click();
	const body = await (await saved).json();
	expect(body.test.questions.map((question) => question.content)).toEqual([
		'Care este numărul de urgență?', 'Ce verifici prima dată?', 'Cine sună la 112?',
	]);
	await expect(drafts.last().getByText('Modificările sunt salvate')).toBeVisible();
	await page.screenshot({ path: testInfo.outputPath('saved.png') });

	// lista din spate s-a actualizat singură
	await page.getByRole('button', { name: 'Închide Volt' }).click();
	expect(page.url()).toBe(url);
	await expect(page.getByText(title).first()).toBeVisible();
});

test('Volt: cursul, raportul și ghidurile rămân în conversație', async ({ page }, testInfo) => {
	const course = {
		response_type: 'course',
		title: 'Siguranța pe șantier',
		modules: [{ title: 'Echipament', lessons: [{ title: 'Casca', content: '<p>Casca se poartă mereu.</p><p>Se verifică zilnic.</p>' }] }],
	};
	let courseRequest = null;
	await page.route('**/api/admin/ai/generate-course', (route) => {
		courseRequest = route.request().postDataJSON();
		return route.fulfill({
			contentType: 'text/event-stream',
			body: `data: ${JSON.stringify({ content: JSON.stringify(course) })}\n\ndata: {"course_id":77}\n\ndata: [DONE]\n\n`,
		});
	});
	await page.route('**/api/admin/statistics/ai-export', (route) => route.fulfill({ json: {
		title: 'Finalizare pe cursuri', headers: ['Curs', 'Finalizare'], rows: [['Siguranța muncii', '82%']], row_count: 1, filename_slug: 'finalizare',
	} }));
	await page.route('**/api/guides/ask', (route) => route.fulfill({ json: {
		answer: 'Concediul se anunță cu 14 zile înainte.', sources: ['procedura.pdf'], grounded: true,
	} }));
	// un curs deschis în pagină nu trebuie suprascris de unul nou
	await openVolt(page, '/admin/courses/1/builder');
	const url = page.url();
	const field = page.getByRole('textbox', { name: 'Mesaj pentru Volt' });
	const ask = async (action, text) => {
		await chooseAction(page, action);
		await field.fill(text);
		await field.press('Enter');
	};

	await ask('Creează curs', 'Siguranța pe șantier');
	const card = page.getByRole('region', { name: 'Curs: Siguranța pe șantier' });
	await card.getByText('Casca').first().click();
	await expect(card.getByText('Se verifică zilnic.')).toBeVisible();
	expect(courseRequest.courseId).toBeNull();

	const download = page.waitForEvent('download');
	await ask('Raport Excel', 'Rata de finalizare pe cursuri');
	expect((await download).suggestedFilename()).toContain('finalizare');
	await expect(page.getByRole('region', { name: 'Raport: Finalizare pe cursuri' })).toContainText('82%');

	await ask('Întreabă ghidurile', 'Când anunț concediul?');
	await expect(page.getByText('Concediul se anunță cu 14 zile înainte.')).toBeVisible();
	await expect(page.getByText('Surse: procedura.pdf')).toBeVisible();
	await page.screenshot({ path: testInfo.outputPath('all.png') });
	expect(page.url()).toBe(url);
});

test('Volt pornește un curs din document, cu setările alese în casetă', async ({ page }, testInfo) => {
	let sent = null;
	await mockStream(page, 'generate-course', 'Pentru ce public este cursul?', (body) => { sent = body; });
	await openVolt(page);
	await chooseAction(page, 'Creează curs');
	await page.getByLabel('Module', { exact: true }).selectOption('4');
	await page.locator('.volt-composer input[type="file"]').setInputFiles({
		name: 'norme.txt', mimeType: 'text/plain', buffer: Buffer.from('Casca este obligatorie pe șantier.'),
	});
	await expect(page.getByText('norme.txt')).toBeVisible();
	await page.screenshot({ path: testInfo.outputPath('course.png') });
	await page.getByRole('button', { name: 'Trimite' }).click();

	const log = page.getByRole('log');
	await expect(log).toContainText('Pentru ce public este cursul?');
	await expect(log).toContainText('norme.txt');
	await expect(log).not.toContainText('Casca este obligatorie');
	expect(sent.guided_brief.modules_count).toBe(4);
	expect(sent.prompt).toContain('Casca este obligatorie');
});
