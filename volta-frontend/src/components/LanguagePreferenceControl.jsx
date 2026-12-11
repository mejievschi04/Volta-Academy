import React from 'react';
import { useLanguage, useT } from '../contexts/LanguageContextShared.js';

export default function LanguagePreferenceControl({ className = '' }) {
	const { lang, setLang } = useLanguage();
	const t = useT();

	return (
		<div className={`va-theme-preference ${className}`.trim()} role="region" aria-label={t('Limbă')}>
			<div className="va-theme-preference-info">
				<span className="va-theme-preference-label">{t('Limbă')}</span>
				<p className="va-theme-preference-desc">{t('Alege limba interfeței.')}</p>
			</div>
			<div className="va-theme-segment" role="group" aria-label={t('Alege limba')}>
				<button
					type="button"
					className={`va-theme-segment-btn ${lang === 'ro' ? 'active' : ''}`}
					onClick={() => setLang('ro')}
					aria-pressed={lang === 'ro'}
				>
					Română
				</button>
				<button
					type="button"
					className={`va-theme-segment-btn ${lang === 'ru' ? 'active' : ''}`}
					onClick={() => setLang('ru')}
					aria-pressed={lang === 'ru'}
				>
					Русский
				</button>
			</div>
		</div>
	);
}
