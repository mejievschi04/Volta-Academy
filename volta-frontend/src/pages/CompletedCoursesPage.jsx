import React, { useState, useEffect } from 'react';
import EmptyState from '../components/ui/EmptyState';
import { Link, useNavigate } from 'react-router-dom';
import { profileService } from '../services/api';
import { GraduationCap, ArrowLeft } from '@phosphor-icons/react';
import { useRegisterPageRefresh } from '../contexts/PageRefreshContext';
import { useT } from '../contexts/LanguageContextShared.js';



const CompletedCoursesPage = () => {
	const navigate = useNavigate();
	const t = useT();

	const [coursesCompleted, setCoursesCompleted] = useState([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(null);

	const fetchCompletedCourses = async ({ silent = false } = {}) => {
		try {
			if (!silent) setLoading(true);
			const profile = await profileService.getProfile();
			setCoursesCompleted(profile.coursesCompleted || []);
		} catch (err) {
			console.error('Error fetching completed courses:', err);
			if (!silent) setError('Nu s-a putut încărca cursurile finalizate');
		} finally {
			if (!silent) setLoading(false);
		}
	};

	useEffect(() => {
		fetchCompletedCourses();
	}, []);

	useRegisterPageRefresh(() => fetchCompletedCourses({ silent: true }));

	if (loading) {
		return (
			<div className="admin-container">
				<div className="lms-dashboard-loading">{t('Se încarcă...')}</div>
			</div>
		);
	}

	if (error) {
		return (
			<div className="admin-container">
				<p style={{ color: 'red' }}>{t(error)}</p>
			</div>
		);
	}

	return (
		<div className="admin-container">
			{/* Header */}
			<div className="admin-page-header">
				<div className="admin-page-header-content">
					<button
						type="button"
						onClick={() => navigate('/profile')}
						className="va-btn-back"
						style={{ alignSelf: 'flex-start', width: 'auto', marginBottom: '1rem' }}
					>
						<ArrowLeft size={18} weight="bold" aria-hidden />
						<span>{t('Înapoi la Profil')}</span>
					</button>
					<h1 className="admin-page-title">{t('Cursuri finalizate')}</h1>
					<p className="admin-page-subtitle">
						{coursesCompleted.length === 1
							? t('{count} curs completat', { count: coursesCompleted.length })
							: t('{count} cursuri completate', { count: coursesCompleted.length })}
					</p>
				</div>
			</div>

			{/* Content */}
			<div className="va-completed-courses-cards">
				{coursesCompleted.length > 0 ? (
					coursesCompleted.map((course) => (
						<div className="va-completed-course-card" key={course.id}>
							<div className="va-completed-course-card-header">
								<h3 className="va-completed-course-card-title">{course.title}</h3>
								<div className="va-completed-course-card-badge">
									{t('✓ Completat')}
								</div>
							</div>
							<p className="va-completed-course-card-description">{course.description}</p>
							<div className="va-completed-course-card-actions">
								<Link
									to={`/courses/${course.id}`}
									state={{ backTo: '/completed-courses' }}
									className="lms-btn-secondary lms-btn-sm"
								>
									{t('Revizualizează cursul')}
								</Link>
							</div>
						</div>
					))
				) : (
					<EmptyState icon={<GraduationCap size={30} weight="bold" />} title={t('Nu ai finalizat niciun curs încă')}>
						<Link to="/courses" className="lms-btn-primary">{t('Explorează cursuri')}</Link>
					</EmptyState>
				)}
			</div>
		</div>
	);
};

export default CompletedCoursesPage;
