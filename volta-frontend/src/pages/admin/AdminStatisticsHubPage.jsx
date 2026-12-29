import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { adminService } from '../../services/api';
import ReportPeriodDownload from '../../components/admin/ReportPeriodDownload';
import TestStatisticsPanel from '../../components/admin/tests/TestStatisticsPanel';
import { BackButton } from '../../components/ui/ActionButtons';
import {
	buildStructuredExcelRows,
	downloadStructuredExcel,
	statisticsExcelFilename,
} from '../../utils/statisticsExcelExport';
import './AdminStatisticsHubPage.css';

const MENU_ITEMS = [
	{ id: 'student-progress', label: 'Progresul utilizatorilor', detail: 'Cursuri, lecții și teste pe fiecare elev' },
	{ id: 'course-progress', label: 'Progres cursuri', detail: 'Cât au avansat elevii în fiecare curs' },
	{ id: 'test-progress', label: 'Progres teste', detail: 'Scoruri și promovări pe teste' },
	{ id: 'students', label: 'Utilizatori', detail: 'Lista elevilor și activitatea lor' },
	{ id: 'courses', label: 'Cursuri', detail: 'Înscrieri și finalizări pe curs' },
	{ id: 'tests', label: 'Teste', detail: 'Încercări, pe teste sau pe elevi' },
	{ id: 'exams', label: 'Examene', detail: 'Susțineri, promovări și scoruri la examene' },
	{ id: 'top-students', label: 'Top 10 studenți', detail: 'Cei mai activi și cei care au nevoie de atenție' },
];

const isPendingReview = (row) => Boolean(row.needs_manual_review) && !row.passed;

function teamsRepresented(students, onlyTeamId = '') {
	const byId = new Map();
	let unassigned = false;
	(students || []).forEach((student) => {
		const teams = Array.isArray(student?.teams) ? student.teams : [];
		if (teams.length === 0) unassigned = true;
		teams.forEach((team) => {
			if (team?.id == null) return;
			byId.set(String(team.id), team.name || `Echipă #${team.id}`);
		});
	});
	let list = Array.from(byId, ([key, name]) => ({ key, name }))
		.sort((a, b) => a.name.localeCompare(b.name, 'ro'));
	if (onlyTeamId === 'none') {
		return unassigned ? [{ key: 'none', name: 'Fără echipă' }] : [];
	}
	if (onlyTeamId) {
		return list.filter((team) => team.key === String(onlyTeamId));
	}
	if (unassigned) list.push({ key: 'none', name: 'Fără echipă' });
	if (list.length === 0) list.push({ key: '', name: 'Toate echipele' });
	return list;
}

function userIdsInTeam(students, team) {
	if (!team.key) {
		return new Set((students || []).map((student) => student.id));
	}
	return new Set((students || []).filter((student) => {
		const teams = Array.isArray(student?.teams) ? student.teams : [];
		if (team.key === 'none') return teams.length === 0;
		return teams.some((item) => String(item.id) === team.key);
	}).map((student) => student.id));
}

function teamNamesOf(student) {
	const names = (student?.teams || []).map((team) => team?.name).filter(Boolean);
	return names.length ? names.join(', ') : 'Fără echipă';
}

const formatLearningDuration = (totalSeconds) => {
	const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	if (h > 0) return `${h}h ${m}m`;
	if (m > 0) return `${m}m`;
	return `${s}s`;
};

