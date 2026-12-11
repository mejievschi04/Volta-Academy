import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { getLanguage, setLanguage } from '../src/i18n/languageStore.js';
import { translate } from '../src/i18n/translate.js';

describe('translate', () => {
	const previous = getLanguage();

	afterEach(() => {
		setLanguage(previous);
	});

	it('keeps the Romanian source when Romanian is selected', () => {
		setLanguage('ro');
		assert.equal(translate('Setări'), 'Setări');
	});

	it('returns the Russian phrase and fills placeholders', () => {
		setLanguage('ru');
		assert.equal(translate('Setări'), 'Настройки');
		assert.equal(translate('Cursuri'), 'Курсы');
		assert.equal(
			translate('Văzut de {seen} din {total}', { seen: 2, total: 5 }),
			'Просмотрено 2 из 5',
		);
	});

	it('falls back to the original string when a phrase is missing', () => {
		setLanguage('ru');
		assert.equal(translate('Text care nu e tradus'), 'Text care nu e tradus');
	});
});
