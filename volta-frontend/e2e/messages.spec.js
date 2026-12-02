import { test, expect } from '@playwright/test';
import { login, ADMIN_EMAIL, studentEmail } from './helpers.js';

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
	await expect(input).toHaveText(original);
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

	await expect.poll(() => input.evaluate((el) => el.innerText.trimEnd())).toBe(`Primul rând ${stamp}\nAl doilea rând`);
	await expect(page.locator('.messages-message.own', { hasText: `Primul rând ${stamp}` })).toHaveCount(0);

	await input.press('Enter');
	await expect(input).toHaveText('');
	const bubble = page.locator('.messages-message.own', { hasText: `Primul rând ${stamp}` });
	await expect(bubble.locator('p')).toHaveText(`Primul rând ${stamp}\nAl doilea rând`);
	// mesajul salvat (nu cel optimist) are butonul de editare; abia apoi măsurăm
	await expect(bubble.getByRole('button', { name: 'Editează mesajul' })).toBeAttached();
	const lines = await bubble.locator('p').evaluate(
		(el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight),
	);
	expect(lines).toBeGreaterThan(1.5);
});

// Bold, cursiv și subliniat din butoane; mesajul ajunge formatat și rămâne așa după reîncărcare.
test('scrie un mesaj cu bold, cursiv și subliniat', async ({ page }, testInfo) => {
	const studentName = `Cursant E2E ${testInfo.project.name}`;
	await login(page, ADMIN_EMAIL);
	await openDirectConversation(page, studentName);

	await page.goto('/messages');
	await page.locator('.messages-conversation-item', { hasText: studentName }).first().click();

	const stamp = Date.now();
	const input = page.getByLabel('Scrie un mesaj');
	await input.click();
	await input.pressSequentially(`Ședința ${stamp} e `);
	const toolbar = page.locator('.messages-chat-input-form');
	await toolbar.getByRole('button', { name: 'Bold' }).click();
	await expect(toolbar.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'true');
	await input.pressSequentially('mâine');
	await toolbar.getByRole('button', { name: 'Bold' }).click();
	await input.pressSequentially(' la ');
	await toolbar.getByRole('button', { name: 'Subliniat' }).click();
	await input.pressSequentially('ora 9');
	await toolbar.getByRole('button', { name: 'Subliniat' }).click();
	await input.pressSequentially(', ');
	await toolbar.getByRole('button', { name: 'Cursiv' }).click();
	await input.pressSequentially('nu întârzia');
	await input.press('Enter');

	const bubble = page.locator('.messages-message.own', { hasText: `Ședința ${stamp}` });
	await expect(bubble.locator('strong')).toHaveText('mâine');
	await expect(bubble.locator('u')).toHaveText('ora 9');
	await expect(bubble.locator('em')).toHaveText('nu întârzia');
	await expect(bubble.getByRole('button', { name: 'Editează mesajul' })).toBeAttached();

	await page.reload();
	await page.locator('.messages-conversation-item', { hasText: studentName }).first().click();
	const saved = page.locator('.messages-message.own', { hasText: `Ședința ${stamp}` });
	await expect(saved.locator('strong')).toHaveText('mâine');
	await expect(saved.locator('u')).toHaveText('ora 9');
	await expect(page.locator('.messages-conversation-item', { hasText: studentName }).first()).toContainText(`Ședința ${stamp} e mâine la ora 9`);

	// la editare, formatarea rămâne și se poate scoate
	await saved.hover();
	await saved.getByRole('button', { name: 'Editează mesajul' }).click();
	const editor = page.getByLabel('Modifică mesajul');
	await expect(editor.locator('strong')).toHaveText('mâine');
	await editor.locator('strong').dblclick();
	await saved.getByRole('button', { name: 'Bold' }).click();
	await editor.press('Enter');
	await expect(saved.locator('strong')).toHaveCount(0);
	await expect(saved).toContainText('editat');
});

