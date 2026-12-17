import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DownloadSimple, PencilSimple, Plus, UsersThree, Warning } from '@phosphor-icons/react';

import InternshipFormModal from '../../components/admin/internships/InternshipFormModal';
import InternshipGroupModal from '../../components/admin/internships/InternshipGroupModal';
import { OPEN_STATUSES, progressLabel, scoreLabel, formatDate } from '../../components/admin/internships/internshipFormat';
import { adminService } from '../../services/api';
import { useAuth } from '../../contexts/AuthContextShared.js';
import { useToast } from '../../contexts/ToastContextShared.js';
import '../../styles/admin-internships.css';

/**
 * Stagiari, pe grupe. Fiecare grupă are cursurile și testul ei final; cine le trece își încheie singur
 * stagiul și dispare din listă (rămâne la „Arată și stagiile încheiate”). Grila e ca matricea din Excel.
 */
const AdminInternshipsPage = () => {
	const { canMutateInAdminArea } = useAuth();
	const { error: showError } = useToast();
	const [options, setOptions] = useState(null);
	const [groups, setGroups] = useState([]);
	const [ungrouped, setUngrouped] = useState(0);
	const [groupId, setGroupId] = useState(''); // '' = toate, 'none' = fără grupă, altfel id-ul grupei
	const [rows, setRows] = useState([]);
	const [loaded, setLoaded] = useState(false);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(null);
	const [teamId, setTeamId] = useState('');
	const [position, setPosition] = useState('');
	const [search, setSearch] = useState('');
	const [debouncedSearch, setDebouncedSearch] = useState('');
	const [showEnded, setShowEnded] = useState(false);
	const [exporting, setExporting] = useState(false);
	const [modal, setModal] = useState(null); // { id } pentru editare, {} pentru stagiar nou
	const [groupModal, setGroupModal] = useState(null); // { group } pentru editare, {} pentru grupă nouă
	const requestVersion = useRef(0);

	const loadOptions = useCallback(() => {
		adminService.getInternshipOptions().then(setOptions).catch(() => setOptions({}));
	}, []);

	const loadGroups = useCallback(() => {
		adminService.getInternshipGroups()
			.then((data) => {
				setGroups(data.groups);
				setUngrouped(data.ungrouped);
			})
			.catch(() => setGroups([]));
	}, []);

	useEffect(() => {
		loadOptions();
		loadGroups();
	}, [loadOptions, loadGroups]);

	useEffect(() => {
		const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
		return () => window.clearTimeout(timer);
	}, [search]);

	const filterParams = useMemo(() => {
		const params = {};
		if (!showEnded) params.status = 'open';
		if (groupId) params.group_id = groupId;
		if (teamId) params.team_id = teamId;
		if (position) params.position = position;
		if (debouncedSearch) params.search = debouncedSearch;
		return params;
	}, [showEnded, groupId, teamId, position, debouncedSearch]);

	const load = useCallback(async () => {
		const version = ++requestVersion.current;
		setLoading(true);
		setError(null);
		try {
			const data = await adminService.getInternships(filterParams);
			if (version !== requestVersion.current) return;
			setRows(Array.isArray(data?.data) ? data.data : []);
		} catch {
			if (version === requestVersion.current) setError('Nu s-au putut încărca stagiarii.');
		} finally {
			if (version === requestVersion.current) {
				setLoading(false);
				setLoaded(true);
			}
		}
	}, [filterParams]);

	useEffect(() => { load(); }, [load]);

	const exportExcel = async () => {
		setExporting(true);
		try {
			await adminService.downloadInternships(filterParams);
		} catch {
			showError('Exportul nu a reușit. Încearcă din nou.');
		} finally {
			setExporting(false);
		}
	};

	const refresh = () => {
		loadGroups();
		load();
	};

	const activeGroup = groups.find((group) => String(group.id) === groupId) || null;
	const showGroupColumn = !activeGroup;
	const columns = showGroupColumn ? 11 : 10;
	const positions = options?.positions || {};
	const sectors = options?.sectors || {};
	const filtered = Boolean(debouncedSearch || teamId || position);

	if (!loaded) {
		return (
			<div className="admin-container">
				<div className="lms-dashboard-loading"><div className="lms-spinner" /></div>
			</div>
		);
	}

	const emptyText = () => {
		if (filtered) return 'Niciun stagiar pentru filtrele alese.';
		if (groups.length === 0) return 'Creează întâi o grupă: alegi cursurile și testul final, apoi adaugi stagiarii în ea.';
		if (activeGroup) return 'Niciun stagiar în curs în grupă. Apasă „Stagiar nou” ca să adaugi unul.';
		return 'Niciun stagiar în curs. Apasă „Stagiar nou” ca să pornești un stagiu.';
	};

	return (
		<div className="admin-container admin-container--wide admin-users-page admin-internships-page">
			<div className="admin-page-header">
				<div className="admin-page-header-content">
					<h1 className="admin-page-title">Stagiari</h1>
					<p className="admin-page-subtitle">
						Stagiarii pe grupe. Cine termină cursurile grupei și trece evaluarea finală iese singur din stagiu și trece în echipa grupei.
					</p>
				</div>
				<div className="admin-users-header-actions">
					<button
						type="button"
						className="lms-btn-secondary"
						onClick={exportExcel}
						disabled={exporting || rows.length === 0}
						aria-busy={exporting || undefined}
					>
						<DownloadSimple size={16} weight="bold" aria-hidden="true" />
						{exporting ? 'Se pregătește…' : 'Export Excel'}
					</button>
					{canMutateInAdminArea && (
						<button type="button" className="lms-btn-secondary" onClick={() => setGroupModal({})}>
							<UsersThree size={16} weight="bold" aria-hidden="true" /> Grupă nouă
						</button>
					)}
					{canMutateInAdminArea && groups.length > 0 && (
						<button type="button" className="lms-btn-primary" onClick={() => setModal({})}>
							<Plus size={16} weight="bold" aria-hidden="true" /> Stagiar nou
						</button>
					)}
				</div>
			</div>

			{error && <div className="lms-error-message">{error}</div>}

			{groups.length > 0 && (
				<nav className="internship-groups" aria-label="Grupe de stagiu">
					{[
						{ id: '', name: 'Toate grupele' },
						...groups,
						...(ungrouped > 0 ? [{ id: 'none', name: 'Fără grupă', open_count: ungrouped }] : []),
					].map((group) => {
						const value = String(group.id);
						return (
							<button
								key={value || 'all'}
								type="button"
								className="internship-groups__chip"
								aria-pressed={groupId === value}
								onClick={() => setGroupId(value)}
							>
								{group.name}
								{typeof group.open_count === 'number' && (
									<small title="Stagiari în curs">{group.open_count}</small>
								)}
							</button>
						);
					})}
				</nav>
			)}

			{activeGroup && (
				<section className="internship-group-summary" aria-labelledby="internship-group-summary-title">
					<div>
						<h2 id="internship-group-summary-title">{activeGroup.name}</h2>
						<dl>
							<div><dt>Cursuri</dt><dd>{activeGroup.program_courses || 'niciunul încă'}</dd></div>
							<div><dt>Evaluare finală</dt><dd>{activeGroup.final_exam?.title || activeGroup.final_test?.title || '—'}</dd></div>
							<div><dt>Termen</dt><dd>{activeGroup.due_at ? formatDate(activeGroup.due_at) : '—'}</dd></div>
							<div><dt>După stagiu trece în</dt><dd>{activeGroup.final_team?.name || '—'}</dd></div>
						</dl>
						{activeGroup.final_test_unreachable && (
							<p className="internship-group-summary__warning" role="alert">
								Testul final nu e în niciun curs al grupei, deci stagiarii nu-l pot da și nu ies singuri din stagiu. Editează grupa și alege un examen final în locul lui.
							</p>
						)}
					</div>
					<button type="button" className="lms-btn-secondary" onClick={() => setGroupModal({ group: activeGroup })}>
						<PencilSimple size={16} aria-hidden="true" /> {canMutateInAdminArea ? 'Editează grupa' : 'Vezi grupa'}
					</button>
				</section>
			)}

			<div className="admin-users-filters">
				<div className="admin-users-search-wrap">
					<input
						type="search"
						className="admin-users-search-input"
						placeholder="Caută după nume, email sau telefon..."
						value={search}
						onChange={(event) => setSearch(event.target.value)}
						aria-label="Caută stagiari"
					/>
				</div>
				<div className="admin-users-filter-group">
					<label className="admin-users-filter-label" htmlFor="internship-filter-team">Magazin:</label>
					<select id="internship-filter-team" className="admin-users-filter-select" value={teamId} onChange={(event) => setTeamId(event.target.value)}>
						<option value="">Toate magazinele</option>
						{(options?.teams || []).map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
					</select>
				</div>
				<div className="admin-users-filter-group">
					<label className="admin-users-filter-label" htmlFor="internship-filter-position">Post:</label>
					<select id="internship-filter-position" className="admin-users-filter-select" value={position} onChange={(event) => setPosition(event.target.value)}>
						<option value="">Toate posturile</option>
						{Object.entries(positions).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
					</select>
				</div>
				<label className="va-check internship-ended-toggle">
					<input type="checkbox" checked={showEnded} onChange={(event) => setShowEnded(event.target.checked)} />
					Arată și stagiile încheiate
				</label>
			</div>

			<div className="internship-grid-wrap" aria-busy={loading}>
				<table className="internship-grid">
					<thead>
						<tr>
							<th scope="col">Nume / Prenume</th>
							<th scope="col">Telefon</th>
							<th scope="col">Email</th>
							{showGroupColumn && <th scope="col">Grupă</th>}
							<th scope="col">Magazin</th>
							<th scope="col">Post</th>
							<th scope="col">Sector</th>
							<th scope="col" title="Cursuri terminate din cursurile grupei">Cursuri finisate</th>
							<th scope="col">DDL</th>
							<th scope="col" title="Nota la evaluarea finală a grupei">Evaluare finală</th>
							<th scope="col">Responsabil</th>
						</tr>
					</thead>
					<tbody>
						{rows.length === 0 ? (
							<tr>
								<td colSpan={columns} className="internship-empty">{emptyText()}</td>
							</tr>
						) : rows.map((row) => {
							const progress = progressLabel(row.progress);
							const score = scoreLabel(row.final_score);
							const ended = !OPEN_STATUSES.includes(row.status);
							const open = () => setModal({ id: row.id });
							return (
								<tr key={row.id} onClick={open} className={ended ? 'internship-row--ended' : undefined}>
									<th scope="row">
										<button type="button" className="internship-name" onClick={(event) => { event.stopPropagation(); open(); }}>
											{row.user?.name || 'Cont șters'}
										</button>
										{ended && <small className="internship-ended">{options?.statuses?.[row.status] || 'Încheiat'}</small>}
									</th>
									<td data-label="Telefon">{row.phone ? <a href={`tel:${row.phone.replace(/[^0-9+]/g, '')}`} onClick={(event) => event.stopPropagation()}>{row.phone}</a> : null}</td>
									<td data-label="Email" title={row.user?.email}>{row.user?.email ? <small className="internship-email">{row.user.email}</small> : null}</td>
									{showGroupColumn && <td data-label="Grupă" className="internship-wrap">{row.group?.name}</td>}
									<td data-label="Magazin">{row.team?.name}</td>
									<td data-label="Post">{positions[row.position] || row.position}</td>
									<td data-label="Sector" className="internship-wrap">{row.sector ? (sectors[row.sector] || row.sector) : null}</td>
									<td data-label="Cursuri finisate" className="internship-num">
										{progress ? (
											<span className="internship-progress" title={`${progress.completed} din ${progress.total} cursuri ale grupei`}>
												<b>{progress.completed}</b>
												<small>/{progress.total}</small>
												<progress max={100} value={progress.percent} aria-label={`${progress.percent}% din cursurile grupei`} />
											</span>
										) : null}
									</td>
									<td data-label="DDL" className="internship-num">
										{row.due_at ? (
											<time dateTime={row.due_at} className={row.overdue ? 'internship-overdue' : undefined}>
												{row.overdue && <Warning size={13} weight="bold" aria-hidden="true" />}
												{formatDate(row.due_at)}
												{row.overdue && <b className="internship-visually-hidden"> (depășit)</b>}
											</time>
										) : null}
									</td>
									<td data-label="Evaluare finală" className="internship-num">
										{score
											? <mark className={`internship-score internship-score--${score.tone}`}>{score.text}</mark>
											: row.user?.never_logged_in
												? <mark className="internship-flag" title="N-a intrat încă pe platformă">neaccesat</mark>
												: null}
									</td>
									<td data-label="Responsabil">{row.mentor?.name}</td>
								</tr>
							);
						})}
					</tbody>
				</table>
			</div>

			<InternshipFormModal
				open={Boolean(modal)}
				internshipId={modal?.id}
				options={options}
				defaultGroupId={activeGroup ? activeGroup.id : ''}
				canEdit={canMutateInAdminArea}
				onClose={() => setModal(null)}
				onSaved={(result) => {
					// la mai mulți cursanți, cei care n-au putut porni rămân în fereastră
					if (!result?.keepOpen) setModal(null);
					refresh();
				}}
			/>

			<InternshipGroupModal
				open={Boolean(groupModal)}
				group={groupModal?.group}
				options={options}
				canEdit={canMutateInAdminArea}
				onClose={() => setGroupModal(null)}
				onSaved={(saved) => {
					setGroupModal(null);
					loadOptions();
					if (saved?.id) setGroupId(String(saved.id));
					refresh();
				}}
				onDeleted={() => {
					setGroupModal(null);
					setGroupId('');
					loadOptions();
					loadGroups();
				}}
			/>
		</div>
	);
};

export default AdminInternshipsPage;
