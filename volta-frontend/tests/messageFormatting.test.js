import test from 'node:test';
import assert from 'node:assert/strict';
import { messagePlainText, messageToEditorHtml, hasInlineFormatting } from '../src/utils/messageFormatting.js';

test('textul simplu al unui mesaj formatat păstrează rândurile și decodează caracterele', () => {
	assert.equal(
		messagePlainText('<p><strong>Ședința</strong> e mâine</p><p>la <u>ora 9</u><br>&lt;sala 2&gt; &amp; online</p>', 'html'),
		'Ședința e mâine\nla ora 9\n<sala 2> & online',
	);
});

test('mesajele simple rămân neatinse, chiar dacă arată a HTML', () => {
	assert.equal(messagePlainText('  Text <b>simplu</b> ', 'text'), 'Text <b>simplu</b>');
	assert.equal(messagePlainText('Fără format'), 'Fără format');
});

test('un mesaj simplu intră în editor ca text, nu ca HTML', () => {
	assert.equal(messageToEditorHtml('a <b>\nb', 'text'), '<p>a &lt;b&gt;<br>b</p>');
	assert.equal(messageToEditorHtml('<p><em>x</em></p>', 'html'), '<p><em>x</em></p>');
	assert.equal(messageToEditorHtml('', 'text'), '');
});

test('recunoaște formatarea bold / cursiv / subliniat', () => {
	assert.equal(hasInlineFormatting('<p>a <strong>b</strong></p>'), true);
	assert.equal(hasInlineFormatting('<p>a<br>b</p>'), false);
});
