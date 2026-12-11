import React from 'react';
import { useT } from '../../contexts/LanguageContextShared.js';
import './EventListNavigation.css';

export function EventListNavigation({ history, onChange }) {
	const t = useT();

	return (
		<div className="event-list-controls" role="group" aria-label={t('Afișare evenimente')}>
			<button type="button" className={history ? 'lms-btn-secondary' : 'lms-btn-primary'} aria-pressed={!history} onClick={() => onChange(false)}>
				{t('Active')}
			</button>
			<button type="button" className={history ? 'lms-btn-primary' : 'lms-btn-secondary'} aria-pressed={history} onClick={() => onChange(true)}>
				{t('Istoric')}
			</button>
		</div>
	);
}

export function EventListPagination({ page, lastPage, onChange, loading }) {
	const t = useT();
	if (lastPage <= 1 && page <= 1) return null;

	return (
		<nav className="event-list-controls event-list-pagination" aria-label={t('Paginare evenimente')}>
			<button type="button" className="lms-btn-secondary" disabled={loading || page <= 1} onClick={() => onChange(page - 1)}>
				{t('Anterior')}
			</button>
			<span>{t('Pagina {page} din {lastPage}', { page, lastPage })}</span>
			<button type="button" className="lms-btn-secondary" disabled={loading || page >= lastPage} onClick={() => onChange(page + 1)}>
				{t('Următor')}
			</button>
		</nav>
	);
}
