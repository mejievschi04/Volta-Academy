import React, { useEffect, useMemo, useState } from 'react';
import { MagnifyingGlass, Trash, X } from '@phosphor-icons/react';

import Modal from '../../common/Modal';
import ConfirmModal from '../../common/ConfirmModal';
import { adminService } from '../../../services/api';
import { useToast } from '../../../contexts/ToastContextShared.js';
import { LEAVING_STATUSES, formatDate, formatDateTime, progressLabel, scoreLabel, today } from './internshipFormat';

const EMPTY = {
	phone: '',
	group_id: '',
	team_id: '',
	final_team_id: '',
	position: '',
	sector: '',
	status: 'active',
	mentor_id: '',
	started_at: '',
	due_at: '',
	notes: '',
};

const fromInternship = (row) => ({
	phone: row.phone || '',
	group_id: row.group?.id ? String(row.group.id) : '',
	team_id: row.team?.id ? String(row.team.id) : '',
	final_team_id: row.final_team?.id ? String(row.final_team.id) : '',
	position: row.position || '',
	sector: row.sector || '',
	status: row.status,
	mentor_id: row.mentor?.id ? String(row.mentor.id) : '',
	started_at: row.started_at || '',
	due_at: row.due_at || '',
	notes: row.notes || '',
});

const toPayload = (form) => Object.fromEntries(
	Object.entries(form).map(([key, value]) => [key, value === '' ? null : value])
);

const apiMessage = (error, fallback) => {
	const data = error?.response?.data;
	const first = data?.errors && Object.values(data.errors)[0];
	return (Array.isArray(first) ? first[0] : null) || data?.message || fallback;
};

/**
 * Pornirea și editarea unui stagiu, cu istoricul statutului. `internshipId` lipsă = stagiu nou.
 * `defaultGroupId` = grupa deschisă pe pagină. Termenul necompletat se ia din grupă.
 */
