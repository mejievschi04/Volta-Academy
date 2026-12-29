import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import EmptyState from '../components/ui/EmptyState';
import { useNavigate } from 'react-router-dom';
import { Books, MagnifyingGlass, Plus, WarningCircle, X } from '@phosphor-icons/react';
import { courseMapsService, adminService, coursesService, profileService, dashboardService } from '../services/api';

import { useAuth } from '../contexts/AuthContextShared.js';
import { useT } from '../contexts/LanguageContextShared.js';
import { CourseShowcaseCard } from '../components/ui/course-showcase-card';
import { COURSE_SHOWCASE_FALLBACK_IMAGE } from '../components/ui/course-showcase-cardShared.js';
import CourseMapFolderTile from '../components/ui/CourseMapFolderTile';
import { courseCoverSrc, mapFolderCardImageUrl } from '../utils/imageUrl';
import { hexToHslSpace } from '../lib/hexToHsl';
import { isStudentVisibleMap } from '../utils/courseMapVisibility';
import ResumeLearningWidget from '../components/student/ResumeLearningWidget';
import './CoursesPage.css';
import '../styles/learning-experience.css';
import { courseProgressLabel, courseProgressText } from '../utils/courseProgressLabel.js';
import { courseDeadlineLabel } from '../utils/courseDeadline';
import { useRegisterPageRefresh } from '../contexts/PageRefreshContext';

const COURSE_MAP_ACCENT_COLORS = [
	'#6366f1', '#ec4899', '#14b8a6', '#f59e0b', '#8b5cf6', '#06b6d4', '#84cc16', '#f43f5e', '#0ea5e9',
];

const STUDENT_COURSE_FILTERS = [
	{ id: 'maps', label: 'Toate', ariaLabel: 'Cursuri totale' },
	{ id: 'unfinished', label: 'Nefinalizate', ariaLabel: 'Cursuri nefinalizate' },
	{ id: 'completed', label: 'Finalizate', ariaLabel: 'Cursuri finalizate', statKey: 'completed' },
];

const STUDENT_FILTER_TITLES = {
	maps: 'Mape',
	unfinished: 'Cursuri nefinalizate',
	completed: 'Cursuri finalizate',
};

function courseIsCompleted(course) {
	if (!course) return false;
	if (course.status === 'failed') return false;
	if (course.status === 'completed') return true;
	if (course.completed_at) return true;
	return Number(course.progress_percentage ?? course.progress ?? 0) >= 100;
}

