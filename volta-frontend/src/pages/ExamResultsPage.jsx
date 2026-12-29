import '../styles/exam-results-modern.css';
import EmptyState from '../components/ui/EmptyState';
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import TestsSectionTabs from '../components/student/TestsSectionTabs';
import { useRegisterPageRefresh } from '../contexts/PageRefreshContext';
import {
	CalendarBlank,
	CaretDown,
	CheckCircle,
	Eye,
	Folder,
	HourglassMedium,
	MagnifyingGlass,
	WarningCircle,
	XCircle,
} from '@phosphor-icons/react';
import { examResultsService } from '../services/api';
import { handleApiError } from '../utils/errorHandler';
import { useLanguage, useT } from '../contexts/LanguageContextShared.js';
import { dateLocale } from '../i18n/languageStore.js';
import ExamQuestionReview from '../components/common/ExamQuestionReview';
import { formatPercent } from '../utils/formatPercent';

function asArray(value) {
	return Array.isArray(value) ? value : [];
}

function toNumber(value, fallback = 0) {
	const parsed = Number(value);
	return Number.isFinite(parsed) ? parsed : fallback;
}

function getCourseTitle(result) {
	return result?.exam?.course?.title || result?.test?.course?.title || 'Fără curs';
}

function getCourseKey(result) {
	const course = result?.exam?.course || result?.test?.course;
	return course?.id != null ? `course:${course.id}` : `title:${getCourseTitle(result)}`;
}

function groupByCourse(list) {
	const groups = new Map();
	list.forEach((result) => {
		const key = getCourseKey(result);
		if (!groups.has(key)) groups.set(key, { key, title: getCourseTitle(result), results: [] });
		groups.get(key).results.push(result);
	});
	return [...groups.values()];
}

/** Testele lunare = examenele independente (fără curs), ca în pagina „Teste lunare”. */
function isMonthlyTest(result) {
	return result?.type === 'exam' && !(result?.exam?.course?.id ?? result?.exam?.course_id);
}

function groupByMonth(list, locale) {
	const monthLabel = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' });
	const groups = new Map();
	list.forEach((result) => {
		const date = result?.completed_at ? new Date(result.completed_at) : null;
		const valid = date && !Number.isNaN(date.getTime());
		const key = valid ? `month:${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}` : 'month:unknown';
		const label = valid ? monthLabel.format(date) : 'Fără dată';
		if (!groups.has(key)) {
			groups.set(key, { key, title: label.charAt(0).toUpperCase() + label.slice(1), results: [], icon: 'month' });
		}
		groups.get(key).results.push(result);
	});
	return [...groups.values()];
}

function isPendingReview(result) {
	return Boolean((result?.needs_manual_review || result?.status === 'pending_review') && !result?.reviewed_at);
}

function getResultState(result) {
	if (isPendingReview(result)) {
		return { key: 'pending', label: 'În curs de corectare' };
	}
	if (result?.passed) {
		return { key: 'passed', label: 'Promovat' };
	}
	return { key: 'failed', label: 'Nepromovat' };
}

function testIdentity(result) {
	if (result?.test_id) return `test:${result.test_id}`;
	if (result?.exam_id) return `exam:${result.exam_id}`;
	return `${result?.type || 'exam'}:${result?.id}`;
}

function latestResultPerTest(list) {
	const byTest = new Map();
	list.forEach((row) => {
		const key = testIdentity(row);
		const current = byTest.get(key);
		if (!current) {
			byTest.set(key, row);
			return;
		}
		const currentTime = new Date(current.completed_at || 0).getTime();
		const nextTime = new Date(row.completed_at || 0).getTime();
		const currentAttempt = Number(current.attempt_number) || 0;
		const nextAttempt = Number(row.attempt_number) || 0;
		if (nextTime > currentTime || (nextTime === currentTime && nextAttempt > currentAttempt)) {
			byTest.set(key, row);
		}
	});
	return [...byTest.values()];
}

