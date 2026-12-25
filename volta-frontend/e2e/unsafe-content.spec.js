import { test, expect } from '@playwright/test';

// Rulează modulul real servit de Vite, în Chrome: filtrarea depinde de felul în care citește browserul HTML-ul.
test('conținutul lecțiilor nu poate rula cod, dar păstrează video, PDF și stiluri', async ({ page }) => {
	await page.goto('/login');
	const result = await page.evaluate(async () => {
		const { normalizeRichTextMediaHtml, stripRichTextToPlain } = await import('/src/utils/richTextContent.js');
		const { safeUrl, safeFrameUrl } = await import('/src/utils/sanitizeHtml.js');
		window.pwned = 0;
		const attacks = [
			'<img src="x" onerror="window.pwned++">',
			'<img src=x/onerror=window.pwned++>',
			'<svg/onload=window.pwned++>',
			'<script>window.pwned++</script>',
			'<iframe srcdoc="<script>parent.pwned++</script>"></iframe>',
			'<iframe src="javascript:parent.pwned++"></iframe>',
			'<math><mtext><table><mglyph><style><!--</style><img title="--&gt;&lt;img src=1 onerror=window.pwned++&gt;">',
		];
		const host = document.createElement('div');
		document.body.appendChild(host);
		for (const attack of attacks) {
			stripRichTextToPlain(attack);
			const box = document.createElement('div');
			box.innerHTML = normalizeRichTextMediaHtml(attack);
			host.appendChild(box);
		}
		await new Promise((resolve) => { setTimeout(resolve, 800); });
		const good = normalizeRichTextMediaHtml(
			'<h2 style="text-align: center;">Titlu</h2>'
			+ '<figure data-lesson-video="true" data-src="https://youtu.be/abcdefgh"><iframe src="https://www.youtube-nocookie.com/embed/abcdefgh?rel=0" allow="autoplay" allowfullscreen="true"></iframe></figure>'
			+ '<figure data-rte-pdf="1"><iframe src="/storage/content-blocks/document/a.pdf#toolbar=0" style="height: 400px;"></iframe></figure>'
			+ '<iframe src="/storage/content-blocks/other/a.html"></iframe>'
			+ '<a href="https://example.test" target="_blank">x</a><a href="javascript:alert(1)">y</a>',
		);
		return {
			pwned: window.pwned,
			good,
			urls: [safeUrl('javascript:alert(1)'), safeUrl('java\nscript:alert(1)'), safeUrl('/storage/a.pdf'), safeFrameUrl('data:text/html,x'), safeFrameUrl('/storage/a.html')],
			text: stripRichTextToPlain('<p>Unu</p><p>doi &amp; trei</p>'),
		};
	});

	expect(result.pwned).toBe(0);
	expect(result.good).toContain('style="text-align: center;"');
	expect(result.good).toContain('youtube-nocookie.com/embed/abcdefgh');
	expect(result.good).toContain('allowfullscreen');
	expect(result.good).toContain('data-src="https://youtu.be/abcdefgh"');
	expect(result.good).toContain('a.pdf#toolbar=0');
	expect(result.good).toContain('target="_blank"');
	expect(result.good).not.toContain('a.html');
	expect(result.good).not.toContain('javascript:');
	expect(result.urls).toEqual(['', '', '/storage/a.pdf', '', '']);
	expect(result.text).toBe('Unu doi & trei');
});
