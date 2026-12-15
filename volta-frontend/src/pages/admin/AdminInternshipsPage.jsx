import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DownloadSimple, Plus, Warning } from '@phosphor-icons/react';

import InternshipFormModal from '../../components/admin/internships/InternshipFormModal';
import { progressLabel, scoreLabel, formatDate } from '../../components/admin/internships/internshipFormat';
import { adminService } from '../../services/api';
import { useAuth } from '../../contexts/AuthContextShared.js';
import { useToast } from '../../contexts/ToastContextShared.js';
import '../../styles/admin-internships.css';

/** Evidența stagiarilor: înlocuiește matricea din Excel. Progresul și nota se calculează din academie. */
const AdminInternshipsPage = () => {
	const { canMutateInAdminArea } = useAuth();
	const { error: showError } = useToast();
	const [exporting, setExporting] = useState(false);
	const [options, setOptions] = useState(null);
	const [rows, setRows] = useState([]);
	const [counts, setCounts] = useState({});
	const [loaded, setLoaded] = useState(false);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(null);
	const [teamId, setTeamId] = useState('');
	const [position, setPosition] = useState('');
	const [search, setSearch] = useState('');
	const [debouncedSearch, setDebouncedSearch] = useState('');
	const [modal, setModal] = useState(null); // { id } pentru editare, {} pentru stagiu nou
	const requestVersion = useRef(0);

	useEffect(() => {
		adminService.getInternshipOptions().then(setOptions).catch(() => setOptions({}));
	}, []);

	useEffect(() => {
		const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
		return () => window.clearTimeout(timer);
	}, [search]);

	const filterParams = useMemo(() => {
		const params = {};
		if (teamId) params.team_id = teamId;
		if (position) params.position = position;
		if (debouncedSearch) params.search = debouncedSearch;
		return params;
	}, [teamId, position, debouncedSearch]);

	const load = useCallback(async () => {
		const version = ++requestVersion.current;
		setLoading(true);
		setError(null);
		try {
			const data = await adminService.getInternships(filterParams);
			if (version !== requestVersion.current) return;
			setRows(Array.isArray(data?.data) ? data.data : []);
			setCounts(data?.counts || {});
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

	const positions = options?.positions || {};
	const sectors = options?.sectors || {};
	const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
	if (!loaded) {
		return (
			<div className="admin-container">
				<div className="lms-dashboard-loading"><div className="lms-spinner" /></div>
			</div>
		);
	}

	return (
		<div className="admin-container admin-container--wide admin-users-page admin-internships-page">
			<div className="admin-page-header">
				<div className="admin-page-header-content">
					<h1 className="admin-page-title">Stagiari</h1>
					<p className="admin-page-subtitle">
						Cine e în stagiu, pe ce post, cât a parcurs din program și până când.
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
						<button type="button" className="lms-btn-primary" onClick={() => setModal({})}>
							<Plus size={16} weight="bold" aria-hidden="true" /> Stagiar nou
						</button>
					)}
				</div>
			</div>

			{error && <div className="lms-error-message">{error}</div>}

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
			</div>

			<div className="internship-grid-wrap" aria-busy={loading}>
				<table className="internship-grid">
					<thead>
						<tr>
							<th scope="col">Nume / Prenume</th>
							<th scope="col">Telefon</th>
							<th scope="col">Email</th>
							<th scope="col">Magazin</th>
							<th scope="col">Post</th>
							<th scope="col">Sector</th>
							<th scope="col" title="Cursuri terminate din program">Cursuri finisate</th>
							<th scope="col">DDL</th>
							<th scope="col">Test final</th>
							<th scope="col">Responsabil</th>
						</tr>
					</thead>
					<tbody>
						{rows.length === 0 ? (
							<tr>
								<td colSpan={10} className="internship-empty">
									{total === 0 && !debouncedSearch && !teamId && !position
										? 'Niciun stagiar încă. Apasă „Stagiar nou” ca să pornești primul stagiu.'
										: 'Niciun stagiar pentru filtrele alese.'}
								</td>
							</tr>
						) : rows.map((row) => {
							const progress = progressLabel(row.progress);
							const score = scoreLabel(row.final_score);
							const open = () => setModal({ id: row.id });
							return (
								<tr key={row.id} onClick={open}>
									<th scope="row">
										<button type="button" className="internship-name" onClick={(event) => { event.stopPropagation(); open(); }}>
											{row.user?.name || 'Cont șters'}
										</button>
									</th>
									<td data-label="Telefon">{row.phone ? <a href={`tel:${row.phone.replace(/[^0-9+]/g, '')}`} onClick={(event) => event.stopPropagation()}>{row.phone}</a> : null}</td>
									<td data-label="Email" title={row.user?.email}>{row.user?.email ? <small className="internship-email">{row.user.email}</small> : null}</td>
									<td data-label="Magazin">{row.team?.name}</td>
									<td data-label="Post">{positions[row.position] || row.position}</td>
									<td data-label="Sector" className="internship-wrap">{row.sector ? (sectors[row.sector] || row.sector) : null}</td>
									<td data-label="Cursuri finisate" className="internship-num">
										{progress ? (
											<span className="internship-progress" title={`${progress.completed} din ${progress.total} cursuri din program`}>
												<b>{progress.completed}</b>
												<small>/{progress.total}</small>
												<progress max={100} value={progress.percent} aria-label={`${progress.percent}% din program`} />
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
									<td data-label="Test final" className="internship-num">
										{score
											? <mark className={`internship-score internship-score--${score.tone}`}>{score.text}</mark>
											: row.user?.never_logged_in
												? <mark className="internship-flag">neaccesat</mark>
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
				canEdit={canMutateInAdminArea}
				onClose={() => setModal(null)}
				onSaved={() => {
					setModal(null);
					load();
				}}
			/>
		</div>
	);
};

export default AdminInternshipsPage;