/** Card compact: titlu, stare, procent și scor pe un rând; întrebările se deschid la cerere. */
function ResultCard({ result }) {
	const t = useT();
	const [showAnswers, setShowAnswers] = useState(false);
	const state = getResultState(result);
	const percent = formatPercent(toNumber(result.percentage));
	const [details, setDetails] = useState(null);
	const [detailsFailed, setDetailsFailed] = useState(false);
	const questions = asArray(details?.exam?.questions);
	const questionCount = details ? questions.length : toNumber(result?.exam?.questions_count);
	const submittedOnly = Boolean(details?.show_only_submitted_answers);
	const { id: resultId, type: resultType } = result;

	// Întrebările se cer abia la deschidere; `result` e nou după o reîmprospătare, deci se cer din nou.
	useEffect(() => {
		if (!showAnswers) return undefined;
		let cancelled = false;
		examResultsService.getById(resultId, resultType)
			.then((data) => {
				if (cancelled) return;
				setDetails(data);
				setDetailsFailed(false);
			})
			.catch((err) => {
				if (cancelled) return;
				handleApiError(err, 'fetchResultDetails');
				setDetailsFailed(true);
			});
		return () => { cancelled = true; };
	}, [showAnswers, result, resultId, resultType]);

	const answersId = `exam-result-answers-${result.type || 'exam'}-${result.id}`;
	const StateIcon = state.key === 'passed' ? CheckCircle : state.key === 'pending' ? HourglassMedium : XCircle;

	return (
		<article className={`exam-results-test-card is-${state.key}`}>
			<div className="exam-results-test-row">
				<StateIcon size={22} weight="fill" aria-hidden className="exam-results-test-icon" />
				<div className="exam-results-test-main">
					<h3 className="exam-results-test-title">{result?.exam?.title || result?.test?.title || t('Test')}</h3>
					<p className="exam-results-test-meta">
						<span className="exam-results-test-state">{t(state.label)}</span>
						<span>{t('Scor {score} / {total}', { score: toNumber(result.score), total: toNumber(result.total_points ?? result.max_score) })}</span>
					</p>
				</div>
				{state.key !== 'pending' && <span className="exam-results-test-percent">{percent}</span>}
			</div>
			{questionCount > 0 ? (
				<>
					<button
						type="button"
						className="exam-results-test-toggle"
						aria-expanded={showAnswers}
						aria-controls={answersId}
						onClick={() => setShowAnswers((open) => !open)}
					>
						{showAnswers ? t('Ascunde răspunsurile') : t('Vezi răspunsurile ({count})', { count: questionCount })}
						<CaretDown size={14} weight="bold" aria-hidden className="exam-results-test-toggle-caret" />
					</button>
					{showAnswers && (
						<div id={answersId} className="student-exam-final-feedback exam-results-test-answers" aria-busy={!details && !detailsFailed}>
							{!details && (
								<p className="exam-results-test-missing" role="status">
									{detailsFailed ? t('Nu s-au putut încărca răspunsurile.') : t('Se încarcă răspunsurile...')}
								</p>
							)}
							{questions.map((question, index) => (
								<ExamQuestionReview
									key={question.id ?? index}
									question={question}
									index={index}
									result={details}
									submittedOnly={submittedOnly}
								/>
							))}
						</div>
					)}
				</>
			) : (
				<p className="exam-results-test-missing">{t('Detaliile întrebărilor nu sunt disponibile.')}</p>
			)}
		</article>
	);
}

const STATUS_FILTERS = [
	{ id: 'all', label: 'Toate' },
	{ id: 'passed', label: 'Promovate' },
	{ id: 'failed', label: 'Nepromovate' },
];

const SORT_FILTERS = [
	{ id: 'recent', label: 'Recente' },
	{ id: 'oldest', label: 'Vechi' },
];