const CoursesPage = () => {
	const navigate = useNavigate();
	const t = useT();
	const { user, loading: authLoading } = useAuth();
	const isAdmin = user?.role === 'admin' || user?.role === 'instructor';
	const isStudent = !isAdmin;

	const [courseMaps, setCourseMaps] = useState([]);
	const [standaloneCourses, setStandaloneCourses] = useState([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(null);
	const [searchQuery, setSearchQuery] = useState('');
	const [studentFilter, setStudentFilter] = useState('maps');
	const [assignedCourses, setAssignedCourses] = useState({
		all: [],
		in_progress: [],
		not_accessed: [],
		completed: [],
		failed: [],
	});
	const [nextLesson, setNextLesson] = useState(null);
	const fetchingRef = useRef(false);

	const reloadCourses = useCallback(async ({ silent = false } = {}) => {
		if (fetchingRef.current || authLoading) return;
		fetchingRef.current = true;

		try {
			if (!silent) {
				setLoading(true);
				setError(null);
			}

				if (isAdmin) {
					const mapsData = await adminService.getCourseMaps({ per_page: 100, include_virtual: 1 });
					const list = mapsData?.data ?? (Array.isArray(mapsData) ? mapsData : []);
					setCourseMaps(Array.isArray(list) ? list : []);
				} else {
					const [mapsData, profileData, resumeLesson] = await Promise.all([
						courseMapsService.getMaps(),
						profileService.getProfile().catch((profileErr) => {
							console.error('Error fetching profile courses:', profileErr);
							return null;
						}),
						dashboardService.getStudentNextLesson().catch((dashErr) => {
							console.error('Error fetching resume lesson:', dashErr);
							return null;
						}),
					]);
					setNextLesson(resumeLesson);

					const rows = Array.isArray(mapsData) ? mapsData : [];
					setCourseMaps(rows.filter(isStudentVisibleMap));

					if (profileData) {
						setAssignedCourses({
							all: profileData.coursesAssigned || profileData.courses_assigned || [],
							in_progress: profileData.coursesInProgress || profileData.courses_in_progress || [],
							not_accessed: profileData.coursesNotAccessed || profileData.courses_not_accessed || [],
							completed: profileData.coursesCompleted || profileData.courses_completed || [],
							failed: profileData.coursesFailed || profileData.courses_failed || [],
						});
					}

					try {
						const courseRows = await coursesService.listStandalone();
						setStandaloneCourses(Array.isArray(courseRows) ? courseRows : []);
					} catch (courseErr) {
						console.error('Error fetching standalone courses:', courseErr);
						setStandaloneCourses([]);
					}
				}

			} catch (err) {
				console.error('Error fetching courses:', err);
				if (!silent) setError('Nu s-au putut încărca mapele.');
			} finally {
				if (!silent) setLoading(false);
				fetchingRef.current = false;
			}
	}, [authLoading, isAdmin]);

	useEffect(() => {
		reloadCourses();
	}, [reloadCourses]);

	useRegisterPageRefresh(() => reloadCourses({ silent: true }));

	const filteredCourseMaps = useMemo(() => {
		let rows = Array.isArray(courseMaps) ? [...courseMaps] : [];
		if (isStudent) {
			rows = rows.filter(isStudentVisibleMap);
		}
		if (searchQuery.trim()) {
			const needle = searchQuery.trim().toLowerCase();
			rows = rows.filter((map) =>
				String(map?.name || '').toLowerCase().includes(needle) ||
				String(map?.description || '').toLowerCase().includes(needle)
			);
		}
		return rows;
	}, [courseMaps, isStudent, searchQuery]);

	const filteredStandaloneCourses = useMemo(() => {
		let rows = (Array.isArray(standaloneCourses) ? standaloneCourses : []).filter(
			(course) => !courseIsCompleted(course)
		);
		if (searchQuery.trim()) {
			const needle = searchQuery.trim().toLowerCase();
			rows = rows.filter((course) =>
				String(course?.title || '').toLowerCase().includes(needle) ||
				String(course?.short_description || '').toLowerCase().includes(needle) ||
				String(course?.description || '').toLowerCase().includes(needle)
			);
		}
		return rows;
	}, [standaloneCourses, searchQuery]);

	const completedCourseRows = useMemo(() => {
		const rows = [];
		const seen = new Set();
		const push = (course) => {
			const id = Number(course?.id);
			if (!Number.isFinite(id) || seen.has(id) || !courseIsCompleted(course)) return;
			seen.add(id);
			rows.push({ ...course, status: 'completed' });
		};
		(assignedCourses.completed || []).forEach(push);
		(Array.isArray(standaloneCourses) ? standaloneCourses : []).forEach(push);
		return rows;
	}, [assignedCourses.completed, standaloneCourses]);

	const filteredAssignedCourses = useMemo(() => {
		if (studentFilter !== 'completed' && studentFilter !== 'unfinished') return [];
		const source = studentFilter === 'completed'
			? completedCourseRows
			: [...(assignedCourses.in_progress || []), ...(assignedCourses.not_accessed || []), ...(assignedCourses.failed || [])].filter(
				(course) => !courseIsCompleted(course)
			);
		const seen = new Set();
		let rows = [];
		(Array.isArray(source) ? source : []).forEach((course) => {
			if (!course?.id || seen.has(course.id)) return;
			seen.add(course.id);
			rows.push(course);
		});
		if (searchQuery.trim()) {
			const needle = searchQuery.trim().toLowerCase();
			rows = rows.filter((course) =>
				String(course?.title || '').toLowerCase().includes(needle) ||
				String(course?.description || '').toLowerCase().includes(needle) ||
				String(course?.short_description || '').toLowerCase().includes(needle)
			);
		}
		return rows;
	}, [assignedCourses, completedCourseRows, studentFilter, searchQuery]);

	const getStudentFilterCount = (filter) => {
		if (filter.id === 'maps') {
			// toate cursurile atribuite: nefinalizate + finalizate (cele două liste nu se suprapun)
			return getStudentFilterCount({ id: 'unfinished' }) + getStudentFilterCount({ id: 'completed' });
		}
		if (filter.id === 'unfinished') {
			const seen = new Set();
			return [...(assignedCourses.in_progress || []), ...(assignedCourses.not_accessed || []), ...(assignedCourses.failed || [])].filter((course) => {
				const id = Number(course?.id);
				if (!Number.isFinite(id) || seen.has(id) || courseIsCompleted(course)) return false;
				seen.add(id);
				return true;
			}).length;
		}
		if (filter.id === 'completed') return completedCourseRows.length;
		return null;
	};

	const allCoursesCompleted = !isAdmin && completedCourseRows.length > 0
		&& getStudentFilterCount({ id: 'unfinished' }) === 0;

	const renderAssignedCourseCard = (course, index) => {
		const status = course.status || studentFilter;
		const accentColor = COURSE_MAP_ACCENT_COLORS[(index + 2) % COURSE_MAP_ACCENT_COLORS.length];
		const coverSrc = courseCoverSrc(course);
		const imageUrl = coverSrc || COURSE_SHOWCASE_FALLBACK_IMAGE;
		const progress = course.progress_percentage ?? course.progress ?? 0;
		const subtitleParts = [];
		if (course.short_description?.trim()) subtitleParts.push(String(course.short_description).trim());
		if (status === 'failed') subtitleParts.push(t('Nepromovat'));
		else if (status === 'completed' || Number(progress) >= 100) subtitleParts.push(t('Finalizat'));
		else if (status === 'in_progress') subtitleParts.push(Number(progress) > 0 ? t('Progres {progress}', { progress: courseProgressLabel(progress) }) : courseProgressText(course, { status, progress }));
		else subtitleParts.push(t('Neaccesat'));
		const subtitle = subtitleParts.join(' · ');
		const ctaLabel = status === 'not_accessed'
			? 'Începe cursul'
			: status === 'completed'
				? 'Vezi cursul'
				: 'Continuă cursul';

		return (
			<article key={`assigned-course-${course.id}`} className="course-map-showcase-tile">
				<CourseShowcaseCard
					className="courses-page-map-tile-showcase"
					imageUrl={imageUrl}
					title={course.title || t('Curs')}
					subtitle={subtitle}
					deadlineLabel={courseDeadlineLabel(course)}
					progress={status === 'in_progress' || status === 'failed' ? progress : status === 'completed' ? 100 : 0}
					progressLabel={status === 'in_progress' && Number(progress) <= 0 ? courseProgressText(course, { status, progress }) : undefined}
					themeHsl={hexToHslSpace(accentColor)}
					onOpen={() => navigate(`/courses/${course.id}`)}
					ctaLabel={ctaLabel}
				/>
			</article>
		);
	};

	if (loading || authLoading) {
		return (
			<div className="courses-page-modern">
				<div className="courses-page-loading">
					<div className="courses-page-spinner" />
					<p>{t('Se încarcă cursurile...')}</p>
				</div>
			</div>
		);
	}

	if (error) {
		return (
			<div className="courses-page-modern">
				<div className="courses-page-error">
					<div className="courses-page-error-icon">
						<WarningCircle size={28} weight="duotone" aria-hidden />
					</div>
					<h2>{t('Eroare')}</h2>
					<p>{t(error)}</p>
					<button
						className="courses-page-btn lms-btn-primary courses-page-btn-primary"
						onClick={() => window.location.reload()}
					>
						{t('Incearca din nou')}
					</button>
				</div>
			</div>
		);
	}

	return (
		<div className={`courses-page-modern ${!isAdmin ? 'courses-page-student' : ''}`}>
			<div className={!isAdmin ? 'courses-page-student-main' : undefined}>
				{!isAdmin && nextLesson ? (
					<div className="courses-page-resume-wrap">
						<ResumeLearningWidget variant="banner" nextLesson={nextLesson} />
					</div>
				) : null}
				<div className="courses-page-hero">
					<div className={`courses-page-hero-content${!isAdmin ? ' courses-page-hero-content--student' : ''}`}>
						<div className="courses-page-hero-text">
							<h1 className="courses-page-hero-title">{isAdmin ? t('Mape cursuri') : t(STUDENT_FILTER_TITLES[studentFilter])}</h1>
							{!isAdmin ? (
								<div className="courses-page-student-filters" role="group" aria-label={t('Filtrare mape și cursuri')}>
									{STUDENT_COURSE_FILTERS.map((filter) => {
										const count = getStudentFilterCount(filter);
										const active = studentFilter === filter.id;
										const filterAria = count == null
											? t(filter.ariaLabel)
											: t(`${filter.ariaLabel}: {count}`, { count });
										return (
											<button
												key={filter.id}
												type="button"
												aria-pressed={active}
												aria-label={filterAria}
												className={`courses-page-student-filter${active ? ' is-active' : ''}`}
												onClick={() => setStudentFilter(filter.id)}
											>
												{count != null ? (
													<span className="courses-page-student-filter-count">{count}</span>
												) : null}
												<span className="courses-page-student-filter-label">{t(filter.label)}</span>
											</button>
										);
									})}
								</div>
							) : null}
						</div>
						<div className="courses-page-search-wrapper courses-page-hero-search">
							<MagnifyingGlass className="courses-page-search-icon" size={20} weight="bold" aria-hidden />
							<input
								type="text"
								className="courses-page-search-input"
								aria-label={
									studentFilter === 'completed'
										? t('Caută cursuri finalizate')
										: studentFilter === 'unfinished'
											? t('Caută cursuri nefinalizate')
											: t('Caută mape')
								}
								placeholder={
									!isAdmin && studentFilter === 'completed'
										? t('Caută un curs finalizat...')
										: !isAdmin && studentFilter === 'unfinished'
											? t('Caută un curs nepromovat...')
											: t('Caută după titlu sau descriere...')
								}
								value={searchQuery}
								onChange={(e) => setSearchQuery(e.target.value)}
							/>
							{searchQuery && (
								<button
									type="button"
									className="courses-page-search-clear"
									onClick={() => setSearchQuery('')}
									aria-label={t('Șterge căutarea')}
								>
									<X size={16} weight="bold" aria-hidden />
								</button>
							)}
						</div>
						{isAdmin && (
							<div className="courses-page-admin-hero-actions">
								<button
									className="courses-page-create-btn courses-page-create-btn-secondary"
									onClick={() => navigate('/admin/content?tab=course-maps')}
								>
									<span>{t('Administrare mape')}</span>
								</button>
								<button
									className="courses-page-create-btn"
									onClick={() => navigate('/admin/courses/new')}
								>
									<Plus size={20} weight="bold" aria-hidden />
									<span>{t('Creeaza Curs Nou')}</span>
								</button>
							</div>
						)}
					</div>
				</div>

				<div className="courses-page-content">
					{!isAdmin ? (
						<>
							{(assignedCourses.all || []).length === 0
								&& !nextLesson
								&& standaloneCourses.length === 0
								&& (Array.isArray(courseMaps) ? courseMaps : []).length === 0 ? (
								<section className="courses-page-empty-assigned" aria-label={t('Cursuri atribuite')}>
									<h2 className="courses-page-empty-title">{t('Nu ai încă un curs atribuit')}</h2>
									<p className="courses-page-empty-text">
										{t('Când un administrator îți alocă un curs, îl vei găsi aici și vei putea continua lecția din acest ecran. Dacă ai nevoie de acces, trimite un mesaj echipei.')}
									</p>
									<button
										type="button"
										className="courses-page-btn courses-page-btn-secondary"
										onClick={() => navigate('/messages')}
									>
										{t('Deschide mesajele')}
									</button>
								</section>
							) : null}
						</>
					) : null}
					{!isAdmin && (studentFilter === 'completed' || studentFilter === 'unfinished') ? (
						<section className="courses-page-filtered-section" aria-label={t(STUDENT_FILTER_TITLES[studentFilter])}>
							<div className="courses-page-filtered-header">
								<h2 className="courses-page-filtered-title">{t(STUDENT_FILTER_TITLES[studentFilter])}</h2>
								<span className="courses-page-filtered-count">{filteredAssignedCourses.length}</span>
							</div>
							<div className="courses-page-maps-grid">
								{filteredAssignedCourses.map(renderAssignedCourseCard)}
								{filteredAssignedCourses.length === 0 ? (
									<EmptyState
									className="courses-page-empty"
									icon={<Books size={30} weight="bold" />}
									title={searchQuery ? t('Nu am găsit cursuri') : t('Niciun curs în această categorie')}
									text={searchQuery
												? t('Încearcă un alt termen de căutare.')
												: studentFilter === 'unfinished'
													? t('Cursurile începute sau încă neaccesate vor apărea aici.')
													: t('Cursurile pe care le finalizezi vor apărea aici.')}
								>
										{searchQuery ? (
											<button
												className="courses-page-btn courses-page-btn-secondary"
												onClick={() => setSearchQuery('')}
											>
												{t('Golește căutarea')}
											</button>
										) : null}
									</EmptyState>
								) : null}
							</div>
						</section>
					) : null}

					{(isAdmin || studentFilter === 'maps') ? (
						<section className="courses-page-filtered-section" aria-label={isAdmin ? t('Mape cursuri') : t('Mape')}>
							{!isAdmin ? (
								<div className="courses-page-filtered-header">
									<h2 className="courses-page-filtered-title">{t('Mape')}</h2>
									<span className="courses-page-filtered-count">{filteredCourseMaps.length + filteredStandaloneCourses.length}</span>
								</div>
							) : null}
							<div className="courses-page-maps-grid">
							{filteredCourseMaps.map((map, index) => {
								const accentColor = map.accent_color || COURSE_MAP_ACCENT_COLORS[index % COURSE_MAP_ACCENT_COLORS.length];
								const subtitle = map.description?.trim() ? String(map.description).trim() : null;

								return (
									<article key={map.id} className="course-map-showcase-tile">
										<CourseMapFolderTile
											className="courses-page-map-tile-showcase"
											title={map.name || t('Mapa')}
											subtitle={subtitle}
											count={map.courses_count ?? 0}
											color={accentColor}
											imageUrl={mapFolderCardImageUrl(map)}
											coverFocus={map.cover_focus}
											progress={map.progress_percentage ?? map.progress ?? 0}
											onOpen={() => navigate(`/courses/map/${map.id}`)}
											ctaLabel="Deschide mapa"
										/>
									</article>
								);
							})}

							{!isAdmin
								? filteredStandaloneCourses.map((course, index) => {
										const accentColor = COURSE_MAP_ACCENT_COLORS[(index + 1) % COURSE_MAP_ACCENT_COLORS.length];
										const coverSrc = courseCoverSrc(course);
										const imageUrl = coverSrc || COURSE_SHOWCASE_FALLBACK_IMAGE;
										const subtitleParts = [];
										if (course.short_description?.trim()) subtitleParts.push(String(course.short_description).trim());
										if (course.estimated_duration_minutes) subtitleParts.push(t('{minutes} min', { minutes: course.estimated_duration_minutes }));
										const subtitle = subtitleParts.join(' · ') || t('Curs direct');
										return (
											<article key={`standalone-course-${course.id}`} className="course-map-showcase-tile">
												<CourseShowcaseCard
													className="courses-page-map-tile-showcase"
													imageUrl={imageUrl}
													title={course.title || t('Curs')}
													subtitle={subtitle}
													deadlineLabel={courseDeadlineLabel(course)}
													progress={course.progress_percentage ?? 0}
													themeHsl={hexToHslSpace(accentColor)}
													onOpen={() => navigate(`/courses/${course.id}`)}
													ctaLabel="Deschide cursul"
												/>
											</article>
										);
									})
								: null}

							{filteredCourseMaps.length === 0 && (isAdmin || filteredStandaloneCourses.length === 0) ? (
								<EmptyState
									className="courses-page-empty"
									icon={<Books size={30} weight="bold" />}
									title={searchQuery
											? t('Nu am găsit mape')
											: allCoursesCompleted ? t('Ai finalizat toate cursurile') : t('Nu există mape disponibile')}
									text={searchQuery
											? t('Încearcă un alt termen de căutare.')
											: allCoursesCompleted
												? t('Cursurile terminate le găsești oricând la Finalizate.')
												: t('Cursurile atribuite apar în mape; cele care nu sunt în nicio mapă apar direct aici.')}
								>
									{searchQuery ? (
										<button
											className="courses-page-btn courses-page-btn-secondary"
											onClick={() => setSearchQuery('')}
										>
											{t('Golește căutarea')}
										</button>
									) : (
										isAdmin && (
											<button
												className="courses-page-btn lms-btn-primary courses-page-btn-primary"
												onClick={() => navigate('/admin/content?tab=course-maps')}
											>
												<Plus size={20} weight="bold" aria-hidden />
												<span>{t('Creeaza prima mapa')}</span>
											</button>
										)
									)}
								</EmptyState>
							) : null}
						</div>
						</section>
					) : null}

				</div>
			</div>
		</div>
	);
};

export default CoursesPage;
