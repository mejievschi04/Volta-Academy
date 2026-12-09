import React, { useState, useEffect, useCallback, useRef } from 'react';
import { MagnifyingGlass, Plus, X } from '@phosphor-icons/react';
import { createPortal } from 'react-dom';
import { adminService } from '../../../services/api';

import { useToast } from '../../../contexts/ToastContextShared.js';
import { useScrollResetOnOpen } from '../../../hooks/useScrollResetOnOpen';
import { pickRegisteredUsers, formatPivotDate } from './adminEventParticipantsUtils';
import './AdminEventParticipantsModal.css';

/**
 * Modal unic: lista înscrișilor + bifă prezență (admin).
 * Adminul poate și pune manual cursanți în listă sau îi poate scoate.
 */
const AdminEventParticipantsModal = ({
	open,
	eventId,
	eventTitle,
	onClose,
	onUpdated,
	readOnly = false,
	inline = false,
}) => {
	const { error: showError, success: showSuccess } = useToast();
	const [event, setEvent] = useState(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState(null);
	const [savingUserId, setSavingUserId] = useState(null);
	const [search, setSearch] = useState('');
	const [candidates, setCandidates] = useState([]);
	const [searching, setSearching] = useState(false);
	const [addingUserId, setAddingUserId] = useState(null);
	const bodyRef = useRef(null);
	useScrollResetOnOpen(open, bodyRef);

	const loadEvent = useCallback(async () => {
		if (!eventId) return;
		try {
			setLoading(true);
			setError(null);
			const data = await adminService.getEvent(eventId);
			setEvent(data);
		} catch (e) {
			console.error(e);
			setError('Nu s-au putut încărca participanții');
			setEvent(null);
		} finally {
			setLoading(false);
		}
	}, [eventId]);

	useEffect(() => {
		if (!open) return;
		loadEvent();
	}, [open, loadEvent]);

	useEffect(() => {
		if (!open) {
			setEvent(null);
			setError(null);
			setSavingUserId(null);
			setSearch('');
			setCandidates([]);
			setAddingUserId(null);
		}
	}, [open]);

	// Căutarea cursanților de adăugat: pornește după o scurtă pauză în tastare.
	const query = search.trim();
	useEffect(() => {
		if (!open || readOnly || !eventId || query.length < 2) {
			setCandidates([]);
			setSearching(false);
			return undefined;
		}
		let cancelled = false;
		setSearching(true);
		const timer = setTimeout(async () => {
			try {
				const rows = await adminService.searchEventParticipantCandidates(eventId, query);
				if (!cancelled) setCandidates(rows);
			} catch (e) {
				console.error(e);
				if (!cancelled) setCandidates([]);
			} finally {
				if (!cancelled) setSearching(false);
			}
		}, 300);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [open, readOnly, eventId, query]);

	const applyParticipants = (data) => {
		const users = data.registered_users ?? pickRegisteredUsers(data);
		setEvent((prev) => ({
			...(prev || {}),
			registrations_count: data.registrations_count ?? prev?.registrations_count,
			attendance_count: data.attendance_count ?? prev?.attendance_count,
			registeredUsers: users,
			registered_users: users,
		}));
		onUpdated?.({
			registrations_count: data.registrations_count,
			attendance_count: data.attendance_count,
			registered_users: users,
		});
	};

	const handleAdd = async (candidate) => {
		if (readOnly || addingUserId != null || savingUserId != null) return;
		setAddingUserId(candidate.id);
		try {
			const data = await adminService.addEventParticipant(eventId, candidate.id);
			applyParticipants(data);
			setCandidates((prev) => prev.filter((u) => u.id !== candidate.id));
			showSuccess(`${candidate.name} a fost adăugat în listă`);
		} catch (e) {
			console.error(e);
			showError(e.response?.data?.message || 'Nu s-a putut adăuga cursantul');
		} finally {
			setAddingUserId(null);
		}
	};

	const handleRemove = async (user) => {
		if (readOnly || savingUserId != null || addingUserId != null) return;
		setSavingUserId(user.id);
		try {
			const data = await adminService.removeEventParticipant(eventId, user.id);
			applyParticipants(data);
		} catch (e) {
			console.error(e);
			showError(e.response?.data?.message || 'Nu s-a putut scoate cursantul din listă');
			await loadEvent();
		} finally {
			setSavingUserId(null);
		}
	};

	const handleAttendanceToggle = async (user, checked) => {
		if (readOnly || savingUserId != null) return;

		const prevAttended = Boolean(user.pivot?.attended);
		if (prevAttended === checked) return;

		setSavingUserId(user.id);
		setEvent((prev) => {
			if (!prev) return prev;
			const users = pickRegisteredUsers(prev).map((u) =>
				u.id === user.id
					? {
							...u,
							pivot: {
								...u.pivot,
								attended: checked,
								attended_at: checked ? new Date().toISOString() : null,
							},
						}
					: u,
			);
			return {
				...prev,
				registeredUsers: users,
				registered_users: users,
				attendance_count: Math.max(
					0,
					(prev.attendance_count ?? 0) + (checked ? 1 : -1),
				),
			};
		});

		try {
			const data = await adminService.setEventParticipantAttendance(eventId, user.id, checked);
			applyParticipants(data);
		} catch (e) {
			console.error(e);
			showError(e.response?.data?.message || 'Nu s-a putut actualiza prezența');
			await loadEvent();
		} finally {
			setSavingUserId(null);
		}
	};

	if (!open) return null;

	const registered = pickRegisteredUsers(event);
	const title = event?.title || eventTitle || 'Eveniment';
	const attendanceCount =
		event?.attendance_count ??
		registered.filter((u) => Boolean(u.pivot?.attended)).length;

	const portal = (
		<div
			className="admin-event-modal-overlay aev-participants-overlay"
			role="presentation"
		>
			<div
				className="admin-event-modal aev-participants-modal"
				role="dialog"
				aria-modal="true"
				aria-labelledby="aev-participants-title"
				onClick={(e) => e.stopPropagation()}
			>
				<div className="admin-event-modal-header">
					<div className="aev-participants-header-text">
						<h2 id="aev-participants-title" className="admin-event-modal-title">
							Înscriși
							<span className="aev-participants-count">({registered.length})</span>
						</h2>
						<p className="aev-participants-subtitle">{title}</p>
					</div>
					<button type="button" className="admin-event-modal-close va-close-btn" onClick={onClose} title="Închide" aria-label="Închide">
						<X size={18} weight="bold" aria-hidden="true" />
					</button>
				</div>

				<div ref={bodyRef} className="admin-event-modal-body aev-participants-body">
					{loading && (
						<div className="aev-participants-loading">
							<div className="lms-spinner" aria-hidden />
						</div>
					)}
					{error && !loading && <p className="aev-participants-error">{error}</p>}
					{!loading && !error && (
						<>
							<p className="aev-participants-intro">
								Bifează prezența pentru fiecare participant. Prezență confirmată:{' '}
								<strong>{attendanceCount}</strong>
								{readOnly ? ' (doar vizualizare)' : ''}.
							</p>
							{!readOnly && (
								<div className="aev-participants-add">
									<label className="aev-participants-add-label" htmlFor="aev-participants-search">
										Adaugă cursant în listă
									</label>
									<div className="aev-participants-search">
										<MagnifyingGlass size={16} aria-hidden="true" />
										<input
											id="aev-participants-search"
											type="search"
											className="admin-form-input"
											placeholder="Caută după nume sau email"
											value={search}
											onChange={(e) => setSearch(e.target.value)}
											autoComplete="off"
										/>
									</div>
									{query.length >= 2 && (
										searching && candidates.length === 0 ? (
											<p className="aev-participants-add-status">Se caută...</p>
										) : candidates.length === 0 ? (
											<p className="aev-participants-add-status">Niciun cursant neînscris găsit.</p>
										) : (
											<ul className="aev-participants-candidates">
												{candidates.map((c) => (
													<li key={c.id} className="aev-participants-candidate">
														<div className="aev-participants-user">
															<span className="aev-participants-name">{c.name}</span>
															<span className="aev-participants-email">{c.email}</span>
														</div>
														<button
															type="button"
															className="lms-btn-secondary lms-btn-sm"
															onClick={() => handleAdd(c)}
															disabled={addingUserId != null || savingUserId != null}
														>
															<Plus size={14} weight="bold" aria-hidden="true" />
															{addingUserId === c.id ? 'Se adaugă...' : 'Adaugă'}
														</button>
													</li>
												))}
											</ul>
										)
									)}
								</div>
							)}
							{registered.length === 0 ? (
								<p className="aev-participants-empty">Nicio înscriere încă.</p>
							) : (
								<ul className="aev-participants-list">
									{registered.map((u) => {
										const attended = Boolean(u.pivot?.attended);
										const busy = savingUserId === u.id;
										return (
											<li key={u.id} className="aev-participants-row">
												<div className="aev-participants-user">
													<span className="aev-participants-name">{u.name}</span>
													<span className="aev-participants-email">{u.email}</span>
													{formatPivotDate(u.pivot?.registered_at) ? (
														<span className="aev-participants-date">
															Înscris: {formatPivotDate(u.pivot.registered_at)}
														</span>
													) : null}
												</div>
												<label
													className={`aev-participants-check${readOnly ? ' is-readonly' : ''}`}
												>
													<input
														type="checkbox"
														checked={attended}
														disabled={readOnly || busy || savingUserId != null}
														onChange={(e) => handleAttendanceToggle(u, e.target.checked)}
														aria-label={`Prezență: ${u.name}`}
													/>
													<span className="aev-participants-check-label">Prezență</span>
												</label>
												{!readOnly && (
													<button
														type="button"
														className="aev-participants-remove"
														onClick={() => handleRemove(u)}
														disabled={busy || savingUserId != null || addingUserId != null}
														title="Scoate din listă"
														aria-label={`Scoate pe ${u.name} din listă`}
													>
														<X size={14} weight="bold" aria-hidden="true" />
													</button>
												)}
											</li>
										);
									})}
								</ul>
							)}
						</>
					)}
				</div>

				<div className="aev-participants-footer">
					<button type="button" className="admin-event-btn-secondary" onClick={onClose}>
						Închide
					</button>
				</div>
			</div>
		</div>
	);

	if (inline) return portal;
	return createPortal(portal, document.body);
};

export default AdminEventParticipantsModal;
