import React, { useEffect, useMemo, useState } from 'react';
import { MagnifyingGlass, Trash, X } from '@phosphor-icons/react';

import Modal from '../../common/Modal';
import ConfirmModal from '../../common/ConfirmModal';
import { adminService } from '../../../services/api';
import { useToast } from '../../../contexts/ToastContextShared.js';

const apiMessage = (error, fallback) => {
	const data = error?.response?.data;
	const first = data?.errors && Object.values(data.errors)[0];
	return (Array.isArray(first) ? first[0] : null) || data?.message || fallback;
};

const normalize = (value) => value.toLocaleLowerCase('ro-RO').normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/**
 * O grupă de stagiu: nume, cursuri, examen final, termen și echipa de după. Cine termină cursurile
 * și trece examenul își încheie singur stagiul și intră în echipă. `group` lipsă = grupă nouă.
 */
const InternshipGroupModal = ({ open, group, options, canEdit, onClose, onSaved, onDeleted }) => {
	const { success: showSuccess, error: showError } = useToast();
	const [name, setName] = useState('');
	const [finalChoice, setFinalChoice] = useState(''); // 'test:ID', 'exam:ID' sau ''
	const [finalTeamId, setFinalTeamId] = useState('');
	const [dueAt, setDueAt] = useState('');
	const [courseIds, setCourseIds] = useState([]);
	const [courseSearch, setCourseSearch] = useState('');
	const [saving, setSaving] = useState(false);
	const [confirmDelete, setConfirmDelete] = useState(false);
	const editing = Boolean(group?.id);

	useEffect(() => {
		if (!open) return;
		setName(group?.name || '');
		setFinalChoice(group?.final_test?.id ? `test:${group.final_test.id}` : group?.final_exam?.id ? `exam:${group.final_exam.id}` : '');
		setFinalTeamId(group?.final_team?.id ? String(group.final_team.id) : '');
		setDueAt(group?.due_at || '');
		setCourseIds((group?.courses || []).map((course) => course.id));
		setCourseSearch('');
	}, [open, group]);

	const coursesById = useMemo(() => {
		const map = new Map();
		(options?.courses || []).forEach((course) => map.set(course.id, course));
		// un curs al grupei care între timp nu mai e publicat rămâne în listă, ca să poată fi scos
		(group?.courses || []).forEach((course) => !map.has(course.id) && map.set(course.id, course));
		return map;
	}, [options, group]);

	const found = useMemo(() => {
		const query = normalize(courseSearch.trim());
		if (!query) return [];
		return (options?.courses || [])
			.filter((course) => !courseIds.includes(course.id) && normalize(course.title).includes(query))
			.slice(0, 30);
	}, [options, courseIds, courseSearch]);

	// grupele mutate din programele vechi pot avea încă un test final; se păstrează până alegi un examen
	const legacyTest = group?.final_test || null;

	const addFromMap = (event) => {
		const map = (options?.course_maps || []).find((row) => String(row.id) === event.target.value);
		event.target.value = '';
		if (!map) return;
		// doar cursurile publicate ale mapei, fără cele deja în grupă
		const published = map.course_ids.filter((id) => (options?.courses || []).some((course) => course.id === id));
		setCourseIds((prev) => [...prev, ...published.filter((id) => !prev.includes(id))]);
	};

	const submit = async (event) => {
		event.preventDefault();
		setSaving(true);
		try {
			const payload = {
				name: name.trim(),
				course_ids: courseIds,
				final_test_id: finalChoice.startsWith('test:') ? Number(finalChoice.slice(5)) : null,
				final_exam_id: finalChoice.startsWith('exam:') ? Number(finalChoice.slice(5)) : null,
				final_team_id: finalTeamId || null,
				due_at: dueAt || null,
			};
			const result = editing
				? await adminService.updateInternshipGroup(group.id, payload)
				: await adminService.createInternshipGroup(payload);
			showSuccess(editing ? 'Grupa e salvată.' : 'Grupa e creată.');
			onSaved(result?.group);
		} catch (error) {
			showError(apiMessage(error, 'Grupa nu a putut fi salvată.'));
		} finally {
			setSaving(false);
		}
	};

	const remove = async () => {
		setSaving(true);
		try {
			await adminService.deleteInternshipGroup(group.id);
			showSuccess('Grupa a fost ștearsă.');
			setConfirmDelete(false);
			onDeleted();
		} catch (error) {
			showError(apiMessage(error, 'Grupa nu a putut fi ștearsă.'));
		} finally {
			setSaving(false);
		}
	};

	return (
		<>
			<Modal
				isOpen={open}
				onClose={onClose}
				ariaLabelledby="internship-group-modal-title"
				className="va-dialog-overlay"
				unstyledContent
			>
				<form onSubmit={submit} className="va-dialog va-dialog--wide internship-dialog" autoComplete="off">
					<header className="va-dialog__header">
						<h2 id="internship-group-modal-title" className="va-dialog__title">
							{editing ? group.name : 'Grupă nouă'}
						</h2>
						<button type="button" className="va-close-btn" onClick={onClose} aria-label="Închide">
							<X size={18} weight="bold" aria-hidden="true" />
						</button>
					</header>

					<div className="va-dialog__body">
						<fieldset className="internship-dialog__fields" disabled={!canEdit || saving}>
							<p className="internship-dialog__lead">
								Stagiarii din grupă primesc cursurile ei. Cine le termină și trece evaluarea finală
								își încheie singur stagiul și trece în echipa aleasă mai jos.
							</p>

							<div className="va-form-grid">
								<div className="va-field va-field--full">
									<label htmlFor="internship-group-name">Numele grupei</label>
									<input
										id="internship-group-name"
										type="text"
										className="admin-form-input"
										maxLength={120}
										required
										value={name}
										onChange={(event) => setName(event.target.value)}
										placeholder="Ex: Vânzători – ianuarie"
										data-modal-initial-focus
									/>
								</div>

								<div className="va-field va-field--full internship-group-courses">
									<h3 className="va-dialog__section-title" id="internship-group-courses-title">
										Cursuri ({courseIds.length})
									</h3>
									{courseIds.length === 0 ? (
										<p className="va-list__empty">Niciun curs încă. Adaugă dintr-o mapă sau caută mai jos.</p>
									) : (
										<ol className="va-list va-list--scroll" aria-labelledby="internship-group-courses-title">
											{courseIds.map((id) => {
												const title = coursesById.get(id)?.title || `Curs #${id}`;
												return (
													<li key={id}>
														<span>{title}</span>
														<button
															type="button"
															className="lms-btn-secondary lms-btn-sm"
															onClick={() => setCourseIds((prev) => prev.filter((value) => value !== id))}
															aria-label={`Scoate ${title}`}
														>
															Scoate
														</button>
													</li>
												);
											})}
										</ol>
									)}
									<div className="internship-group-courses__add">
										<select
											className="admin-form-input"
											aria-label="Adaugă toate cursurile dintr-o mapă"
											defaultValue=""
											onChange={addFromMap}
										>
											<option value="" disabled>Adaugă dintr-o mapă…</option>
											{(options?.course_maps || []).map((map) => <option key={map.id} value={map.id}>{map.name}</option>)}
										</select>
										<div className="internship-dialog__search">
											<MagnifyingGlass size={18} aria-hidden="true" />
											<input
												type="search"
												className="admin-form-input"
												placeholder="sau caută un curs"
												aria-label="Caută un curs de adăugat"
												value={courseSearch}
												onChange={(event) => setCourseSearch(event.target.value)}
											/>
										</div>
									</div>
									{courseSearch.trim() && (found.length === 0 ? (
										<p className="va-list__empty">Niciun curs publicat găsit.</p>
									) : (
										<ul className="va-list va-list--scroll" aria-label="Cursuri găsite">
											{found.map((course) => (
												<li key={course.id}>
													<span>{course.title}</span>
													<button
														type="button"
														className="lms-btn-secondary lms-btn-sm"
														onClick={() => {
															setCourseIds((prev) => [...prev, course.id]);
															// ultimul găsit a fost adăugat: căutarea se golește pentru următorul curs
															if (found.length === 1) setCourseSearch('');
														}}
														aria-label={`Adaugă ${course.title}`}
													>
														Adaugă
													</button>
												</li>
											))}
										</ul>
									))}
								</div>

								<div className="va-field">
									<label htmlFor="internship-group-final">Evaluare finală <span className="va-field__optional">(opțional)</span></label>
									<select id="internship-group-final" className="admin-form-input" value={finalChoice} onChange={(event) => setFinalChoice(event.target.value)}>
										<option value="">Fără evaluare finală</option>
										{(options?.exams || []).length > 0 && (
											<optgroup label="Examene">
												{options.exams.map((exam) => (
													<option key={`exam:${exam.id}`} value={`exam:${exam.id}`}>{exam.title}</option>
												))}
											</optgroup>
										)}
										{legacyTest && (
											<option value={`test:${legacyTest.id}`}>Test din programul vechi: {legacyTest.title}</option>
										)}
									</select>
									{finalChoice.startsWith('test:') ? (
										<p className="va-field__error" role="alert">
											Evaluarea finală se alege acum dintre examene. Alege un examen în locul testului vechi.
										</p>
									) : (
										<p className="va-field__hint">Examenul apare stagiarilor grupei la pagina Examene, chiar dacă e făcut pentru alte echipe.</p>
									)}
								</div>
								<div className="va-field">
									<label htmlFor="internship-group-due">Termen (DDL) <span className="va-field__optional">(opțional)</span></label>
									<input id="internship-group-due" type="date" className="admin-form-input" value={dueAt} onChange={(event) => setDueAt(event.target.value)} />
								</div>
								<div className="va-field va-field--full">
									<label htmlFor="internship-group-team">Echipa după stagiu <span className="va-field__optional">(opțional)</span></label>
									<select id="internship-group-team" className="admin-form-input" value={finalTeamId} onChange={(event) => setFinalTeamId(event.target.value)}>
										<option value="">Nicio echipă</option>
										{(options?.teams || []).map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
									</select>
									<p className="va-field__hint">Cine încheie stagiul ca „Finisat” trece automat în echipă: primește cursurile ei și iese din echipele de dinainte.</p>
								</div>
							</div>
						</fieldset>
					</div>

					<footer className="va-dialog__footer">
						{editing && canEdit && (
							<button
								type="button"
								className="lms-btn-secondary internship-dialog__delete"
								onClick={() => setConfirmDelete(true)}
								disabled={saving}
							>
								<Trash size={16} aria-hidden="true" />
								Șterge grupa
							</button>
						)}
						<button type="button" className="lms-btn-secondary" onClick={onClose}>
							{canEdit ? 'Anulează' : 'Închide'}
						</button>
						{canEdit && (
							<button type="submit" className="va-btn-save lms-btn-primary" disabled={saving}>
								{saving ? 'Se salvează…' : editing ? 'Salvează' : 'Creează grupa'}
							</button>
						)}
					</footer>
				</form>
			</Modal>

			<ConfirmModal
				open={confirmDelete}
				onClose={() => setConfirmDelete(false)}
				onConfirm={remove}
				title="Șterge grupa"
				message="Stagiarii din grupă rămân fără grupă. Stagiile, cursurile primite și progresul lor rămân."
				confirmLabel="Șterge"
				loading={saving}
			/>
		</>
	);
};

export default InternshipGroupModal;