// Ca pe Viber: ✓ trimis, ✓✓ văzut; sub ultimul mesaj „Văzut azi la …”, iar la click se vede cine și când.
test('arată când și de cine a fost văzut mesajul', async ({ page, browser }, testInfo) => {
	const studentName = `Cursant E2E ${testInfo.project.name}`;
	await login(page, ADMIN_EMAIL);
	await openDirectConversation(page, studentName);

	await page.goto('/messages');
	await page.locator('.messages-conversation-item', { hasText: studentName }).first().click();

	const text = `Ai văzut? ${Date.now()}`;
	const input = page.getByLabel('Scrie un mesaj');
	await input.fill(text);
	await input.press('Enter');

	const bubble = page.locator('.messages-message.own', { hasText: text });
	const status = bubble.locator('.messages-message-status');
	await expect(status).toHaveText('Trimis');

	// cursantul deschide conversația în alt browser
	const studentContext = await browser.newContext(testInfo.project.use);
	const studentPage = await studentContext.newPage();
	await login(studentPage, studentEmail(testInfo));
	await studentPage.goto('/messages');
	await studentPage.locator('.messages-conversation-item', { hasText: 'Admin E2E' }).first().click();
	await expect(studentPage.locator('.messages-message.other', { hasText: text })).toBeVisible();
	await expect(studentPage.locator('.messages-message.other .messages-message-status')).toHaveCount(0);

	// adminul vede confirmarea fără reîncărcare (polling)
	await expect(status).toHaveText(/^Văzut azi la \d\d:\d\d$/, { timeout: 20000 });
	await expect(status).toHaveClass(/is-seen-all/);
	await status.click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByRole('heading', { name: 'Info mesaj' })).toBeVisible();
	await expect(dialog.locator('.messages-info-person', { hasText: studentName })).toContainText(/azi la \d\d:\d\d/);
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);

	await studentContext.close();
});

/** Apel API din pagina autentificată (cookie + XSRF), pentru pregătirea datelor. */
async function apiCall(page, method, url, body) {
	return page.evaluate(async ({ method, url, body }) => {
		const xsrf = decodeURIComponent((document.cookie.match(/XSRF-TOKEN=([^;]+)/) || [])[1] || '');
		const res = await fetch(url, {
			method,
			credentials: 'include',
			headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-XSRF-TOKEN': xsrf },
			body: body ? JSON.stringify(body) : undefined,
		});
		return { status: res.status, json: await res.json().catch(() => null) };
	}, { method, url, body });
}

