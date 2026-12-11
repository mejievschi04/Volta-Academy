import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, FileText, Warning, X } from '@phosphor-icons/react';
import {
	markNotificationRead,
	markAllPrimiteAsRead,
	removeNotificationFromHistoric,
	clearAllHistoric,
	getPrimiteFromApi,
	getIstoricList,
} from '../../utils/notificationInboxStorage';
import { useT } from '../../contexts/LanguageContextShared.js';
import { dateLocale } from '../../i18n/languageStore.js';
import './NotificationsDrawer.css';

function StudentRowIcon({ type }) {
	if (type === 'pending_exam') {
		return (
			<div className="va-notif-drawer-row-icon">
				<FileText size={20} weight="duotone" aria-hidden />
			</div>
		);
	}
	return (
		<div className="va-notif-drawer-row-icon">
			<Bell size={20} weight="duotone" aria-hidden />
		</div>
	);
}

function AdminRowIcon() {
	return (
		<div className="va-notif-drawer-row-icon va-notif-drawer-row-icon--warn">
			<Warning size={20} weight="duotone" aria-hidden />
		</div>
	);
}

const NotificationsDrawer = ({ open, onClose, variant, apiItems, loading, onLocalStateChange, onRefresh }) => {
	const t = useT();
	const isStudent = variant === 'student';
	const navigate = useNavigate();
	const [tab, setTab] = useState('primite');
	const [tick, setTick] = useState(0);

	const bump = useCallback(() => {
		setTick((t) => t + 1);
		onLocalStateChange?.();
	}, [onLocalStateChange]);

	const [previousOpen, setPreviousOpen] = useState(open);
	if (previousOpen !== open) {
		setPreviousOpen(open);
		if (open) setTab('primite');
	}

	useEffect(() => {
		if (!open) return;
		const onKey = (e) => {
			if (e.key === 'Escape') onClose();
		};
		document.addEventListener('keydown', onKey);
		return () => document.removeEventListener('keydown', onKey);
	}, [open, onClose]);

	const primite = useMemo(() => getPrimiteFromApi(apiItems, variant), [apiItems, variant, tick]);
	const istoric = useMemo(() => getIstoricList(variant), [variant, tick]);

	const handleReadStudent = useCallback(
		async (notif) => {
			await markNotificationRead(variant, notif);
			bump();
			onRefresh?.();
			setTab('istoric');
			if (notif.link && String(notif.link).startsWith('/')) {
				onClose();
				navigate(notif.link);
			}
		},
		[variant, bump, onClose, navigate, onRefresh]
	);

	const handleReadAdmin = useCallback(
		async (notif) => {
			await markNotificationRead(variant, notif);
			bump();
			onRefresh?.();
			setTab('istoric');
			const href =
				typeof notif.action_url === 'string' && notif.action_url.startsWith('/')
					? notif.action_url
					: null;
			if (href) {
				onClose();
				navigate(href);
			}
		},
		[variant, bump, onClose, navigate, onRefresh]
	);

	const handleDeleteHistoric = useCallback(
		(id) => {
			removeNotificationFromHistoric(variant, id);
			bump();
		},
		[variant, bump]
	);

	const handleMarkAllRead = useCallback(async () => {
		await markAllPrimiteAsRead(variant, apiItems);
		bump();
		onRefresh?.();
		setTab('istoric');
	}, [variant, apiItems, bump, onRefresh]);

	const handleClearHistoric = useCallback(() => {
		if (
			!window.confirm(
				t('Sigur vrei să golești istoricul? Toate intrările vor fi eliminate și nu vor mai apărea la Primite.')
			)
		) {
			return;
		}
		clearAllHistoric(variant);
		bump();
	}, [variant, bump, t]);

	if (!open) return null;

	const portalTarget = typeof document !== 'undefined' ? document.body : null;
	if (!portalTarget) return null;

	const title = t('Notificări');
	const subtitle = isStudent ? t('Primite și istoric') : t('Alerte și mesaje pentru echipă');

	const content = (
		<>
			<button type="button" className="va-notif-drawer-backdrop" aria-label={t('Închide')} onClick={onClose} />
			<div
				className="va-notif-drawer-panel"
				role="dialog"
				aria-modal="true"
				aria-labelledby="va-notif-drawer-title"
			>
				<header className="va-notif-drawer-header">
					<div>
						<h2 id="va-notif-drawer-title" className="va-notif-drawer-title">
							{title}
						</h2>
						<p className="va-notif-drawer-sub">{subtitle}</p>
					</div>
					<button type="button" className="va-notif-drawer-close va-close-btn" onClick={onClose} aria-label={t('Închide')}>
						<X size={18} weight="bold" aria-hidden="true" />
					</button>
				</header>

				<div className="va-notif-drawer-tabs" role="tablist">
					<button
						type="button"
						role="tab"
						aria-selected={tab === 'primite'}
						className={`va-notif-drawer-tab ${tab === 'primite' ? 'is-active' : ''}`}
						onClick={() => setTab('primite')}
					>
						{t('Primite')}
						{primite.length > 0 && <span className="va-notif-drawer-tab-count">{primite.length}</span>}
					</button>
					<button
						type="button"
						role="tab"
						aria-selected={tab === 'istoric'}
						className={`va-notif-drawer-tab ${tab === 'istoric' ? 'is-active' : ''}`}
						onClick={() => setTab('istoric')}
					>
						{t('Istoric')}
						{istoric.length > 0 && <span className="va-notif-drawer-tab-count va-notif-drawer-tab-count--muted">{istoric.length}</span>}
					</button>
				</div>

				<div className="va-notif-drawer-body">
					{loading ? (
						<p className="va-notif-drawer-empty">{t('Se încarcă…')}</p>
					) : tab === 'primite' ? (
						primite.length === 0 ? (
							<p className="va-notif-drawer-empty">
								{isStudent ? t('Nu ai notificări noi în primite.') : t('Nu există notificări noi în primite.')}
							</p>
						) : (
							<>
							<div className="va-notif-drawer-toolbar">
								<button type="button" className="va-notif-drawer-toolbar-btn" onClick={handleMarkAllRead}>
									{t('Marchează toate ca citite')}
								</button>
							</div>
							<ul className="va-notif-drawer-list">
								{primite.map((notif) => {
									if (isStudent) {
										const inner = (
											<>
												<StudentRowIcon type={notif.type} />
												<div className="va-notif-drawer-row-text">
													<div className="va-notif-drawer-row-title">{notif.title}</div>
													{notif.message ? <div className="va-notif-drawer-row-meta">{notif.message}</div> : null}
													{notif.created_at ? (
														<div className="va-notif-drawer-row-time">
															{new Date(notif.created_at).toLocaleString(dateLocale(), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
														</div>
													) : null}
												</div>
											</>
										);
										return (
											<li key={notif.id}>
												<button
													type="button"
													className="va-notif-drawer-row va-notif-drawer-row--action"
													onClick={() => handleReadStudent(notif)}
												>
													{inner}
												</button>
											</li>
										);
									}
									const inner = (
										<>
											<AdminRowIcon />
											<div className="va-notif-drawer-row-text">
												<div className="va-notif-drawer-row-title">{notif.title}</div>
												{notif.description ? (
													<div className="va-notif-drawer-row-meta">{notif.description}</div>
												) : null}
												{notif.created_at ? (
													<div className="va-notif-drawer-row-time">
														{new Date(notif.created_at).toLocaleString(dateLocale())}
													</div>
												) : null}
											</div>
										</>
									);
									return (
										<li key={notif.id}>
											<button
												type="button"
												className="va-notif-drawer-row va-notif-drawer-row--action"
												onClick={() => handleReadAdmin(notif)}
											>
												{inner}
											</button>
										</li>
									);
								})}
							</ul>
							</>
						)
					) : istoric.length === 0 ? (
						<p className="va-notif-drawer-empty">
							{t('Istoricul este gol. După ce citești notificările din Primite, apar aici; le poți șterge manual sau goli tot istoricul.')}
						</p>
					) : (
						<>
						<div className="va-notif-drawer-toolbar va-notif-drawer-toolbar--end">
							<button
								type="button"
								className="va-notif-drawer-toolbar-btn va-notif-drawer-toolbar-btn--danger"
								onClick={handleClearHistoric}
							>
								{t('Golește istoricul')}
							</button>
						</div>
						<ul className="va-notif-drawer-list">
							{istoric.map((entry) => (
								<li key={entry.id} className="va-notif-drawer-historic-item">
									<div className="va-notif-drawer-row va-notif-drawer-row--static">
										{isStudent ? <StudentRowIcon type={entry.type} /> : <AdminRowIcon />}
										<div className="va-notif-drawer-row-text">
											<div className="va-notif-drawer-row-title">{entry.title}</div>
											{entry.subtitle ? <div className="va-notif-drawer-row-meta">{entry.subtitle}</div> : null}
											<div className="va-notif-drawer-row-time">
												{t('Citită: {when}', { when: entry.readAt ? new Date(entry.readAt).toLocaleString(dateLocale()) : '—' })}
											</div>
										</div>
									</div>
									<div className="va-notif-drawer-historic-actions">
										{entry.link ? (
											<Link to={entry.link} className="va-notif-drawer-link" onClick={onClose}>
												{t('Deschide')}
											</Link>
										) : null}
										<button
											type="button"
											className="va-notif-drawer-delete"
											onClick={() => handleDeleteHistoric(entry.id)}
										>
											{t('Șterge')}
										</button>
									</div>
								</li>
							))}
						</ul>
						</>
					)}
				</div>
			</div>
		</>
	);

	return createPortal(content, portalTarget);
};

export default NotificationsDrawer;