const InternshipFormModal = ({ open, internshipId, options, defaultGroupId = '', canEdit, onClose, onSaved }) => {
	const { success: showSuccess, error: showError } = useToast();
	const [form, setForm] = useState(EMPTY);
	// echipa de după stagiu a grupei alese, ca valoare implicită
	const groupFinalTeam = useMemo(() => {
		const teamId = (options?.groups || []).find((group) => String(group.id) === form.group_id)?.final_team_id;
		return teamId ? (options?.teams || []).find((team) => team.id === teamId) || null : null;
	}, [options, form.group_id]);
	const [detail, setDetail] = useState(null);
	const [fetching, setFetching] = useState(false);
	const [saving, setSaving] = useState(false);
	const [statusNote, setStatusNote] = useState('');
	const [suspend, setSuspend] = useState(false);
	const [confirmDelete, setConfirmDelete] = useState(false);
	const [search, setSearch] = useState('');
	const [candidates, setCandidates] = useState([]);
	const [students, setStudents] = useState([]); // stagiu nou: unul sau mai mulți cursanți deodată

	const editing = Boolean(internshipId);
	const current = detail?.internship;
	// până sosesc datele stagiului, formularul nu se arată: altfel s-ar putea edita valori vechi
	const loading = fetching || (editing && detail?.internship?.id !== internshipId);
	const statusChanged = editing && current && form.status !== current.status;

	useEffect(() => {
		if (!open) return;
		setStatusNote('');
		setSuspend(false);
		setSearch('');
		setCandidates([]);
		setStudents([]);
		setDetail(null);
		if (!internshipId) {
			setForm({ ...EMPTY, started_at: today(), group_id: defaultGroupId ? String(defaultGroupId) : '' });
			return;
		}
		let cancelled = false;
		setFetching(true);
		adminService.getInternship(internshipId)
			.then((data) => {
				if (cancelled) return;
				setDetail(data);
				setForm(fromInternship(data.internship));
			})
			.catch((error) => !cancelled && showError(apiMessage(error, 'Nu s-a putut încărca stagiul.')))
			.finally(() => !cancelled && setFetching(false));
		return () => { cancelled = true; };
		// grupa aleasă la deschidere nu redeschide formularul
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open, internshipId, showError]);

	useEffect(() => {
		if (editing) return undefined;
		const query = search.trim();
		if (query.length < 2) {
			setCandidates([]);
			return undefined;
		}
		let cancelled = false;
		const timer = window.setTimeout(() => {
			adminService.getInternshipCandidates(query)
				.then((rows) => !cancelled && setCandidates(Array.isArray(rows) ? rows : []))
				.catch(() => !cancelled && setCandidates([]));
		}, 250);
		return () => {
			cancelled = true;
			window.clearTimeout(timer);
		};
	}, [search, editing]);

	const set = (field) => (event) => setForm((prev) => ({ ...prev, [field]: event.target.value }));

	const statuses = useMemo(() => Object.entries(options?.statuses || {}), [options]);
	const positions = useMemo(() => Object.entries(options?.positions || {}), [options]);
	const sectors = useMemo(() => Object.entries(options?.sectors || {}), [options]);

	const pickStudent = (row) => {
		const next = students.some((picked) => picked.id === row.id) ? students : [...students, row];
		setStudents(next);
		setSearch('');
		setCandidates([]);
		// un singur cursant: magazinul se ia din echipa lui. Mai mulți: fiecare își păstrează magazinul
		// (serverul îl ia din echipa fiecăruia), dacă adminul nu alege unul comun.
		setForm((prev) => {
			if (next.length === 1) return { ...prev, team_id: prev.team_id || (row.team_id ? String(row.team_id) : '') };
			const autoFilled = prev.team_id && String(next[0].team_id || '') === prev.team_id;
			return autoFilled ? { ...prev, team_id: '' } : prev;
		});
	};
	const unpickStudent = (id) => setStudents((prev) => prev.filter((picked) => picked.id !== id));
	const visibleCandidates = candidates.filter((row) => !students.some((picked) => picked.id === row.id));

	const submit = async (event) => {
		event.preventDefault();
		if (!editing && students.length === 0) {
			showError('Alege cel puțin un cursant.');
			return;
		}
		setSaving(true);
		try {
			const payload = toPayload(form);
			if (!editing) {
				// fiecare cursant primește stagiul lui; telefonul se completează doar când e unul singur
				const shared = students.length > 1 ? { ...payload, phone: null } : payload;
				const failed = [];
				let assigned = 0;
				for (const picked of students) {
					try {
						const result = await adminService.createInternship({ ...shared, user_id: picked.id });
						assigned = Number(result?.assigned_courses || 0);
					} catch (error) {
						failed.push(`${picked.name}: ${apiMessage(error, 'nu s-a putut porni')}`);
					}
				}
				const started = students.length - failed.length;
				if (started > 0) {
					const courses = `${assigned} ${assigned === 1 ? 'curs' : 'cursuri'} ale grupei`;
					showSuccess(started === 1
						? `Stagiul a pornit.${assigned > 0 ? ` A primit ${courses}.` : ''}`
						: `${started} stagii au pornit.${assigned > 0 ? ` Fiecare a primit ${courses}.` : ''}`);
				}
				if (failed.length > 0) {
					showError(failed.join(' · '));
					setStudents((prev) => prev.filter((picked) => failed.some((line) => line.startsWith(`${picked.name}:`))));
					if (started > 0) onSaved({ keepOpen: true });
					return;
				}
				onSaved();
				return;
			}
			const result = await adminService.updateInternship(internshipId, {
				...payload,
				status_note: statusChanged ? statusNote.trim() || null : null,
				suspend_account: statusChanged && LEAVING_STATUSES.includes(form.status) && suspend,
			});
			const assigned = Number(result?.assigned_courses || 0);
			showSuccess(assigned > 0
				? `Stagiul e salvat. Programul grupei i-a fost atribuit: ${assigned} ${assigned === 1 ? 'curs' : 'cursuri'}.`
				: 'Stagiul e salvat.');
			onSaved();
		} catch (error) {
			showError(apiMessage(error, 'Stagiul nu a putut fi salvat.'));
		} finally {
			setSaving(false);
		}
	};

	const remove = async () => {
		setSaving(true);
		try {
			await adminService.deleteInternship(internshipId);
			showSuccess('Stagiul a fost șters. Contul și cursurile rămân.');
			setConfirmDelete(false);
			onSaved();
		} catch (error) {
			showError(apiMessage(error, 'Stagiul nu a putut fi șters.'));
		} finally {
			setSaving(false);
		}
	};

	const label = (list, key) => list.find(([id]) => id === key)?.[1] || key;
	const progress = progressLabel(current?.progress);
	const score = scoreLabel(current?.final_score);

	return (
		<>
			<Modal
				isOpen={open}
				onClose={onClose}
				ariaLabelledby="internship-modal-title"
				className="va-dialog-overlay"
				unstyledContent
			>
				<form onSubmit={submit} className="va-dialog va-dialog--wide internship-dialog" autoComplete="off">
					<header className="va-dialog__header">
						<h2 id="internship-modal-title" className="va-dialog__title">
							{editing ? (current?.user?.name || 'Stagiu') : 'Stagiar nou'}
						</h2>
						<button type="button" className="va-close-btn" onClick={onClose} aria-label="Închide">
							<X size={18} weight="bold" aria-hidden="true" />
						</button>
					</header>

					<div className="va-dialog__body">
						{loading ? (
							<div className="lms-dashboard-loading"><div className="lms-spinner" /></div>
						) : (
							<fieldset className="internship-dialog__fields" disabled={!canEdit || saving}>
								{editing && current && (
									<dl className="internship-dialog__facts">
										<div><dt>Email</dt><dd>{current.user?.email || '—'}</dd></div>
										<div>
											<dt>Program</dt>
											<dd>{progress ? `${progress.completed} din ${progress.total} cursuri` : current.group ? 'Grupa n-are cursuri' : 'Fără grupă'}</dd>
										</div>
										<div><dt>Evaluare finală</dt><dd>{score ? score.text : current.final_test ? 'Nesusținută' : '—'}</dd></div>
										<div>
											<dt>Platforma</dt>
											<dd>{current.user?.never_logged_in ? 'N-a intrat încă' : 'A intrat'}</dd>
										</div>
									</dl>
								)}

								{!editing && (
									<div className="va-field internship-dialog__student">
										<label htmlFor="internship-student">Cursanți</label>
										{students.length > 0 && (
											<ul className="va-list" aria-label="Cursanți aleși">
												{students.map((picked) => (
													<li key={picked.id}>
														<span className="internship-dialog__candidate">
															<b>{picked.name}</b>
															<small>{picked.email}</small>
															{picked.suspended && <small className="internship-dialog__suspended">Cont suspendat: se reactivează când pornești stagiul</small>}
														</span>
														<button type="button" className="lms-btn-secondary lms-btn-sm" onClick={() => unpickStudent(picked.id)} aria-label={`Scoate ${picked.name}`}>
															Scoate
														</button>
													</li>
												))}
											</ul>
										)}
										<div className="internship-dialog__search">
											<MagnifyingGlass size={18} aria-hidden="true" />
											<input
												id="internship-student"
												type="search"
												className="admin-form-input"
												placeholder={students.length > 0 ? 'Mai adaugă un cursant' : 'Caută după nume sau email'}
												value={search}
												onChange={(event) => setSearch(event.target.value)}
												data-modal-initial-focus
											/>
										</div>
										<p className="va-field__hint">Poți alege mai mulți cursanți deodată. Apar doar cei care nu au deja un stagiu în curs.</p>
										{visibleCandidates.length > 0 && (
											<ul className="va-list va-list--scroll" aria-label="Cursanți găsiți">
												{visibleCandidates.map((row) => (
													<li key={row.id}>
														<span className="internship-dialog__candidate">
															<b>{row.name}</b>
															<small>{row.email}{row.suspended ? ' · cont suspendat' : ''}</small>
														</span>
														<button type="button" className="lms-btn-secondary lms-btn-sm" onClick={() => pickStudent(row)}>
															Alege
														</button>
													</li>
												))}
											</ul>
										)}
									</div>
								)}

								<div className="va-form-grid">
									<div className="va-field va-field--full">
										<label htmlFor="internship-group">Grupă</label>
										<select id="internship-group" className="admin-form-input" value={form.group_id} onChange={set('group_id')} required={!editing}>
											<option value="" disabled={!editing}>{editing ? 'Fără grupă' : 'Alege grupa'}</option>
											{(options?.groups || []).map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
										</select>
										<p className="va-field__hint">Primește cursurile grupei. Când le termină și trece evaluarea finală, stagiul se încheie singur.</p>
									</div>
									<div className="va-field">
										<label htmlFor="internship-position">Post</label>
										<select id="internship-position" className="admin-form-input" value={form.position} onChange={set('position')} required>
											<option value="" disabled>Alege postul</option>
											{positions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
										</select>
									</div>
									<div className="va-field">
										<label htmlFor="internship-team">Magazin</label>
										<select id="internship-team" className="admin-form-input" value={form.team_id} onChange={set('team_id')}>
											<option value="">{!editing && students.length > 1 ? 'Al fiecăruia (din echipa lui)' : 'Neales'}</option>
											{(options?.teams || []).map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
										</select>
									</div>
									<div className="va-field va-field--full">
										<label htmlFor="internship-final-team">Echipa după stagiu</label>
										<select id="internship-final-team" className="admin-form-input" value={form.final_team_id} onChange={set('final_team_id')}>
											<option value="">{groupFinalTeam ? `Ca la grupă (${groupFinalTeam.name})` : 'Ca la grupă (nicio echipă)'}</option>
											{(options?.teams || []).map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
										</select>
										<p className="va-field__hint">Când își încheie stagiul, trece singur în această echipă: primește cursurile ei și iese din echipele de dinainte.</p>
									</div>
									{(editing || students.length <= 1) && <div className="va-field">
										<label htmlFor="internship-phone">Telefon <span className="va-field__optional">(opțional)</span></label>
										<input
											id="internship-phone"
											type="tel"
											className="admin-form-input"
											maxLength={32}
											pattern="[0-9\+\(\)\-\s]*"
											title="Doar cifre, spații, +, - și paranteze"
											value={form.phone}
											onChange={set('phone')}
											placeholder="069 123 456"
										/>
									</div>}
									{editing && (
										<div className="va-field">
											<label htmlFor="internship-status">Statut</label>
											<select id="internship-status" className="admin-form-input" value={form.status} onChange={set('status')}>
												{statuses.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
											</select>
										</div>
									)}

									{statusChanged && (
										<div className="va-field va-field--full">
											<label htmlFor="internship-status-note">
												Motivul schimbării <span className="va-field__optional">(opțional)</span>
											</label>
											<input
												id="internship-status-note"
												type="text"
												className="admin-form-input"
												maxLength={500}
												value={statusNote}
												onChange={(event) => setStatusNote(event.target.value)}
												placeholder={`${label(statuses, current.status)} → ${label(statuses, form.status)}`}
											/>
											{LEAVING_STATUSES.includes(form.status) && (
												<label className="va-check internship-dialog__suspend">
													<input type="checkbox" checked={suspend} onChange={(event) => setSuspend(event.target.checked)} />
													Suspendă și contul, ca să nu mai intre pe platformă
												</label>
											)}
										</div>
									)}
								</div>

								<details className="internship-dialog__more">
									<summary>Mai multe detalii</summary>
									<div className="va-form-grid">
										<div className="va-field">
											<label htmlFor="internship-sector">Sector</label>
											<select id="internship-sector" className="admin-form-input" value={form.sector} onChange={set('sector')}>
												<option value="">Fără sector</option>
												{sectors.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
											</select>
										</div>
										<div className="va-field">
											<label htmlFor="internship-mentor">Responsabil</label>
											<select id="internship-mentor" className="admin-form-input" value={form.mentor_id} onChange={set('mentor_id')}>
												<option value="">Nimeni</option>
												{(options?.mentors || []).map((mentor) => <option key={mentor.id} value={mentor.id}>{mentor.name}</option>)}
											</select>
										</div>
										<div className="va-field">
											<label htmlFor="internship-started">Start</label>
											<input id="internship-started" type="date" className="admin-form-input" value={form.started_at} onChange={set('started_at')} />
										</div>
										<div className="va-field">
											<label htmlFor="internship-due">Termen (DDL)</label>
											<input id="internship-due" type="date" className="admin-form-input" min={form.started_at || undefined} value={form.due_at} onChange={set('due_at')} />
											{!editing && <p className="va-field__hint">Gol = termenul grupei.</p>}
										</div>
										<div className="va-field va-field--full">
											<label htmlFor="internship-notes">Note</label>
											<textarea id="internship-notes" rows={3} value={form.notes} onChange={set('notes')} placeholder="Ex: transferat la Volta 3, revine vara" />
										</div>
									</div>
								</details>
							</fieldset>
						)}

						{editing && detail?.history?.length > 0 && (
							<section className="internship-dialog__history" aria-labelledby="internship-history-title">
								<h3 id="internship-history-title" className="va-dialog__section-title">Istoric statut</h3>
								<ol>
									{detail.history.map((change) => (
										<li key={change.id}>
											<b>
												{change.from_status ? `${label(statuses, change.from_status)} → ` : 'Pornit: '}
												{label(statuses, change.to_status)}
											</b>
											<small>
												{formatDateTime(change.created_at)}
												{change.author ? ` · ${change.author}` : ''}
											</small>
											{change.note && <q>{change.note}</q>}
										</li>
									))}
								</ol>
							</section>
						)}

						{editing && detail?.other_internships?.length > 0 && (
							<section className="internship-dialog__history" aria-labelledby="internship-other-title">
								<h3 id="internship-other-title" className="va-dialog__section-title">Stagii anterioare</h3>
								<ol>
									{detail.other_internships.map((row) => (
										<li key={row.id}>
											<b>{label(positions, row.position)} · {label(statuses, row.status)}</b>
											<small>
												{formatDate(row.started_at)} – {formatDate(row.ended_at)}
												{row.team ? ` · ${row.team.name}` : ''}
											</small>
										</li>
									))}
								</ol>
							</section>
						)}
					</div>

					<footer className="va-dialog__footer">
						{editing && canEdit && (
							<button
								type="button"
								className="lms-btn-secondary internship-dialog__delete"
								onClick={() => setConfirmDelete(true)}
								disabled={saving || loading}
							>
								<Trash size={16} aria-hidden="true" />
								Șterge stagiul
							</button>
						)}
						<button type="button" className="lms-btn-secondary" onClick={onClose}>
							{canEdit ? 'Anulează' : 'Închide'}
						</button>
						{canEdit && (
							<button type="submit" className="va-btn-save lms-btn-primary" disabled={saving || loading}>
								{saving ? 'Se salvează…' : editing ? 'Salvează' : students.length > 1 ? `Pornește stagiul (${students.length})` : 'Pornește stagiul'}
							</button>
						)}
					</footer>
				</form>
			</Modal>

			<ConfirmModal
				open={confirmDelete}
				onClose={() => setConfirmDelete(false)}
				onConfirm={remove}
				title="Șterge stagiul"
				message="Se șterge doar evidența stagiului și istoricul lui. Contul cursantului, cursurile atribuite și rezultatele rămân. Dacă stagiarul a plecat, schimbă mai bine statutul, ca să rămână în istoric."
				confirmLabel="Șterge"
				loading={saving}
			/>
		</>
	);
};

export default InternshipFormModal;