// Ca pe Viber: antetul arată câteva nume, „Info grup” arată primii 5 participanți + „Vezi toți”,
// iar adminul elimină (cu confirmare) și adaugă persoane din căutare.
test('lista de participanți e restrânsă; adminul elimină și adaugă participanți', async ({ page }, testInfo) => {
	const project = testInfo.project.name;
	const stamp = Date.now();
	await login(page, ADMIN_EMAIL);

	// destui utilizatori cât lista să fie restrânsă
	for (const i of [1, 2]) {
		const created = await apiCall(page, 'POST', '/api/admin/users', {
			name: `Coleg ${project} ${i} ${stamp}`,
			email: `coleg-${project}-${i}-${stamp}@e2e.test`,
			password: 'E2e-parola-1',
			role: 'student',
		});
		expect(created.status).toBeLessThan(300);
	}
	const groupName = `Grup ${project} ${stamp}`;
	const group = await apiCall(page, 'POST', '/api/messages/conversations', { type: 'group', name: groupName, include_everyone: true });
	expect(group.status).toBe(201);
	const total = group.json.data.participants.length + 1; // plus adminul

	await page.goto('/messages');
	await page.locator('.messages-conversation-item', { hasText: groupName }).first().click();
	// antetul: doar numele grupului și câți participanți (cu tot cu mine), fără lista de nume
	await expect(page.locator('.messages-chat-header .messages-chat-name')).toHaveText(groupName);
	await expect(page.locator('.messages-chat-header .messages-chat-role')).toHaveText(`${total} participanți`);
	await expect(page.locator('.messages-chat-header')).not.toContainText('Cursant E2E');

	await page.getByRole('button', { name: 'Participanți grup' }).click();
	const dialog = page.getByRole('dialog');
	await expect(dialog.getByRole('heading', { name: 'Info grup' })).toBeVisible();
	await expect(dialog.locator('.messages-group-members-count')).toHaveText(`Participanți (${total})`);
	const members = dialog.locator('.messages-group-member-list').last().locator('.messages-group-member');
	await expect(members).toHaveCount(5);
	await expect(members.first()).toContainText('(tu)');
	await dialog.getByRole('button', { name: `Vezi toți (${total})` }).click();
	await expect(members).toHaveCount(total);

	// elimină un participant, cu confirmare
	const target = `Angajat acces ${project}`;
	await dialog.getByRole('button', { name: `Elimină pe ${target} din grup` }).click();
	await expect(page.getByText('Elimini participantul?')).toBeVisible();
	await page.getByRole('button', { name: 'Elimină', exact: true }).click();
	await expect(dialog.locator('.messages-group-members-count')).toHaveText(`Participanți (${total - 1})`);
	await expect(dialog.locator('.messages-group-member', { hasText: target })).toHaveCount(0);

	// adaugă-l înapoi din căutare
	await dialog.getByRole('button', { name: 'Adaugă participanți' }).click();
	await dialog.getByLabel('Caută persoane de adăugat').fill(target);
	await dialog.getByRole('button', { name: `Adaugă pe ${target}` }).click();
	await expect(dialog.locator('.messages-group-members-count')).toHaveText(`Participanți (${total})`);
	await expect(dialog.getByRole('button', { name: `Adaugă pe ${target}` })).toHaveCount(0);
});

// În grupuri se vede cine a scris: numele autorului deasupra primului mesaj dintr-un șir.
test('în grup se vede cine a scris fiecare mesaj', async ({ page, browser }, testInfo) => {
	const project = testInfo.project.name;
	const studentName = `Cursant E2E ${project}`;
	const stamp = Date.now();
	await login(page, ADMIN_EMAIL);
	const groupName = `Discuții ${project} ${stamp}`;
	const group = await apiCall(page, 'POST', '/api/messages/conversations', { type: 'group', name: groupName, include_everyone: true });
	expect(group.status).toBe(201);

	const studentContext = await browser.newContext(testInfo.project.use);
	const studentPage = await studentContext.newPage();
	await login(studentPage, studentEmail(testInfo));
	await studentPage.goto('/messages');
	await studentPage.locator('.messages-conversation-item', { hasText: groupName }).first().click();
	const studentInput = studentPage.getByLabel('Scrie un mesaj');
	for (const text of [`Salut ${stamp}`, `Ce facem azi ${stamp}?`]) {
		await studentInput.fill(text);
		await studentInput.press('Enter');
		await expect(studentPage.locator('.messages-message.own', { hasText: text }).getByRole('button', { name: /Vezi cine a văzut/ })).toBeAttached();
	}
	// la propriile mesaje nu apare numele
	await expect(studentPage.locator('.messages-message-sender')).toHaveCount(0);
	await studentContext.close();

	await page.goto('/messages');
	await page.locator('.messages-conversation-item', { hasText: groupName }).first().click();
	const first = page.locator('.messages-message.other', { hasText: `Salut ${stamp}` });
	const second = page.locator('.messages-message.other', { hasText: `Ce facem azi ${stamp}?` });
	await expect(first.locator('.messages-message-sender')).toHaveText(studentName);
	await expect(first.locator('.messages-message-avatar')).toHaveText('CE');
	await expect(second.locator('.messages-message-sender')).toHaveCount(0);

	// răspunsul meu, apoi din nou cursantul: șir nou → numele reapare
	const input = page.getByLabel('Scrie un mesaj');
	await input.fill(`Bună ${stamp}`);
	await input.press('Enter');
	await expect(page.locator('.messages-message.own', { hasText: `Bună ${stamp}` })).toBeVisible();
	await expect(page.locator('.messages-message.own .messages-message-sender')).toHaveCount(0);
});

