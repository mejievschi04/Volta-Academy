import React from 'react';
import { NavLink } from 'react-router-dom';
import { useT } from '../../contexts/LanguageContextShared.js';
import './TestsSectionTabs.css';

/** Pe telefon, tabul „Teste” are două secțiuni: testele de susținut și rezultatele. */
export default function TestsSectionTabs() {
	const t = useT();
	const linkClass = ({ isActive }) => `tests-section-tab${isActive ? ' is-active' : ''}`;
	return (
		<nav className="tests-section-tabs" aria-label={t('Secțiuni teste')}>
			<NavLink to="/monthly-tests" className={linkClass}>{t('Teste lunare')}</NavLink>
			<NavLink to="/exam-results" className={linkClass}>{t('Rezultate')}</NavLink>
		</nav>
	);
}
