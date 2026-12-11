import React from 'react';

import { useT } from '../contexts/LanguageContextShared.js';
import { useTheme } from '../contexts/ThemeContextShared.js';
import './ThemePreferenceControl.css';

export default function ThemePreferenceControl({ className = '' }) {
	const { theme, setTheme } = useTheme();
	const t = useT();

	return (
		<div className={`va-theme-preference ${className}`.trim()} role="region" aria-label={t('Tema interfață')}>
			<div className="va-theme-preference-info">
				<span className="va-theme-preference-label">{t('Tema interfață')}</span>
				<p className="va-theme-preference-desc">
					{t('Alege rapid între modul luminos și modul întunecat.')}
				</p>
			</div>
			<div className="va-theme-segment" role="group" aria-label={t('Alege tema')}>
				<button
					type="button"
					className={`va-theme-segment-btn ${theme === 'light' ? 'active' : ''}`}
					onClick={() => setTheme('light')}
					aria-pressed={theme === 'light'}
				>
					{t('Luminos')}
				</button>
				<button
					type="button"
					className={`va-theme-segment-btn ${theme === 'dark' ? 'active' : ''}`}
					onClick={() => setTheme('dark')}
					aria-pressed={theme === 'dark'}
				>
					{t('Întunecat')}
				</button>
			</div>
		</div>
	);
}