// Marcarea ca citit în grupuri: deschiderea grupului golește necititele (și nu mai revin),
// iar un mesaj primit cât grupul e deschis e marcat citit imediat.
test('mesajele din grup se marchează citite corect', async ({ page, browser }, testInfo) => {
	const project = testInfo.project.name;
	const studentName = `Cursant E2E ${project}`;
	const stamp = Date.now();
	await login(page, ADMIN_EMAIL);
	const groupName = `Citire ${project} ${stamp}`;
	const group = await apiCall(page, 'POST', '/api/messages/conversations', { type: 'group', name: groupName, include_everyone: true });
	expect(group.status).toBe(201);
	const groupId = group.json.data.id;
	const first = await apiCall(page, 'POST', `/api/messages/conversations/${groupId}/messages`, { content: `Primul ${stamp}` });
	expect(first.status).toBe(201);

	const studentContext = await browser.newContext(testInfo.project.use);
	const studentPage = await studentContext.newPage();
	await login(studentPage, studentEmail(testInfo));
	const groupUnread = async () => {
		const res = await apiCall(studentPage, 'GET', '/api/messages/conversations');
		return res.json.data.find((c) => c.id === groupId)?.unreadCount;
	};
	expect(await groupUnread()).toBe(1);

	await studentPage.goto('/messages');
	await studentPage.locator('.messages-conversation-item', { hasText: groupName }).first().click();
	await expect(studentPage.locator('.messages-message.other', { hasText: `Primul ${stamp}` })).toBeVisible();
	await expect.poll(groupUnread).toBe(0);

	// grupul rămâne deschis; adminul mai scrie un mesaj → apare la cursant și e marcat citit
	const second = await apiCall(page, 'POST', `/api/messages/conversations/${groupId}/messages`, { content: `Al doilea ${stamp}` });
	expect(second.status).toBe(201);
	await expect(studentPage.locator('.messages-message.other', { hasText: `Al doilea ${stamp}` })).toBeVisible({ timeout: 20000 });
	await expect.poll(groupUnread, { timeout: 15000 }).toBe(0);

	const info = await apiCall(page, 'GET', `/api/messages/conversations/${groupId}/messages/${second.json.data.id}/reads`);
	expect(info.json.data.seen.map((p) => p.name)).toContain(studentName);

	// după reîncărcare grupul nu mai apare necitit în listă
	await studentPage.reload();
	await expect(studentPage.locator('.messages-conversation-item', { hasText: groupName }).first()).not.toHaveClass(/unread/);
	await studentContext.close();
});

async function simulateTabReturn(page) {
	await page.evaluate(() => {
		Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
		document.dispatchEvent(new Event('visibilitychange'));
	});
}