const AdminStatisticsHubPage = () => {
	const [active, setActive] = useState('student-progress');
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState('');
	const [statsPayload, setStatsPayload] = useState(null);
	const [teamId, setTeamId] = useState('');
	const [dateFrom, setDateFrom] = useState('');
	const [dateTo, setDateTo] = useState('');
	const [testsViewMode, setTestsViewMode] = useState('tests');
	const [testsSearch, setTestsSearch] = useState('');
	const [openedTest, setOpenedTest] = useState(null);
	const [examsViewMode, setExamsViewMode] = useState('exams');
	const [examsSearch, setExamsSearch] = useState('');
	const [openedExam, setOpenedExam] = useState(null);
	const openTestRowProps = (row) => ({
		className: 'admin-statistics-row-clickable',
		role: 'button',
		tabIndex: 0,
		title: 'Deschide statistica testului',
		onClick: () => setOpenedTest({ id: row.id, title: row.title }),
		onKeyDown: (e) => {
			if (e.key === 'Enter' || e.key === ' ') {
				e.preventDefault();
				setOpenedTest({ id: row.id, title: row.title });
			}
		},
	});
	const formatDateShort = (value) => {
		if (!value) return '—';
		const date = new Date(value);
		if (Number.isNaN(date.getTime())) return '—';
		return date.toLocaleDateString('ro-RO');
	};
	const activeItem = MENU_ITEMS.find((item) => item.id === active);

	useEffect(() => {
		const sectionsUsingStatistics = new Set(['student-progress', 'course-progress', 'test-progress', 'top-students', 'students', 'courses', 'tests', 'exams']);
		if (!sectionsUsingStatistics.has(active)) return;
		const load = async () => {
			try {
				setLoading(true);
				setError('');
				const params = {};
				if (dateFrom) params.date_from = dateFrom;
				if (dateTo) params.date_to = dateTo;
				const res = await adminService.getStatisticsCourseTestDetail(params);
				setStatsPayload(res || null);
			} catch (e) {
				const detail = e?.response?.data?.message || e?.message;
				console.error('Failed to load statistics report:', detail || e);
				setError('Nu s-a putut încărca raportul de progres.');
			} finally {
				setLoading(false);
			}
		};
		load();
	}, [active, dateFrom, dateTo]);

	const statsData = useMemo(() => {
		if (!statsPayload) return statsPayload;
		// Examenele au id-uri separate de teste: le ținem în exam_results ca să nu se amestece în rapoartele de teste.
		const allResults = statsPayload.test_results || [];
		const base = {
			...statsPayload,
			test_results: allResults.filter((row) => row.kind !== 'exam'),
			exam_results: allResults.filter((row) => row.kind === 'exam'),
		};
		if (!teamId) return base;
		const students = (base.students || []).filter((student) => {
			const teams = student.teams || [];
			if (teamId === 'none') return teams.length === 0;
			return teams.some((team) => String(team.id) === String(teamId));
		});
		const ids = new Set(students.map((student) => student.id));
		return {
			...base,
			students,
			enrollments: (base.enrollments || []).filter((row) => ids.has(row.user_id)),
			test_results: base.test_results.filter((row) => ids.has(row.user_id)),
			exam_results: base.exam_results.filter((row) => ids.has(row.user_id)),
		};
	}, [statsPayload, teamId]);

	const reportRows = useMemo(() => {
		const enrollments = statsData?.enrollments || [];
		const students = statsData?.students || [];
		const tests = statsData?.test_results || [];
		const studentsMap = new Map(students.map((s) => [s.id, s]));
		const byUser = new Map();

		enrollments.forEach((e) => {
			if (!byUser.has(e.user_id)) {
				byUser.set(e.user_id, {
					user_id: e.user_id,
					coursesCompleted: 0,
					lessonsCompleted: 0,
					testsCompleted: 0,
					learningSeconds: 0,
				});
			}
			const row = byUser.get(e.user_id);
			if (e.completed_at) row.coursesCompleted += 1;
			row.lessonsCompleted += Number(e.lessons_completed ?? 0);
			row.learningSeconds += Number(e.time_spent_seconds ?? 0);
		});

		tests.forEach((t) => {
			if (!byUser.has(t.user_id)) {
				byUser.set(t.user_id, {
					user_id: t.user_id,
					coursesCompleted: 0,
					lessonsCompleted: 0,
					testsCompleted: 0,
					learningSeconds: 0,
				});
			}
			// un test susținut de mai multe ori contează o singură dată
			const row = byUser.get(t.user_id);
			row.testIds = row.testIds || new Set();
			row.testIds.add(t.test_id);
			row.testsCompleted = row.testIds.size;
		});

		return Array.from(byUser.values()).map((row) => {
			const student = studentsMap.get(row.user_id) || {};
			const userTests = tests.filter((t) => t.user_id === row.user_id);
			const avg = userTests.length
				? Math.round(userTests.reduce((sum, t) => sum + Number(t.percentage ?? 0), 0) / userTests.length)
				: 0;
			return {
				id: row.user_id,
				name: student.name || `Utilizator #${row.user_id}`,
				email: student.email || '—',
				coursesCompleted: row.coursesCompleted,
				lessonsCompleted: row.lessonsCompleted,
				testsCompleted: row.testsCompleted,
				avgScore: avg,
				registeredAt: student.created_at || null,
				learningSeconds: row.learningSeconds ?? 0,
			};
		});
	}, [statsData]);

	const kpis = useMemo(() => {
		const totalLearners = reportRows.length;
		const avgCourses = totalLearners
			? Math.round((reportRows.reduce((sum, r) => sum + r.coursesCompleted, 0) / totalLearners) * 10) / 10
			: 0;
		const avgLessons = totalLearners
			? Math.round((reportRows.reduce((sum, r) => sum + r.lessonsCompleted, 0) / totalLearners) * 10) / 10
			: 0;
		const avgTests = totalLearners
			? Math.round((reportRows.reduce((sum, r) => sum + r.testsCompleted, 0) / totalLearners) * 10) / 10
			: 0;
		const avgLearningSeconds = totalLearners
			? Math.round(reportRows.reduce((sum, r) => sum + (r.learningSeconds || 0), 0) / totalLearners)
			: 0;
		return { totalLearners, avgCourses, avgLessons, avgTests, avgLearningSeconds };
	}, [reportRows]);

	const exportStudentProgressCsv = useCallback(() => {
		const rows = buildStructuredExcelRows({
			sheetLabel: 'Progres elevi',
			periodFrom: dateFrom,
			periodTo: dateTo,
			kpiEntries: [
				['Total elevi', kpis.totalLearners],
				['Cursuri finalizate (medie / elev)', kpis.avgCourses],
				['Lecții finalizate (medie / elev)', kpis.avgLessons],
				['Teste finalizate (medie / elev)', kpis.avgTests],
				['Timp studiu — medie (secunde)', kpis.avgLearningSeconds],
				['Timp studiu — medie (afișat)', formatLearningDuration(kpis.avgLearningSeconds)],
			],
			tableHeaders: [
				'ID utilizator',
				'Nume complet',
				'Email',
				'Cursuri finalizate',
				'Lecții finalizate',
				'Teste finalizate',
				'Scor mediu (%)',
				'Timp studiu (afișat)',
				'Timp studiu (secunde)',
				'Data înregistrării',
			],
			tableRows: reportRows.map((r) => [
				r.id,
				r.name,
				r.email,
				r.coursesCompleted,
				r.lessonsCompleted,
				r.testsCompleted,
				r.avgScore,
				formatLearningDuration(r.learningSeconds),
				r.learningSeconds,
				r.registeredAt ? new Date(r.registeredAt).toLocaleString('ro-RO') : '',
			]),
		});
		downloadStructuredExcel(statisticsExcelFilename('progres-elevi'), 'Progres elevi', rows);
	}, [dateFrom, dateTo, kpis, reportRows]);

	const renderReportFilters = () => (
		<div className="admin-statistics-toolbar" role="group" aria-label="Filtre raport">
			<label className="admin-statistics-filter">
				<span className="va-input-label">Dată început</span>
				<span className={`admin-statistics-date${dateFrom ? ' has-value' : ''}`}>
					<input
						type="date"
						className="va-input"
						value={dateFrom}
						onChange={(e) => setDateFrom(e.target.value)}
					/>
					<span className="admin-statistics-date-hint" aria-hidden="true">Alege data</span>
				</span>
			</label>
			<label className="admin-statistics-filter">
				<span className="va-input-label">Dată sfârșit</span>
				<span className={`admin-statistics-date${dateTo ? ' has-value' : ''}`}>
					<input
						type="date"
						className="va-input"
						value={dateTo}
						onChange={(e) => setDateTo(e.target.value)}
					/>
					<span className="admin-statistics-date-hint" aria-hidden="true">Alege data</span>
				</span>
			</label>
			<label className="admin-statistics-filter">
				<span className="va-input-label">Echipă</span>
				<select
					className="va-input"
					value={teamId}
					onChange={(e) => setTeamId(e.target.value)}
					aria-label="Filtrează raportul după echipă"
				>
					<option value="">Toate echipele</option>
					{(statsPayload?.teams || []).map((team) => (
						<option key={team.id} value={String(team.id)}>{team.name}</option>
					))}
					<option value="none">Fără echipă</option>
				</select>
			</label>
		</div>
	);

	const renderStudentProgress = () => (
		<div className="admin-statistics-student-progress">
			<header className="admin-statistics-student-head">
				<div>
					<h2 className="admin-statistics-section-heading">Raport progres elevi</h2>
					<p className="admin-statistics-section-desc">
						Lista elevilor activi în perioada selectată, cu progres pe cursuri, lecții și teste.
					</p>
				</div>
				<div className="admin-statistics-top-actions">
					<button
						type="button"
						className="lms-btn-secondary lms-btn-sm admin-excel-export-btn"
						onClick={exportStudentProgressCsv}
						disabled={loading || Boolean(error)}
					>
						Export Excel
					</button>
				</div>
			</header>

			{renderReportFilters()}

			<div className="admin-statistics-student-kpis">
				<article>
					<span>Total elevi</span>
					<strong>{kpis.totalLearners}</strong>
				</article>
				<article>
					<span>Cursuri, medie</span>
					<strong>{kpis.avgCourses}</strong>
				</article>
				<article>
					<span>Lecții, medie</span>
					<strong>{kpis.avgLessons}</strong>
				</article>
				<article>
					<span>Teste, medie</span>
					<strong>{kpis.avgTests}</strong>
				</article>
				<article>
					<span>Timp, medie</span>
					<strong>{formatLearningDuration(kpis.avgLearningSeconds)}</strong>
				</article>
			</div>

			<div className="admin-users-table-wrapper admin-statistics-table-clip">
				<table className="admin-users-table admin-statistics-student-table">
					<thead>
						<tr>
							<th>Nume complet</th>
							<th>Cursuri finalizate</th>
							<th>Lecții finalizate</th>
							<th>Teste finalizate</th>
							<th>Scor mediu (%)</th>
							<th>Timp studiu</th>
							<th>Înregistrat</th>
						</tr>
					</thead>
					<tbody>
						{reportRows.map((row) => (
							<tr key={row.id}>
								<td>
									<div className="admin-statistics-student-person">
										<strong>{row.name}</strong>
										<span>{row.email}</span>
									</div>
								</td>
								<td>{row.coursesCompleted}</td>
								<td>{row.lessonsCompleted}</td>
								<td>{row.testsCompleted}</td>
								<td>{row.avgScore}%</td>
								<td>{formatLearningDuration(row.learningSeconds)}</td>
								<td>{row.registeredAt ? new Date(row.registeredAt).toLocaleDateString('ro-RO') : '—'}</td>
							</tr>
						))}
					</tbody>
				</table>
				{loading ? <div className="admin-statistics-student-empty">Se încarcă datele...</div> : null}
				{!loading && !error && reportRows.length === 0 ? (
					<div className="admin-statistics-student-empty">Nu există date pentru filtrul selectat.</div>
				) : null}
				{!loading && error ? <div className="admin-statistics-student-empty">{error}</div> : null}
			</div>
		</div>
	);

	const courseProgressRows = useMemo(() => {
		const courses = statsData?.courses || [];
		const enrollments = statsData?.enrollments || [];
		const tests = statsData?.test_results || [];

		return courses.map((course) => {
			const courseEnrollments = enrollments.filter((e) => e.course_id === course.id);
			const enrolledCount = courseEnrollments.length;
			const completedCount = courseEnrollments.filter((e) => e.completed_at).length;
			const avgProgress = enrolledCount
				? Math.round(
					(courseEnrollments.reduce((sum, e) => sum + Number(e.progress_percentage ?? 0), 0) / enrolledCount) * 10
				) / 10
				: 0;
			const completionRate = enrolledCount ? Math.round((completedCount / enrolledCount) * 100) : 0;
			const courseTests = tests.filter((t) => t.course_id === course.id);
			const avgScore = courseTests.length
				? Math.round(courseTests.reduce((sum, t) => sum + Number(t.percentage ?? 0), 0) / courseTests.length)
				: 0;
			const totalLearningSec = courseEnrollments.reduce((sum, e) => sum + Number(e.time_spent_seconds ?? 0), 0);
			const avgLearningSec = enrolledCount ? Math.round(totalLearningSec / enrolledCount) : 0;
			return {
				id: course.id,
				title: course.title || `Curs #${course.id}`,
				enrolledCount,
				completedCount,
				avgProgress,
				completionRate,
				avgScore,
				updatedAt: course.updated_at || course.created_at || null,
				totalLearningTime: formatLearningDuration(totalLearningSec),
				avgLearningTime: formatLearningDuration(avgLearningSec),
			};
		});
	}, [statsData]);

	const courseKpis = useMemo(() => {
		const totalCourses = courseProgressRows.length;
		const avgEnrollments = totalCourses
			? Math.round((courseProgressRows.reduce((sum, r) => sum + r.enrolledCount, 0) / totalCourses) * 10) / 10
			: 0;
		const avgCompletion = totalCourses
			? Math.round((courseProgressRows.reduce((sum, r) => sum + r.completionRate, 0) / totalCourses) * 10) / 10
			: 0;
		const avgScore = totalCourses
			? Math.round(courseProgressRows.reduce((sum, r) => sum + r.avgScore, 0) / totalCourses)
			: 0;
		return { totalCourses, avgEnrollments, avgCompletion, avgScore };
	}, [courseProgressRows]);

	const exportCourseProgressCsv = useCallback(() => {
		const rows = buildStructuredExcelRows({
			sheetLabel: 'Progres cursuri',
			periodFrom: dateFrom,
			periodTo: dateTo,
			kpiEntries: [
				['Total cursuri', courseKpis.totalCourses],
				['Înscrieri (medie / curs)', courseKpis.avgEnrollments],
				['Finalizare medie (%)', courseKpis.avgCompletion],
				['Scor teste mediu (%)', courseKpis.avgScore],
			],
			tableHeaders: [
				'ID curs',
				'Titlu curs',
				'Înscriși',
				'Finalizați',
				'Progres mediu (%)',
				'Rată finalizare (%)',
				'Scor mediu teste (%)',
				'Timp studiu total',
				'Timp mediu / elev',
				'Ultima actualizare',
			],
			tableRows: courseProgressRows.map((r) => [
				r.id,
				r.title,
				r.enrolledCount,
				r.completedCount,
				r.avgProgress,
				r.completionRate,
				r.avgScore,
				r.totalLearningTime,
				r.avgLearningTime,
				r.updatedAt ? new Date(r.updatedAt).toLocaleString('ro-RO') : '',
			]),
		});
		downloadStructuredExcel(statisticsExcelFilename('progres-cursuri'), 'Progres cursuri', rows);
	}, [courseKpis, courseProgressRows, dateFrom, dateTo]);

	const renderCourseProgress = () => (
		<div className="admin-statistics-student-progress">
			<header className="admin-statistics-student-head">
				<div>
					<h2 className="admin-statistics-section-heading">Raport progres cursuri</h2>
					<p className="admin-statistics-section-desc">
						Vizualizare agregată pe cursuri: înscrieri, finalizare, progres mediu și rezultate teste.
					</p>
				</div>
				<div className="admin-statistics-top-actions">
					<button
						type="button"
						className="lms-btn-secondary lms-btn-sm admin-excel-export-btn"
						onClick={exportCourseProgressCsv}
						disabled={loading || Boolean(error)}
					>
						Export Excel
					</button>
				</div>
			</header>

			{renderReportFilters()}

			<div className="admin-statistics-student-kpis">
				<article>
					<span>Total cursuri</span>
					<strong>{courseKpis.totalCourses}</strong>
				</article>
				<article>
					<span>Inscrieri (medie/curs)</span>
					<strong>{courseKpis.avgEnrollments}</strong>
				</article>
				<article>
					<span>Finalizare (medie %)</span>
					<strong>{courseKpis.avgCompletion}%</strong>
				</article>
				<article>
					<span>Scor teste (medie %)</span>
					<strong>{courseKpis.avgScore}%</strong>
				</article>
			</div>

			<div className="admin-users-table-wrapper admin-statistics-table-clip">
				<table className="admin-users-table admin-statistics-student-table">
					<thead>
						<tr>
							<th>Curs</th>
							<th>Înscriși</th>
							<th>Finalizați</th>
							<th>Progres mediu (%)</th>
							<th>Rata finalizare (%)</th>
							<th>Scor mediu teste (%)</th>
							<th>Timp studiu (total)</th>
							<th>Timp mediu / elev</th>
							<th>Ultima actualizare</th>
						</tr>
					</thead>
					<tbody>
						{courseProgressRows.map((row) => (
							<tr key={row.id}>
								<td><strong>{row.title}</strong></td>
								<td>{row.enrolledCount}</td>
								<td>{row.completedCount}</td>
								<td>{row.avgProgress}%</td>
								<td>{row.completionRate}%</td>
								<td>{row.avgScore}%</td>
								<td>{row.totalLearningTime}</td>
								<td>{row.avgLearningTime}</td>
								<td>{row.updatedAt ? new Date(row.updatedAt).toLocaleDateString('ro-RO') : '—'}</td>
							</tr>
						))}
					</tbody>
				</table>
				{loading ? <div className="admin-statistics-student-empty">Se încarcă datele...</div> : null}
				{!loading && !error && courseProgressRows.length === 0 ? (
					<div className="admin-statistics-student-empty">Nu există date pentru filtrul selectat.</div>
				) : null}
				{!loading && error ? <div className="admin-statistics-student-empty">{error}</div> : null}
			</div>
		</div>
	);

	const testProgressRows = useMemo(() => {
		const tests = statsData?.test_results || [];
		const students = statsData?.students || [];
		const groups = teamsRepresented(students, teamId);
		const byTest = new Map();
		tests.forEach((row) => {
			const key = row.test_id;
			if (!byTest.has(key)) {
				byTest.set(key, {
					test_id: row.test_id,
					test_title: row.test_title || `Test #${row.test_id}`,
					attempts: [],
				});
			}
			byTest.get(key).attempts.push(row);
		});

		return groups.flatMap((team) => {
			const ids = userIdsInTeam(students, team);
			return Array.from(byTest.values()).flatMap((item) => {
				const attempts = item.attempts.filter((attempt) => ids.has(attempt.user_id));
				if (attempts.length === 0) return [];
				const passed = attempts.filter((attempt) => attempt.passed).length;
				const lastAt = attempts.reduce(
					(latest, attempt) => (attempt.completed_at && (!latest || new Date(attempt.completed_at) > new Date(latest)) ? attempt.completed_at : latest),
					null
				);
				return [{
					id: item.test_id,
					title: item.test_title,
					teamKey: team.key,
					teamName: team.name,
					attempts: attempts.length,
					passed,
					passRate: attempts.length ? Math.round((passed / attempts.length) * 100) : 0,
					avgScore: attempts.length
						? Math.round(attempts.reduce((sum, attempt) => sum + Number(attempt.percentage ?? 0), 0) / attempts.length)
						: 0,
					lastAt,
				}];
			});
		});
	}, [statsData]);

	const testKpis = useMemo(() => {
		const tests = statsData?.test_results || [];
		const passed = tests.filter((row) => row.passed).length;
		const avgScore = tests.length
			? Math.round(tests.reduce((sum, row) => sum + Number(row.percentage ?? 0), 0) / tests.length)
			: 0;
		return {
			totalTests: new Set(tests.map((row) => row.test_id)).size,
			totalAttempts: tests.length,
			avgPassRate: tests.length ? Math.round((passed / tests.length) * 100) : 0,
			avgScore,
		};
	}, [statsData]);

	const exportTestProgressCsv = useCallback(() => {
		const rows = buildStructuredExcelRows({
			sheetLabel: 'Progres teste',
			periodFrom: dateFrom,
			periodTo: dateTo,
			kpiEntries: [
				['Teste cu activitate', testKpis.totalTests],
				['Total încercări', testKpis.totalAttempts],
				['Promovare medie (%)', testKpis.avgPassRate],
				['Scor mediu (%)', testKpis.avgScore],
			],
			tableHeaders: [
				'ID test',
				'Titlu test',
				'Echipă',
				'Încercări',
				'Promovări (încercări reușite)',
				'Rată promovare (%)',
				'Scor mediu (%)',
				'Ultima susținere',
			],
			tableRows: testProgressRows.map((r) => [
				r.id,
				r.title,
				r.teamName,
				r.attempts,
				r.passed,
				r.passRate,
				r.avgScore,
				r.lastAt ? new Date(r.lastAt).toLocaleString('ro-RO') : '',
			]),
		});
		downloadStructuredExcel(statisticsExcelFilename('progres-teste'), 'Progres teste', rows);
	}, [dateFrom, dateTo, testKpis, testProgressRows]);

	const renderTestProgress = () => (
		<div className="admin-statistics-student-progress">
			<header className="admin-statistics-student-head">
				<div>
					<h2 className="admin-statistics-section-heading">Raport progres teste</h2>
					<p className="admin-statistics-section-desc">
						Statistici pe fiecare test și fiecare echipă: încercări, rată de promovare și scor mediu.
					</p>
				</div>
				<div className="admin-statistics-top-actions">
					<button
						type="button"
						className="lms-btn-secondary lms-btn-sm admin-excel-export-btn"
						onClick={exportTestProgressCsv}
						disabled={loading || Boolean(error)}
					>
						Export Excel
					</button>
				</div>
			</header>

			{renderReportFilters()}

			<div className="admin-statistics-student-kpis">
				<article>
					<span>Total teste</span>
					<strong>{testKpis.totalTests}</strong>
				</article>
				<article>
					<span>Total încercări</span>
					<strong>{testKpis.totalAttempts}</strong>
				</article>
				<article>
					<span>Promovare medie (%)</span>
					<strong>{testKpis.avgPassRate}%</strong>
				</article>
				<article>
					<span>Scor mediu (%)</span>
					<strong>{testKpis.avgScore}%</strong>
				</article>
			</div>

			<div className="admin-users-table-wrapper admin-statistics-table-clip">
				<table className="admin-users-table admin-statistics-student-table">
					<thead>
						<tr>
							<th>Test</th>
							<th>Echipă</th>
							<th>Încercări</th>
							<th>Promovați</th>
							<th>Rată promovare (%)</th>
							<th>Scor mediu (%)</th>
							<th>Ultima susținere</th>
						</tr>
					</thead>
					<tbody>
						{testProgressRows.map((row) => (
							<tr key={`${row.id}-${row.teamKey}`} {...openTestRowProps(row)}>
								<td><strong>{row.title}</strong></td>
								<td>{row.teamName}</td>
								<td>{row.attempts}</td>
								<td>{row.passed}</td>
								<td>{row.passRate}%</td>
								<td>{row.avgScore}%</td>
								<td>{row.lastAt ? new Date(row.lastAt).toLocaleDateString('ro-RO') : '—'}</td>
							</tr>
						))}
					</tbody>
				</table>
				{loading ? <div className="admin-statistics-student-empty">Se încarcă datele...</div> : null}
				{!loading && !error && testProgressRows.length === 0 ? (
					<div className="admin-statistics-student-empty">Nu există date pentru filtrul selectat.</div>
				) : null}
				{!loading && error ? <div className="admin-statistics-student-empty">{error}</div> : null}
			</div>
		</div>
	);

	const topStudentsRows = useMemo(() => {
		const tests = statsData?.test_results || [];
		const students = statsData?.students || [];
		const enrollments = statsData?.enrollments || [];
		const studentsMap = new Map(students.map((s) => [s.id, s]));
		const visitsByUser = new Map();
		enrollments.forEach((e) => {
			visitsByUser.set(e.user_id, (visitsByUser.get(e.user_id) || 0) + 1);
		});
		const byUser = new Map();

		tests.forEach((row) => {
			if (!byUser.has(row.user_id)) {
				byUser.set(row.user_id, {
					user_id: row.user_id,
					attempts: 0,
					sumScore: 0,
					passed: 0,
				});
			}
			const agg = byUser.get(row.user_id);
			agg.attempts += 1;
			agg.sumScore += Number(row.percentage ?? 0);
			agg.passed += row.passed ? 1 : 0;
		});

		return Array.from(byUser.values())
			.map((r) => {
				const student = studentsMap.get(r.user_id) || {};
				const avgScore = r.attempts ? Math.round(r.sumScore / r.attempts) : 0;
				const passRate = r.attempts ? Math.round((r.passed / r.attempts) * 100) : 0;
				return {
					id: r.user_id,
					name: student.name || `Utilizator #${r.user_id}`,
					email: student.email || '—',
					attempts: r.attempts,
					avgScore,
					passRate,
					registeredAt: student.created_at || null,
					visits: visitsByUser.get(r.user_id) || 0,
					shares: 0,
				};
			})
			.sort((a, b) => b.avgScore - a.avgScore || b.attempts - a.attempts);
	}, [statsData]);

	const topPerformers = topStudentsRows.slice(0, 10);
	const needsAttention = topStudentsRows.filter((s) => s.avgScore < 60).slice(0, 8);

	const exportTopStudentsCsv = useCallback(() => {
		const avgTop10 = topPerformers.length
			? Math.round(topPerformers.reduce((sum, r) => sum + r.avgScore, 0) / topPerformers.length)
			: 0;
		const rows = buildStructuredExcelRows({
			sheetLabel: 'Top 10 studenți',
			periodFrom: dateFrom,
			periodTo: dateTo,
			kpiEntries: [
				['Elevi evaluați (cu încercări la teste)', topStudentsRows.length],
				['În clasament top 10', topPerformers.length],
				['Sub prag 60% (secțiune ghidare)', needsAttention.length],
				['Scor mediu top 10 (%)', avgTop10],
			],
			tableHeaders: [
				'Rang',
				'Nume complet',
				'Email',
				'Scor mediu (%)',
				'Rată promovare (%)',
				'Încercări',
				'Înscrieri cursuri (vizite)',
				'Distribuiri',
				'Data înregistrării cont',
			],
			tableRows: topPerformers.map((row, index) => [
				index + 1,
				row.name,
				row.email,
				row.avgScore,
				row.passRate,
				row.attempts,
				row.visits,
				row.shares,
				row.registeredAt ? new Date(row.registeredAt).toLocaleString('ro-RO') : '',
			]),
			extraSections:
				needsAttention.length > 0
					? [
							{
								title: 'Elevi sub prag 60% (pentru ghidare)',
								headers: ['Nume complet', 'Email', 'Scor mediu (%)', 'Încercări'],
								rows: needsAttention.map((row) => [row.name, row.email, row.avgScore, row.attempts]),
							},
						]
					: [],
		});
		downloadStructuredExcel(statisticsExcelFilename('top-10-studenti'), 'Top studenti', rows);
	}, [dateFrom, dateTo, needsAttention, topPerformers, topStudentsRows.length]);

	const renderTopStudents = () => (
		<div className="admin-statistics-student-progress">
			<header className="admin-statistics-student-head">
				<div>
					<h2 className="admin-statistics-section-heading">Top 10 studenți</h2>
					<p className="admin-statistics-section-desc">
						Performanța celor mai buni elevi după scorul mediu la teste și numărul de încercări. Poți identifica
						rapid zonele unde e nevoie de sprijin suplimentar.
					</p>
				</div>
				<div className="admin-statistics-top-actions">
					<button
						type="button"
						className="lms-btn-secondary lms-btn-sm admin-excel-export-btn"
						onClick={exportTopStudentsCsv}
						disabled={loading || Boolean(error)}
					>
						Export Excel
					</button>
				</div>
			</header>

			{renderReportFilters()}

			<div className="admin-statistics-student-kpis">
				<article>
					<span>Elevi evaluați</span>
					<strong>{topStudentsRows.length}</strong>
				</article>
				<article>
					<span>Top performeri</span>
					<strong>{topPerformers.length}</strong>
				</article>
				<article>
					<span>Necesită atenție</span>
					<strong>{needsAttention.length}</strong>
				</article>
				<article>
					<span>Scor mediu top 10</span>
					<strong>
						{topPerformers.length
							? Math.round(topPerformers.reduce((sum, r) => sum + r.avgScore, 0) / topPerformers.length)
							: 0}
						%
					</strong>
				</article>
			</div>

			<div className="admin-users-table-wrapper admin-statistics-table-clip">
				<table className="admin-users-table admin-statistics-student-table admin-statistics-top10-table">
					<thead>
						<tr>
							<th>Email</th>
							<th>Nume complet</th>
							<th>Înregistrat</th>
							<th>Progres</th>
							<th>Vizite</th>
							<th>Distribuiri</th>
						</tr>
					</thead>
					<tbody>
						{topPerformers.map((row) => (
							<tr key={row.id}>
								<td><strong>{row.email}</strong></td>
								<td>{row.name}</td>
								<td>{formatDateShort(row.registeredAt)}</td>
								<td><span className="admin-statistics-progress-pill">{row.avgScore}%</span></td>
								<td><span className="admin-statistics-metric-pill">{row.visits}</span></td>
								<td><span className="admin-statistics-metric-pill is-muted">{row.shares}</span></td>
							</tr>
						))}
					</tbody>
				</table>
				{loading ? <div className="admin-statistics-student-empty">Se încarcă datele...</div> : null}
				{!loading && !error && topPerformers.length === 0 ? (
					<div className="admin-statistics-student-empty">Nu există date suficiente pentru clasament.</div>
				) : null}
				{!loading && error ? <div className="admin-statistics-student-empty">{error}</div> : null}
			</div>

			<div className="admin-statistics-attention">
				<h3>Elevi care au nevoie de ghidare</h3>
				{needsAttention.length === 0 ? (
					<p>Nu au fost identificați elevi sub pragul de 60%.</p>
				) : (
					<ul>
						{needsAttention.map((row) => (
							<li key={row.id}>
								<strong>{row.name}</strong>
								<span>{row.avgScore}% · {row.attempts} încercări</span>
							</li>
						))}
					</ul>
				)}
			</div>
		</div>
	);

	const studentsRows = useMemo(() => {
		const students = statsData?.students || [];
		const enrollments = statsData?.enrollments || [];
		const tests = statsData?.test_results || [];

		return students.map((student) => {
			const studentEnrollments = enrollments.filter((e) => e.user_id === student.id);
			const studentTests = tests.filter((t) => t.user_id === student.id);
			const openedCourses = studentEnrollments.length;
			const completedCourses = studentEnrollments.filter((e) => e.completed_at).length;
			const avgScore = studentTests.length
				? Math.round(studentTests.reduce((sum, t) => sum + Number(t.percentage ?? 0), 0) / studentTests.length)
				: 0;
			const learningSec = studentEnrollments.reduce((sum, e) => sum + Number(e.time_spent_seconds ?? 0), 0);

			const timestamps = [
				...studentEnrollments.map((e) => e.enrolled_at).filter(Boolean),
				...studentEnrollments.map((e) => e.completed_at).filter(Boolean),
				...studentTests.map((t) => t.completed_at).filter(Boolean),
			].map((v) => new Date(v));
			const firstActivity = timestamps.length ? new Date(Math.min(...timestamps.map((d) => d.getTime()))) : null;
			const lastActivity = timestamps.length ? new Date(Math.max(...timestamps.map((d) => d.getTime()))) : null;

			return {
				id: student.id,
				name: student.name || `Utilizator #${student.id}`,
				email: student.email || '—',
				registeredAt: firstActivity,
				lastActivity,
				openedCourses,
				completedCourses,
				completedTests: new Set(studentTests.map((t) => t.test_id)).size,
				avgScore,
				learningTime: formatLearningDuration(learningSec),
			};
		});
	}, [statsData]);

	const exportStudentsOverviewCsv = useCallback(() => {
		const rows = buildStructuredExcelRows({
			sheetLabel: 'Elevi — detaliu',
			periodFrom: dateFrom,
			periodTo: dateTo,
			kpiEntries: [['Total elevi în raport', studentsRows.length]],
			tableHeaders: [
				'ID utilizator',
				'Nume complet',
				'Email',
				'Prima activitate',
				'Ultima activitate',
				'Cursuri atribuite',
				'Cursuri finalizate',
				'Teste (încercări înregistrate)',
				'Scor mediu (%)',
				'Timp studiu',
			],
			tableRows: studentsRows.map((row) => [
				row.id,
				row.name,
				row.email,
				row.registeredAt ? row.registeredAt.toLocaleString('ro-RO') : '',
				row.lastActivity ? row.lastActivity.toLocaleString('ro-RO') : '',
				row.openedCourses,
				row.completedCourses,
				row.completedTests,
				row.avgScore,
				row.learningTime,
			]),
		});
		downloadStructuredExcel(statisticsExcelFilename('elevi-detaliu'), 'Elevi', rows);
	}, [dateFrom, dateTo, studentsRows]);

	const renderStudentsOverview = () => (
		<div className="admin-statistics-student-progress">
			<header className="admin-statistics-student-head">
				<div>
					<h2 className="admin-statistics-section-heading">Statistică pe elevi</h2>
					<p className="admin-statistics-section-desc">
						Vizualizare consolidată pentru fiecare elev: activitate, progres și performanță la teste.
					</p>
				</div>
				<div className="admin-statistics-top-actions">
					<span className="admin-statistics-meta-pill">Total elevi: {studentsRows.length}</span>
					<button
						type="button"
						className="lms-btn-secondary lms-btn-sm admin-excel-export-btn"
						onClick={exportStudentsOverviewCsv}
						disabled={loading || Boolean(error)}
					>
						Export Excel
					</button>
				</div>
			</header>

			{renderReportFilters()}

			<div className="admin-users-table-wrapper admin-statistics-table-clip">
				<table className="admin-users-table admin-statistics-student-table">
					<thead>
						<tr>
							<th>Înregistrat</th>
							<th>Email</th>
							<th>Nume complet</th>
							<th>Ultima activitate</th>
							<th>Cursuri atribuite</th>
							<th>Cursuri finalizate</th>
							<th>Teste finalizate</th>
							<th>Scor mediu (%)</th>
							<th>Timp studiu</th>
						</tr>
					</thead>
					<tbody>
						{studentsRows.map((row) => (
							<tr key={row.id}>
								<td>{row.registeredAt ? row.registeredAt.toLocaleDateString('ro-RO') : '—'}</td>
								<td>{row.email}</td>
								<td><strong>{row.name}</strong></td>
								<td>{row.lastActivity ? row.lastActivity.toLocaleDateString('ro-RO') : '—'}</td>
								<td>{row.openedCourses}</td>
								<td>{row.completedCourses}</td>
								<td>{row.completedTests}</td>
								<td>{row.avgScore}%</td>
								<td>{row.learningTime}</td>
							</tr>
						))}
					</tbody>
				</table>
				{loading ? <div className="admin-statistics-student-empty">Se încarcă datele...</div> : null}
				{!loading && !error && studentsRows.length === 0 ? (
					<div className="admin-statistics-student-empty">Nu există date pentru filtrul selectat.</div>
				) : null}
				{!loading && error ? <div className="admin-statistics-student-empty">{error}</div> : null}
			</div>
		</div>
	);

	const coursesRows = useMemo(() => {
		const courses = statsData?.courses || [];
		const enrollments = statsData?.enrollments || [];
		const latestAttempts = new Map();
		(statsData?.test_results || []).forEach((row) => {
			if (row.kind !== 'test' || row.course_id == null) return;
			const key = `${row.course_id}:${row.user_id}:${row.test_id}`;
			const known = latestAttempts.get(key);
			if (!known || Number(row.attempt_number || 0) > Number(known.attempt_number || 0)) latestAttempts.set(key, row);
		});
		const failedCourseUsers = new Set([...latestAttempts.values()]
			.filter((row) => !row.passed && !row.needs_manual_review)
			.map((row) => `${row.course_id}:${row.user_id}`));
		return courses.map((course) => {
			const courseEnrollments = enrollments.filter((e) => e.course_id === course.id);
			const total = courseEnrollments.length;
			const completed = courseEnrollments.filter((e) => e.completed_at).length;
			const inProgress = courseEnrollments.filter((e) => !e.completed_at && Number(e.progress_percentage || 0) > 0).length;
			const notStarted = courseEnrollments.filter((e) => Number(e.progress_percentage || 0) === 0).length;
			// nepromovat = ultima încercare la un test al cursului e picată (ca în profilul cursantului)
			const failed = courseEnrollments.filter((e) => failedCourseUsers.has(`${course.id}:${e.user_id}`)).length;
			const avgProgress = total
				? Math.round((courseEnrollments.reduce((sum, e) => sum + Number(e.progress_percentage ?? 0), 0) / total) * 10) / 10
				: 0;
			const totalLearningSec = courseEnrollments.reduce((sum, e) => sum + Number(e.time_spent_seconds ?? 0), 0);
			const avgLearningSec = total ? Math.round(totalLearningSec / total) : 0;
			return {
				id: course.id,
				title: course.title || `Curs #${course.id}`,
				total,
				notStarted,
				inProgress,
				completed,
				failed,
				reopened: 0,
				avgTime: formatLearningDuration(avgLearningSec),
				totalLearningTime: formatLearningDuration(totalLearningSec),
				avgProgress,
			};
		});
	}, [statsData]);

	const exportCoursesOverviewCsv = useCallback(() => {
		const rows = buildStructuredExcelRows({
			sheetLabel: 'Cursuri — funnel',
			periodFrom: dateFrom,
			periodTo: dateTo,
			kpiEntries: [
				['Elevi în eșantion', statsData?.students?.length ?? 0],
				['Cursuri în raport', coursesRows.length],
			],
			tableHeaders: [
				'ID curs',
				'Titlu curs',
				'Elevi (funnel)',
				'Neînceput',
				'În progres',
				'Finalizat',
				'Nepromovat',
				'Re-deschis',
				'Timp mediu / elev',
				'Timp total studiu',
				'Progres mediu (%)',
			],
			tableRows: coursesRows.map((row) => [
				row.id,
				row.title,
				row.total,
				row.notStarted,
				row.inProgress,
				row.completed,
				row.failed,
				row.reopened,
				row.avgTime,
				row.totalLearningTime,
				row.avgProgress,
			]),
		});
		downloadStructuredExcel(statisticsExcelFilename('cursuri-funnel'), 'Cursuri', rows);
	}, [coursesRows, dateFrom, dateTo, statsData?.students?.length]);

	const renderCoursesOverview = () => (
		<div className="admin-statistics-student-progress">
			<header className="admin-statistics-student-head">
				<div>
					<h2 className="admin-statistics-section-heading">Statistică cursuri</h2>
					<p className="admin-statistics-section-desc">
						Vizualizare pe cursuri: funnel de progres, stare curs și indicatori agregați.
					</p>
				</div>
				<div className="admin-statistics-top-actions">
					<span className="admin-statistics-meta-pill">Elevi: {statsData?.students?.length || 0}</span>
					<span className="admin-statistics-meta-pill">Cursuri: {coursesRows.length}</span>
					<button
						type="button"
						className="lms-btn-secondary lms-btn-sm admin-excel-export-btn"
						onClick={exportCoursesOverviewCsv}
						disabled={loading || Boolean(error)}
					>
						Export Excel
					</button>
				</div>
			</header>

			{renderReportFilters()}

			<div className="admin-users-table-wrapper admin-statistics-table-clip">
				<table className="admin-users-table admin-statistics-student-table">
					<thead>
						<tr>
							<th>Nume curs</th>
							<th>Funnel</th>
							<th>Neinceput</th>
							<th>In progres</th>
							<th>Finalizat</th>
							<th>Nepromovat</th>
							<th>Re-deschis</th>
							<th>Timp mediu / elev</th>
							<th>Timp total studiu</th>
							<th>Progres mediu</th>
						</tr>
					</thead>
					<tbody>
						{coursesRows.map((row) => (
							<tr key={row.id}>
								<td><strong>{row.title}</strong></td>
								<td>{row.total}</td>
								<td>{row.notStarted}</td>
								<td>{row.inProgress}</td>
								<td>{row.completed}</td>
								<td>{row.failed}</td>
								<td>{row.reopened}</td>
								<td>{row.avgTime}</td>
								<td>{row.totalLearningTime}</td>
								<td>{row.avgProgress}%</td>
							</tr>
						))}
					</tbody>
				</table>
				{loading ? <div className="admin-statistics-student-empty">Se încarcă datele...</div> : null}
				{!loading && !error && coursesRows.length === 0 ? (
					<div className="admin-statistics-student-empty">Nu există date pentru filtrul selectat.</div>
				) : null}
				{!loading && error ? <div className="admin-statistics-student-empty">{error}</div> : null}
			</div>
		</div>
	);

	const testsRows = useMemo(() => {
		const tests = statsData?.test_results || [];
		const students = statsData?.students || [];
		const groups = teamsRepresented(students, teamId);
		const byTest = new Map();

		tests.forEach((row) => {
			const key = row.test_id;
			if (!byTest.has(key)) {
				byTest.set(key, {
					test_id: row.test_id,
					test_title: row.test_title || `Test #${row.test_id}`,
					attempts: [],
				});
			}
			byTest.get(key).attempts.push(row);
		});

		return groups.flatMap((team) => {
			const ids = userIdsInTeam(students, team);
			const teamSize = ids.size;
			return Array.from(byTest.values()).flatMap((item) => {
				const attempts = item.attempts.filter((attempt) => ids.has(attempt.user_id));
				if (attempts.length === 0) return [];
				const attemptedUserIds = new Set(attempts.map((attempt) => attempt.user_id));
				const attempted = attemptedUserIds.size;
				const passed = new Set(attempts.filter((attempt) => attempt.passed).map((attempt) => attempt.user_id)).size;
				return [{
					id: item.test_id,
					title: item.test_title,
					teamKey: team.key,
					teamName: team.name,
					notStarted: Math.max(teamSize - attempted, 0),
					started: attempted,
					passed,
					failed: Math.max(attempted - passed, 0),
				}];
			});
		});
	}, [statsData]);

	const testsStudentRows = useMemo(() => {
		const tests = statsData?.test_results || [];
		const students = statsData?.students || [];
		const studentsMap = new Map(students.map((s) => [s.id, s]));
		const byStudent = new Map();
		tests.forEach((row) => {
			if (!byStudent.has(row.user_id)) {
				byStudent.set(row.user_id, {
					user_id: row.user_id,
					attempts: 0,
					passed: 0,
				});
			}
			const agg = byStudent.get(row.user_id);
			agg.attempts += 1;
			agg.passed += row.passed ? 1 : 0;
		});
		return Array.from(byStudent.values()).map((row) => {
			const s = studentsMap.get(row.user_id) || {};
			return {
				id: row.user_id,
				name: s.name || `Utilizator #${row.user_id}`,
				email: s.email || '—',
				teamName: teamNamesOf(s),
				attempts: row.attempts,
				passed: row.passed,
				failed: Math.max(row.attempts - row.passed, 0),
			};
		});
	}, [statsData]);

	const normalizedTestsSearch = testsSearch.trim().toLowerCase();
	const filteredTestsRows = useMemo(() => {
		if (!normalizedTestsSearch) return testsRows;
		return testsRows.filter((row) => `${row.title} ${row.teamName}`.toLowerCase().includes(normalizedTestsSearch));
	}, [testsRows, normalizedTestsSearch]);

	const filteredTestsStudentRows = useMemo(() => {
		if (!normalizedTestsSearch) return testsStudentRows;
		return testsStudentRows.filter((row) => {
			const name = (row.name || '').toLowerCase();
			const email = (row.email || '').toLowerCase();
			return name.includes(normalizedTestsSearch) || email.includes(normalizedTestsSearch);
		});
	}, [testsStudentRows, normalizedTestsSearch]);

	const exportTestsOverviewCsv = useCallback(() => {
		const searchNote = testsSearch.trim();
		const rows = buildStructuredExcelRows({
			sheetLabel: 'Teste — agregat și pe elevi',
			periodFrom: dateFrom,
			periodTo: dateTo,
			extraMeta: searchNote ? [['Filtru căutare (ca în ecran)', searchNote]] : [],
			kpiEntries: [
				['Elevi în raport', statsData?.students?.length ?? 0],
				['Teste cu activitate', testsRows.length],
				[
					'Rânduri export (teste / elevi)',
					`${filteredTestsRows.length} / ${filteredTestsStudentRows.length}`,
				],
			],
			tableHeaders: [
				'ID test',
				'Nume test',
				'Echipă',
				'Nu au început (elevi)',
				'Au început (elevi)',
				'Au finalizat (valoare din raport)',
				'Nu au finalizat (valoare din raport)',
			],
			tableRows: filteredTestsRows.map((row) => [
				row.id,
				row.title,
				row.teamName,
				row.notStarted,
				row.started,
				row.passed,
				row.failed,
			]),
			extraSections: [
				{
					title: 'Elevi — activitate la teste (rânduri filtrate ca în ecran)',
					headers: ['ID utilizator', 'Nume', 'Email', 'Echipă', 'Încercări', 'Promovări', 'Nepromovate'],
					rows: filteredTestsStudentRows.map((row) => [
						row.id,
						row.name,
						row.email,
						row.teamName,
						row.attempts,
						row.passed,
						row.failed,
					]),
				},
			],
		});
		downloadStructuredExcel(statisticsExcelFilename('teste-elevi'), 'Teste', rows);
	}, [
		dateFrom,
		dateTo,
		filteredTestsRows,
		filteredTestsStudentRows,
		statsData?.students?.length,
		testsRows.length,
		testsSearch,
	]);

	const renderTestsOverview = () => (
		<div className="admin-statistics-student-progress">
			<header className="admin-statistics-student-head">
				<div>
					<h2 className="admin-statistics-section-heading">Statistică teste</h2>
					<p className="admin-statistics-section-desc">
						Detalii pe teste, pe echipe și pe elevi: încercări, promovări și filtre rapide.
					</p>
				</div>
				<div className="admin-statistics-top-actions admin-statistics-top-actions--wrap">
					<span className="admin-statistics-meta-pill">Elevi: {statsData?.students?.length || 0}</span>
					<span className="admin-statistics-meta-pill">Teste: {testsRows.length}</span>
					<button
						type="button"
						className="lms-btn-secondary lms-btn-sm admin-excel-export-btn"
						onClick={exportTestsOverviewCsv}
						disabled={loading || Boolean(error)}
					>
						Export Excel
					</button>
					<input
						type="search"
						placeholder={testsViewMode === 'tests' ? 'Caută test…' : 'Caută elev…'}
						value={testsSearch}
						onChange={(e) => setTestsSearch(e.target.value)}
						className="va-input admin-statistics-tests-search"
						aria-label={testsViewMode === 'tests' ? 'Caută după nume test' : 'Caută după nume sau email elev'}
					/>
				</div>
			</header>

			{renderReportFilters()}

			<div className="admin-statistics-tests-tabs">
				<button
					type="button"
					className={`admin-statistics-tests-tab${testsViewMode === 'tests' ? ' is-active' : ''}`}
					onClick={() => setTestsViewMode('tests')}
				>
					Vizualizare teste
				</button>
				<button
					type="button"
					className={`admin-statistics-tests-tab${testsViewMode === 'students' ? ' is-active' : ''}`}
					onClick={() => setTestsViewMode('students')}
				>
					Vizualizare elevi
				</button>
			</div>

			<div className="admin-users-table-wrapper admin-statistics-table-clip">
				<table className="admin-users-table admin-statistics-student-table">
					<thead>
						{testsViewMode === 'tests' ? (
							<tr>
								<th>Nume test</th>
								<th>Echipă</th>
								<th>Nu au inceput</th>
								<th>Au inceput</th>
								<th>Au finalizat</th>
								<th>Nu au finalizat</th>
							</tr>
						) : (
							<tr>
								<th>Elev</th>
								<th>Email</th>
								<th>Echipă</th>
								<th>Încercări</th>
								<th>Finalizate</th>
								<th>Nepromovate</th>
							</tr>
						)}
					</thead>
					<tbody>
						{testsViewMode === 'tests'
							? filteredTestsRows.map((row) => (
								<tr key={`${row.id}-${row.teamKey}`} {...openTestRowProps(row)}>
									<td><strong>{row.title}</strong></td>
									<td>{row.teamName}</td>
									<td>{row.notStarted}</td>
									<td>{row.started}</td>
									<td>{row.passed}</td>
									<td>{row.failed}</td>
								</tr>
							))
							: filteredTestsStudentRows.map((row) => (
								<tr key={row.id}>
									<td><strong>{row.name}</strong></td>
									<td>{row.email}</td>
									<td>{row.teamName}</td>
									<td>{row.attempts}</td>
									<td>{row.passed}</td>
									<td>{row.failed}</td>
								</tr>
							))}
					</tbody>
				</table>
				{loading ? <div className="admin-statistics-student-empty">Se încarcă datele...</div> : null}
				{!loading && !error && testsViewMode === 'tests' && filteredTestsRows.length === 0 ? (
					<div className="admin-statistics-student-empty">Nu există teste cu activitate.</div>
				) : null}
				{!loading && !error && testsViewMode === 'students' && filteredTestsStudentRows.length === 0 ? (
					<div className="admin-statistics-student-empty">Nu există elevi cu activitate pe teste.</div>
				) : null}
				{!loading && error ? <div className="admin-statistics-student-empty">{error}</div> : null}
			</div>
		</div>
	);

	const examsRows = useMemo(() => {
		const results = statsData?.exam_results || [];
		const students = statsData?.students || [];
		const groups = teamsRepresented(students, teamId);
		const byExam = new Map();
		results.forEach((row) => {
			if (!byExam.has(row.test_id)) {
				byExam.set(row.test_id, {
					id: row.test_id,
					title: row.test_title || `Examen #${row.test_id}`,
					attempts: [],
				});
			}
			byExam.get(row.test_id).attempts.push(row);
		});
		return groups.flatMap((team) => {
			const ids = userIdsInTeam(students, team);
			return Array.from(byExam.values()).flatMap((item) => {
				const attempts = item.attempts.filter((attempt) => ids.has(attempt.user_id));
				if (attempts.length === 0) return [];
				const userIds = new Set(attempts.map((attempt) => attempt.user_id));
				const passedIds = new Set(attempts.filter((attempt) => attempt.passed).map((attempt) => attempt.user_id));
				const pendingIds = new Set(
					attempts.filter(isPendingReview).map((attempt) => attempt.user_id).filter((id) => !passedIds.has(id))
				);
				const graded = attempts.filter((attempt) => !isPendingReview(attempt));
				const avgScore = graded.length
					? Math.round(graded.reduce((sum, attempt) => sum + Number(attempt.percentage ?? 0), 0) / graded.length)
					: null;
				const lastAt = attempts.reduce(
					(latest, attempt) => (attempt.completed_at && (!latest || new Date(attempt.completed_at) > new Date(latest)) ? attempt.completed_at : latest),
					null
				);
				return [{
					id: item.id,
					title: item.title,
					teamKey: team.key,
					teamName: team.name,
					notStarted: Math.max(ids.size - userIds.size, 0),
					students: userIds.size,
					attempts: attempts.length,
					passed: passedIds.size,
					pending: pendingIds.size,
					failed: Math.max(userIds.size - passedIds.size - pendingIds.size, 0),
					passRate: userIds.size ? Math.round((passedIds.size / userIds.size) * 100) : 0,
					avgScore,
					lastAt,
				}];
			});
		}).sort((a, b) => new Date(b.lastAt || 0) - new Date(a.lastAt || 0));
	}, [statsData]);

	const examsStudentRows = useMemo(() => {
		const results = statsData?.exam_results || [];
		const studentsMap = new Map((statsData?.students || []).map((s) => [s.id, s]));
		const byStudent = new Map();
		results.forEach((row) => {
			if (!byStudent.has(row.user_id)) {
				byStudent.set(row.user_id, { user_id: row.user_id, attempts: [] });
			}
			byStudent.get(row.user_id).attempts.push(row);
		});
		return Array.from(byStudent.values()).map(({ user_id: userId, attempts }) => {
			const student = studentsMap.get(userId) || {};
			const examIds = new Set(attempts.map((a) => a.test_id));
			const passedIds = new Set(attempts.filter((a) => a.passed).map((a) => a.test_id));
			const pendingIds = new Set(
				attempts.filter(isPendingReview).map((a) => a.test_id).filter((id) => !passedIds.has(id))
			);
			const graded = attempts.filter((a) => !isPendingReview(a));
			return {
				id: userId,
				name: student.name || `Utilizator #${userId}`,
				email: student.email || '—',
				teamName: teamNamesOf(student),
				exams: examIds.size,
				attempts: attempts.length,
				passed: passedIds.size,
				pending: pendingIds.size,
				failed: Math.max(examIds.size - passedIds.size - pendingIds.size, 0),
				avgScore: graded.length
					? Math.round(graded.reduce((sum, a) => sum + Number(a.percentage ?? 0), 0) / graded.length)
					: null,
			};
		});
	}, [statsData]);

	const examKpis = useMemo(() => {
		const results = statsData?.exam_results || [];
		const graded = results.filter((a) => !isPendingReview(a));
		return {
			exams: new Set(results.map((row) => row.test_id)).size,
			attempts: results.length,
			pending: results.filter(isPendingReview).length,
			passRate: graded.length ? Math.round((graded.filter((a) => a.passed).length / graded.length) * 100) : 0,
			avgScore: graded.length
				? Math.round(graded.reduce((sum, a) => sum + Number(a.percentage ?? 0), 0) / graded.length)
				: 0,
		};
	}, [statsData]);

	const normalizedExamsSearch = examsSearch.trim().toLowerCase();
	const filteredExamsRows = useMemo(() => {
		if (!normalizedExamsSearch) return examsRows;
		return examsRows.filter((row) => `${row.title} ${row.teamName}`.toLowerCase().includes(normalizedExamsSearch));
	}, [examsRows, normalizedExamsSearch]);

	const filteredExamsStudentRows = useMemo(() => {
		if (!normalizedExamsSearch) return examsStudentRows;
		return examsStudentRows.filter((row) =>
			`${row.name} ${row.email}`.toLowerCase().includes(normalizedExamsSearch)
		);
	}, [examsStudentRows, normalizedExamsSearch]);

	const formatScore = (value) => (value === null || value === undefined ? '—' : `${Math.round(value)}%`);

	const exportExamsCsv = useCallback(() => {
		const rows = buildStructuredExcelRows({
			sheetLabel: 'Examene',
			periodFrom: dateFrom,
			periodTo: dateTo,
			kpiEntries: [
				['Examene cu activitate', examKpis.exams],
				['Total încercări', examKpis.attempts],
				['Rată promovare încercări (%)', examKpis.passRate],
				['Scor mediu (%)', examKpis.avgScore],
				['În verificare', examKpis.pending],
			],
			tableHeaders: [
				'ID examen',
				'Examen',
				'Echipă',
				'Nu au început',
				'Au susținut',
				'Încercări',
				'Promovați',
				'Nepromovați',
				'În verificare',
				'Rată promovare (%)',
				'Scor mediu (%)',
				'Ultima susținere',
			],
			tableRows: filteredExamsRows.map((r) => [
				r.id,
				r.title,
				r.teamName,
				r.notStarted,
				r.students,
				r.attempts,
				r.passed,
				r.failed,
				r.pending,
				r.passRate,
				r.avgScore ?? '',
				r.lastAt ? new Date(r.lastAt).toLocaleString('ro-RO') : '',
			]),
			extraSections: [
				{
					title: 'Elevi — activitate la examene',
					headers: ['ID utilizator', 'Nume', 'Email', 'Echipă', 'Examene', 'Încercări', 'Promovate', 'Nepromovate', 'În verificare', 'Scor mediu (%)'],
					rows: filteredExamsStudentRows.map((r) => [
						r.id,
						r.name,
						r.email,
						r.teamName,
						r.exams,
						r.attempts,
						r.passed,
						r.failed,
						r.pending,
						r.avgScore ?? '',
					]),
				},
			],
		});
		downloadStructuredExcel(statisticsExcelFilename('examene'), 'Examene', rows);
	}, [dateFrom, dateTo, examKpis, filteredExamsRows, filteredExamsStudentRows]);

	const openExamRowProps = (row) => ({
		className: 'admin-statistics-row-clickable',
		role: 'button',
		tabIndex: 0,
		title: 'Deschide statistica examenului',
		onClick: () => setOpenedExam({ id: row.id, title: row.title }),
		onKeyDown: (e) => {
			if (e.key === 'Enter' || e.key === ' ') {
				e.preventDefault();
				setOpenedExam({ id: row.id, title: row.title });
			}
		},
	});

	const renderExamsOverview = () => (
		<div className="admin-statistics-student-progress">
			<header className="admin-statistics-student-head">
				<div>
					<h2 className="admin-statistics-section-heading">Statistică examene</h2>
					<p className="admin-statistics-section-desc">
						Rezultatele examenelor, pe fiecare echipă: câți elevi au promovat, scorul mediu și încercările în verificare.
					</p>
				</div>
				<div className="admin-statistics-top-actions admin-statistics-top-actions--wrap">
					<button
						type="button"
						className="lms-btn-secondary lms-btn-sm admin-excel-export-btn"
						onClick={exportExamsCsv}
						disabled={loading || Boolean(error)}
					>
						Export Excel
					</button>
					<input
						type="search"
						placeholder={examsViewMode === 'exams' ? 'Caută examen…' : 'Caută elev…'}
						value={examsSearch}
						onChange={(e) => setExamsSearch(e.target.value)}
						className="va-input admin-statistics-tests-search"
						aria-label={examsViewMode === 'exams' ? 'Caută după nume examen' : 'Caută după nume sau email elev'}
					/>
				</div>
			</header>

			{renderReportFilters()}

			<div className="admin-statistics-student-kpis">
				<article>
					<span>Examene cu activitate</span>
					<strong>{examKpis.exams}</strong>
				</article>
				<article>
					<span>Total încercări</span>
					<strong>{examKpis.attempts}</strong>
				</article>
				<article>
					<span>Promovare încercări (%)</span>
					<strong>{examKpis.passRate}%</strong>
				</article>
				<article>
					<span>Scor mediu (%)</span>
					<strong>{examKpis.avgScore}%</strong>
				</article>
			</div>

			<div className="admin-statistics-tests-tabs">
				<button
					type="button"
					className={`admin-statistics-tests-tab${examsViewMode === 'exams' ? ' is-active' : ''}`}
					onClick={() => setExamsViewMode('exams')}
				>
					Vizualizare examene
				</button>
				<button
					type="button"
					className={`admin-statistics-tests-tab${examsViewMode === 'students' ? ' is-active' : ''}`}
					onClick={() => setExamsViewMode('students')}
				>
					Vizualizare elevi
				</button>
			</div>

			<div className="admin-users-table-wrapper admin-statistics-table-clip">
				<table className="admin-users-table admin-statistics-student-table admin-statistics-exams-table">
					<thead>
						{examsViewMode === 'exams' ? (
							<tr>
								<th>Examen / Echipă</th>
								<th>Nu au început</th>
								<th>Au susținut</th>
								<th>Încercări</th>
								<th>Promovați</th>
								<th>Nepromovați</th>
								<th>În verificare</th>
								<th>Scor mediu</th>
								<th>Ultima susținere</th>
							</tr>
						) : (
							<tr>
								<th>Elev</th>
								<th>Echipă</th>
								<th>Examene</th>
								<th>Încercări</th>
								<th>Promovate</th>
								<th>Nepromovate</th>
								<th>În verificare</th>
								<th>Scor mediu</th>
							</tr>
						)}
					</thead>
					<tbody>
						{examsViewMode === 'exams'
							? filteredExamsRows.map((row) => (
								<tr key={`${row.id}-${row.teamKey}`} {...openExamRowProps(row)}>
									<td>
										<div className="admin-statistics-student-person">
											<strong>{row.title}</strong>
											<span>{row.teamName}</span>
										</div>
									</td>
									<td>{row.notStarted}</td>
									<td>{row.students}</td>
									<td>{row.attempts}</td>
									<td>{row.passed}</td>
									<td>{row.failed}</td>
									<td>{row.pending}</td>
									<td>{formatScore(row.avgScore)}</td>
									<td>{row.lastAt ? new Date(row.lastAt).toLocaleDateString('ro-RO') : '—'}</td>
								</tr>
							))
							: filteredExamsStudentRows.map((row) => (
								<tr key={row.id}>
									<td>
										<div className="admin-statistics-student-person">
											<strong>{row.name}</strong>
											<span>{row.email}</span>
										</div>
									</td>
									<td>{row.teamName}</td>
									<td>{row.exams}</td>
									<td>{row.attempts}</td>
									<td>{row.passed}</td>
									<td>{row.failed}</td>
									<td>{row.pending}</td>
									<td>{formatScore(row.avgScore)}</td>
								</tr>
							))}
					</tbody>
				</table>
				{loading ? <div className="admin-statistics-student-empty">Se încarcă datele...</div> : null}
				{!loading && !error && examsViewMode === 'exams' && filteredExamsRows.length === 0 ? (
					<div className="admin-statistics-student-empty">Nu există examene cu activitate.</div>
				) : null}
				{!loading && !error && examsViewMode === 'students' && filteredExamsStudentRows.length === 0 ? (
					<div className="admin-statistics-student-empty">Nu există elevi cu activitate la examene.</div>
				) : null}
				{!loading && error ? <div className="admin-statistics-student-empty">{error}</div> : null}
			</div>
		</div>
	);

	return (
		<div className="admin-container">
			<header className="admin-page-header">
				<div className="admin-page-header-content">
					<h1 className="admin-page-title">Statistică</h1>
					<p className="admin-page-subtitle">
						Rapoarte de progres, cursuri, teste și clasamente — aliniate la datele din platformă
					</p>
				</div>
				<ReportPeriodDownload
					label="Raport pe instruire"
					reportName="raportului pe instruire"
					title="Excel: o foaie pe echipă, cursurile lansate în perioadă grupate pe luni, cu nota sau statusul fiecărui angajat"
					errorMessage="Raportul pe instruire nu a putut fi descărcat."
					download={adminService.downloadTrainingReport}
				/>
			</header>

			<div className="admin-statistics-hub-layout">
				<aside className="admin-statistics-hub-sidebar" aria-label="Navigare rapoarte">
					<p className="admin-statistics-hub-sidebar-title">Rapoarte</p>
					<nav className="admin-statistics-hub-nav">
						{MENU_ITEMS.map((item) => (
							<button
								key={item.id}
								type="button"
								className={`admin-statistics-hub-nav-btn${active === item.id ? ' is-active' : ''}`}
								onClick={(e) => {
									// pe telefon meniul e o bandă orizontală: raportul ales rămâne vizibil în ea
									e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'center' });
									setActive(item.id);
									setOpenedTest(null);
									setOpenedExam(null);
								}}
								aria-pressed={active === item.id}
							>
								<span className="admin-statistics-hub-nav-label">{item.label}</span>
								<span className="admin-statistics-hub-nav-detail">{item.detail}</span>
							</button>
						))}
					</nav>
				</aside>

				<section className="admin-statistics-hub-main">
				{openedTest && (active === 'tests' || active === 'test-progress') ? (
					<div className="admin-statistics-test-detail">
						<BackButton onClick={() => setOpenedTest(null)}>Înapoi la teste</BackButton>
						<TestStatisticsPanel
							testId={openedTest.id}
							testTitle={openedTest.title || 'Test'}
							// pornește de la filtrul paginii („Toate echipele” implicit), nu de la echipa rândului
							teamKey={teamId}
							teams={statsPayload?.teams || []}
						/>
					</div>
				) : openedExam && active === 'exams' ? (
					<div className="admin-statistics-test-detail">
						<BackButton onClick={() => setOpenedExam(null)}>Înapoi la examene</BackButton>
						<TestStatisticsPanel
							kind="exam"
							testId={openedExam.id}
							testTitle={openedExam.title || 'Examen'}
							teamKey={teamId}
							teams={statsPayload?.teams || []}
							periodFrom={dateFrom}
							periodTo={dateTo}
						/>
					</div>
				) : active === 'student-progress' ? (
					renderStudentProgress()
				) : active === 'course-progress' ? (
					renderCourseProgress()
				) : active === 'test-progress' ? (
					renderTestProgress()
				) : active === 'top-students' ? (
					renderTopStudents()
				) : active === 'students' ? (
					renderStudentsOverview()
				) : active === 'courses' ? (
					renderCoursesOverview()
				) : active === 'tests' ? (
					renderTestsOverview()
				) : active === 'exams' ? (
					renderExamsOverview()
				) : (
					<div className="admin-statistics-placeholder">
						<h2 className="admin-statistics-section-heading">{activeItem?.label || 'Statistică'}</h2>
						<p className="admin-statistics-placeholder-text">
							Această secțiune este pregătită pentru conținut viitor.
						</p>
					</div>
				)}
				</section>
			</div>
		</div>
	);
};

export default AdminStatisticsHubPage;