const ExamResultsPage = () => {
	const t = useT();
	const { lang } = useLanguage();
	const [results, setResults] = useState([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(null);
	const [query, setQuery] = useState('');
	const [filterStatus, setFilterStatus] = useState('all');
	const [sortBy, setSortBy] = useState('recent');
	const [openCourses, setOpenCourses] = useState(() => new Set());
	const [activeSection, setActiveSection] = useState(null);

	const toggleCourse = (key) => setOpenCourses((prev) => {
		const next = new Set(prev);
		if (next.has(key)) next.delete(key);
		else next.add(key);
		return next;
	});

	const loadResults = async ({ silent = false } = {}) => {
		try {
			if (!silent) {
				setLoading(true);
				setError(null);
			}
			const data = await examResultsService.getAll({ view: 'cards' });
			setResults(latestResultPerTest(Array.isArray(data) ? data : []));
		} catch (err) {
			handleApiError(err, 'fetchExamResults');
			if (!silent) setError('Nu s-au putut încărca rezultatele testelor.');
		} finally {
			if (!silent) setLoading(false);
		}
	};

	useEffect(() => {
		loadResults();
	}, []);

	useRegisterPageRefresh(() => loadResults({ silent: true }));

	const filteredResults = useMemo(() => {
		const needle = query.trim().toLowerCase();
		return [...results]
			.filter((result) => {
				const state = getResultState(result).key;
				if (filterStatus !== 'all' && state !== filterStatus) return false;
				if (!needle) return true;
				const title = result?.exam?.title || result?.test?.title || t('Test');
				const course = result?.exam?.course?.title || result?.test?.course?.title || t('Fără curs');
				return `${title} ${course}`.toLowerCase().includes(needle);
			})
			.sort((a, b) => {
				const dateA = new Date(a.completed_at || 0).getTime();
				const dateB = new Date(b.completed_at || 0).getTime();
				return sortBy === 'oldest' ? dateA - dateB : dateB - dateA;
			});
	}, [results, query, filterStatus, sortBy, t]);

	const resultSections = useMemo(() => {
		const monthly = filteredResults.filter(isMonthlyTest);
		const courseTests = filteredResults.filter((result) => !isMonthlyTest(result));
		return [
			{ id: 'courses', title: 'Teste din cursuri', count: courseTests.length, groups: groupByCourse(courseTests) },
			{ id: 'monthly', title: 'Teste lunare', count: monthly.length, groups: groupByMonth(monthly, dateLocale(lang)) },
		];
	}, [filteredResults, lang]);
	// Implicit: prima secțiune cu rezultate (cursurile, apoi testele lunare)
	const currentSectionId = activeSection
		?? resultSections.find((section) => section.count > 0)?.id
		?? 'courses';
	const currentSection = resultSections.find((section) => section.id === currentSectionId);
	const searching = query.trim() !== '';

	if (loading) {
		return (
			<div className="exam-results-page">
				<div className="exam-results-loading">
					<div className="lms-spinner" />
					<p>{t('Se încarcă rezultatele...')}</p>
				</div>
			</div>
		);
	}

	return (
		<div className="exam-results-page">
			<section className="exam-results-page-header exam-results-page-header--simple">
				<h1 className="exam-results-page-title">{t('Rezultate teste')}</h1>
			</section>

			{error && (
				<div className="exam-results-error">
					<WarningCircle size={18} weight="bold" aria-hidden />
					<span>{t(error)}</span>
				</div>
			)}

			<TestsSectionTabs />

			<div className="exam-results-controls">
				<div className="exam-results-button-row" role="group" aria-label={t('Filtru teste')}>
					{STATUS_FILTERS.map((filter) => (
						<button
							key={filter.id}
							type="button"
							className={`exam-results-filter-btn ${filterStatus === filter.id ? 'is-active' : ''}`}
							aria-pressed={filterStatus === filter.id}
							onClick={() => setFilterStatus(filter.id)}
						>
							{t(filter.label)}
						</button>
					))}
				</div>
				<div className="exam-results-button-row" role="group" aria-label={t('Ordine teste')}>
					{SORT_FILTERS.map((filter) => (
						<button
							key={filter.id}
							type="button"
							className={`exam-results-filter-btn ${sortBy === filter.id ? 'is-active' : ''}`}
							aria-pressed={sortBy === filter.id}
							onClick={() => setSortBy(filter.id)}
						>
							{t(filter.label)}
						</button>
					))}
				</div>
				<div className="exam-results-search">
					<MagnifyingGlass size={18} weight="bold" aria-hidden />
					<input
						type="search"
						value={query}
						onChange={(event) => setQuery(event.target.value)}
						placeholder={t('Caută după test sau curs')}
						aria-label={t('Caută teste')}
					/>
				</div>
			</div>

			{results.length > 0 && (
				<div className="exam-results-section-tabs" role="tablist" aria-label={t('Tip teste')}>
					{resultSections.map((section) => (
						<button
							key={section.id}
							type="button"
							role="tab"
							id={`exam-results-tab-${section.id}`}
							aria-selected={section.id === currentSectionId}
							aria-controls="exam-results-section-panel"
							className={`exam-results-section-tab${section.id === currentSectionId ? ' is-active' : ''}`}
							onClick={() => setActiveSection(section.id)}
						>
							{t(section.title)}
							<span className="exam-results-section-tab-count">{section.count}</span>
						</button>
					))}
				</div>
			)}

			{currentSection && currentSection.count > 0 ? (
				<div
					id="exam-results-section-panel"
					role="tabpanel"
					aria-labelledby={`exam-results-tab-${currentSection.id}`}
					className="exam-results-stack"
				>
					{currentSection.groups.map((group) => {
						// La căutare mapele se deschid singure, ca rezultatele găsite să fie vizibile.
						const isOpen = searching || openCourses.has(group.key);
						const passedCount = group.results.filter((result) => getResultState(result).key === 'passed').length;
						const panelId = `exam-results-course-${group.key.replace(/[^a-z0-9-]/gi, '-')}`;
						return (
							<section key={group.key} className={`exam-results-course${isOpen ? ' is-open' : ''}`}>
								<button
									type="button"
									className="exam-results-course-toggle"
									aria-expanded={isOpen}
									aria-controls={panelId}
									onClick={() => toggleCourse(group.key)}
									disabled={searching}
								>
									{group.icon === 'month' ? (
										<CalendarBlank size={22} weight="duotone" aria-hidden className="exam-results-course-icon" />
									) : (
										<Folder size={22} weight="duotone" aria-hidden className="exam-results-course-icon" />
									)}
									<span className="exam-results-course-name">{group.title === 'Fără curs' || group.title === 'Fără dată' ? t(group.title) : group.title}</span>
									<span className="exam-results-course-count">
										{group.results.length === 1 ? t('1 test') : t('{count} teste', { count: group.results.length })} · {t('{count} promovate', { count: passedCount })}
									</span>
									<CaretDown size={18} weight="bold" aria-hidden className="exam-results-course-caret" />
								</button>
								{isOpen && (
									<div id={panelId} className="exam-results-course-body">
										{group.results.map((result) => (
											<ResultCard key={`${result.type || 'exam'}:${result.id}`} result={result} />
										))}
									</div>
								)}
							</section>
						);
					})}
				</div>
			) : (
				<EmptyState
					icon={<Eye size={30} weight="bold" />}
					title={results.length === 0
						? t('Nu ai rezultate încă')
						: filteredResults.length === 0
							? t('Niciun test pentru filtrele alese')
							: t('Niciun rezultat la {section}', {
								section: currentSection?.title ? t(currentSection.title).toLowerCase() : t('această secțiune'),
							})}
					text={results.length === 0
						? t('Finalizează un test pentru a vedea scorul aici.')
						: filteredResults.length === 0
							? t('Schimbă filtrul sau căutarea.')
							: t('Rezultatele tale sunt în cealaltă secțiune.')}
				>
					{results.length === 0 ? <Link to="/courses" className="lms-btn-primary">{t('Mergi la cursuri')}</Link> : null}
				</EmptyState>
			)}
		</div>
	);
};

export default ExamResultsPage;