// Nu se deschide singură nicio conversație (ar fi marcată citită nevăzută); ciorne separate pe conversații;
// revenirea în tab nu reîncarcă pagina și nu strică căutarea.
test('mesageria nu marchează citit singură și păstrează ciornele', async ({ page, browser }, testInfo) => {
	const project = testInfo.project.name;
	const stamp = Date.now();
	await login(page, ADMIN_EMAIL);
	const groupA = `Ciorne A ${project} ${stamp}`;
	const groupB = `Ciorne B ${project} ${stamp}`;
	const a = await apiCall(page, 'POST', '/api/messages/conversations', { type: 'group', name: groupA, include_everyone: true });
	const b = await apiCall(page, 'POST', '/api/messages/conversations', { type: 'group', name: groupB, include_everyone: true });
	await apiCall(page, 'POST', `/api/messages/conversations/${b.json.data.id}/messages`, { content: `Necitit ${stamp}` });

	// cursantul intră pe mesaje: nicio conversație deschisă, necititul rămâne necitit
	const studentContext = await browser.newContext(testInfo.project.use);
	const studentPage = await studentContext.newPage();
	await login(studentPage, studentEmail(testInfo));
	await studentPage.goto('/messages');
	await expect(studentPage.locator('.messages-conversation-item', { hasText: groupB }).first()).toBeVisible();
	await expect(studentPage.locator('.messages-chat-header')).toHaveCount(0);
	await studentPage.waitForTimeout(1500);
	const unread = await apiCall(studentPage, 'GET', '/api/messages/conversations');
	expect(unread.json.data.find((c) => c.id === b.json.data.id).unreadCount).toBe(1);
	await studentContext.close();

	// ciorne separate: A și B își păstrează fiecare textul
	await page.goto('/messages');
	const openGroup = async (name) => {
		// pe telefon lista e ascunsă cât e deschis un chat
		const back = page.getByRole('button', { name: 'Înapoi la conversații' });
		if (await back.isVisible()) await back.click();
		await page.locator('.messages-conversation-item', { hasText: name }).first().click();
	};
	await openGroup(groupA);
	const input = page.getByLabel('Scrie un mesaj');
	await input.fill('ciorna pentru A');
	await openGroup(groupB);
	await expect(input).toHaveText('');
	await expect(page.getByRole('button', { name: 'Trimite mesajul' })).toBeDisabled();
	await input.fill('ciorna pentru B');
	await openGroup(groupA);
	await expect(input).toHaveText('ciorna pentru A');
	await expect(page.getByRole('button', { name: 'Trimite mesajul' })).toBeEnabled();

	// revenirea în tab nu reîncarcă pagina: ciorna și conversația deschisă rămân
	await simulateTabReturn(page);
	await page.waitForTimeout(1000);
	await expect(page.getByText('Se încarcă mesageria...')).toHaveCount(0);
	await expect(page.locator('.messages-chat-header .messages-chat-name')).toHaveText(groupA);
	await expect(input).toHaveText('ciorna pentru A');

	// căutarea nu e înlocuită de actualizarea listei
	const back = page.getByRole('button', { name: 'Înapoi la conversații' });
	if (await back.isVisible()) await back.click();
	await page.getByLabel('Caută conversații').fill(`Ciorne B ${project} ${stamp}`);
	await expect(page.locator('.messages-conversation-item')).toHaveCount(1);
	await simulateTabReturn(page);
	await page.waitForTimeout(1000);
	await expect(page.locator('.messages-conversation-item')).toHaveCount(1);
	await expect(page.locator('.messages-conversation-item').first()).toContainText(groupB);
});

// Ca pe Viber: ștergerea unei conversații directe e doar pentru mine; reapare la un mesaj nou.
test('ștergerea conversației directe e doar pentru mine', async ({ page, browser }, testInfo) => {
	const stamp = Date.now();
	await login(page, ADMIN_EMAIL);
	const studentContext = await browser.newContext(testInfo.project.use);
	const studentPage = await studentContext.newPage();
	await login(studentPage, studentEmail(testInfo));
	const me = await apiCall(studentPage, 'GET', '/api/auth/me');
	const studentId = me.json.id ?? me.json.data?.id ?? me.json.user?.id ?? me.json.data?.user?.id;
	const conv = await apiCall(page, 'POST', '/api/messages/conversations', { type: 'direct', participant_id: studentId });
	const id = conv.json.data.id;
	await apiCall(page, 'POST', `/api/messages/conversations/${id}/messages`, { content: `Vechi ${stamp}` });

	await studentPage.goto('/messages');
	await studentPage.locator('.messages-conversation-item', { hasText: `Vechi ${stamp}` }).first().click();
	await expect(studentPage.locator('.messages-message', { hasText: `Vechi ${stamp}` })).toBeVisible();
	await studentPage.getByRole('button', { name: 'Șterge conversația' }).first().click();
	await expect(studentPage.getByText('dispar doar pentru tine')).toBeVisible();
	await studentPage.getByRole('dialog').getByRole('button', { name: 'Șterge conversația' }).click();
	await expect(studentPage.getByText('Conversația a fost ștearsă pentru tine.')).toBeVisible();
	await expect(studentPage.locator('.messages-conversation-item', { hasText: `Vechi ${stamp}` })).toHaveCount(0);

	// adminul o are în continuare, cu tot istoricul
	const adminMessages = await apiCall(page, 'GET', `/api/messages/conversations/${id}/messages`);
	expect(adminMessages.json.data.map((m) => m.content)).toContain(`Vechi ${stamp}`);

	// mesaj nou: reapare la cursant, doar cu mesajul nou
	await apiCall(page, 'POST', `/api/messages/conversations/${id}/messages`, { content: `Nou ${stamp}` });
	await studentPage.reload();
	await studentPage.locator('.messages-conversation-item', { hasText: `Nou ${stamp}` }).first().click();
	await expect(studentPage.locator('.messages-message', { hasText: `Nou ${stamp}` })).toBeVisible();
	await expect(studentPage.locator('.messages-message', { hasText: `Vechi ${stamp}` })).toHaveCount(0);
	await studentContext.close();
});

// Chat instant: mesajul, „Văzut” și contorul din meniu ajung în câteva sute de ms, fără polling
// (cu conexiunea activă polling-ul rulează doar la 30 s, deci limita de 3 s dovedește WebSocket-ul).
test('chatul e instant: mesaj, văzut și contor', async ({ page, browser }, testInfo) => {
	const stamp = Date.now();
	await login(page, ADMIN_EMAIL);
	const studentContext = await browser.newContext(testInfo.project.use);
	const studentPage = await studentContext.newPage();
	await login(studentPage, studentEmail(testInfo));
	const me = await apiCall(studentPage, 'GET', '/api/auth/me');
	const studentId = me.json.id ?? me.json.data?.id ?? me.json.user?.id ?? me.json.data?.user?.id;
	const conv = await apiCall(page, 'POST', '/api/messages/conversations', { type: 'direct', participant_id: studentId });
	await apiCall(page, 'POST', `/api/messages/conversations/${conv.json.data.id}/messages`, { content: `Start ${stamp}` });

	await page.goto('/messages');
	const openForAdmin = page.locator('.messages-conversation-item', { hasText: `Start ${stamp}` }).first();
	await openForAdmin.click();
	await studentPage.goto('/messages');
	const openForStudent = studentPage.locator('.messages-conversation-item', { hasText: `Start ${stamp}` }).first();
	await expect(openForStudent).toBeVisible();
	// conexiunea e gata când ambele pagini au cerut setările de timp real
	await page.waitForTimeout(1500);

	const badge = studentPage.locator('.messages-menu-badge').first();
	await expect(badge).toBeAttached();
	const unreadBefore = Number(await badge.textContent());

	// cursantul nu e în conversație: mesajul nou îi apare instant în listă și în contorul din meniu
	await page.getByLabel('Scrie un mesaj').fill(`Instant ${stamp}`);
	await page.keyboard.press('Enter');
	await expect(studentPage.locator('.messages-conversation-item', { hasText: `Instant ${stamp}` })).toBeVisible({ timeout: 3000 });
	await expect(badge).toHaveText(String(unreadBefore + 1), { timeout: 3000 });

	// cursantul deschide conversația: adminul vede instant „Văzut”
	await studentPage.locator('.messages-conversation-item', { hasText: `Instant ${stamp}` }).first().click();
	await expect(page.locator('.messages-message-status').last()).toHaveAttribute('title', /^Văzut/, { timeout: 3000 });

	// răspunsul cursantului apare instant în conversația deschisă a adminului
	await studentPage.getByLabel('Scrie un mesaj').fill(`Răspuns ${stamp}`);
	await studentPage.keyboard.press('Enter');
	await expect(page.locator('.messages-message', { hasText: `Răspuns ${stamp}` })).toBeVisible({ timeout: 3000 });
	await studentContext.close();
});
