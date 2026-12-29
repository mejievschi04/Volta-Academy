import '../styles/achievements-modern.css';
import React, { useState, useEffect } from 'react';
import { achievementsService } from '../services/api';
import { useRegisterPageRefresh } from '../contexts/PageRefreshContext';



import { useToast } from '../contexts/ToastContextShared.js';
import { useT } from '../contexts/LanguageContextShared.js';
import { dateLocale } from '../i18n/languageStore.js';
import { logger } from '../utils/logger';

/** Sub o oră, minutele („0h” la câteva minute de învățare părea că timpul nu se înregistrează). */
function formatLearningTime(achievements, t) {
	const minutes = Number(achievements?.learning_minutes);
	if (Number.isFinite(minutes) && minutes < 60) return t('{count} min', { count: Math.max(0, minutes) });
	return t('{count}h', { count: achievements?.learning_hours || 0 });
}
import { BookOpenText, GraduationCap, Medal, RocketLaunch, Star, Target, Timer } from '@phosphor-icons/react';

/** Serverul trimite etapele cu emoji; pe ecran folosim iconițele aplicației. */
const MILESTONE_ICONS = { '🎯': Target, '🌟': Star, '🚀': RocketLaunch, '🎓': GraduationCap };

function MilestoneIcon({ emoji }) {
	const Icon = MILESTONE_ICONS[emoji] || Medal;
	return <Icon size={22} weight="bold" aria-hidden />;
}

/** „75% finalizat - Titlul cursului”: se traduce doar etapa, titlul cursului rămâne al lui. */
function milestoneTitle(title, t) {
	const [stage, ...course] = String(title || '').split(' - ');
	return [t(stage), ...course].join(' - ');
}

const AchievementsPage = () => {

	const { error: showError } = useToast();
	const t = useT();
	const [achievements, setAchievements] = useState(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(null);

	const fetchData = async ({ silent = false } = {}) => {
		try {
			if (!silent) setLoading(true);
			const achievementsData = await achievementsService.getAchievements();
			setAchievements(achievementsData);
		} catch (err) {
			logger.error('Error fetching achievements:', err);
			if (!silent) {
				const errorMessage = 'Nu s-au putut încărca realizările';
				setError(errorMessage);
				showError(t(errorMessage));
			}
		} finally {
			if (!silent) setLoading(false);
		}
	};

	useEffect(() => {
		fetchData();
	}, []);

	useRegisterPageRefresh(() => fetchData({ silent: true }));

	if (loading) {
		return (
			<div className="student-achievements-page">
				<div className="student-achievements-loading">
					<div className="student-loading-spinner"></div>
					<p>{t('Se încarcă realizările...')}</p>
				</div>
			</div>
		);
	}

	if (error) {
		return (
			<div className="student-achievements-page">
				<div className="student-achievements-error">
					<p>{t(error)}</p>
				</div>
			</div>
		);
	}

	return (
		<div className="student-achievements-page">
			<div className="student-achievements-header">
				<h1 className="student-achievements-title">{t('Istoric Realizări')}</h1>
			</div>

			{/* Statistics */}
			{achievements && (
				<div className="student-achievements-stats">
					<div className="student-achievements-stat-card">
						<div className="student-achievements-stat-icon"><GraduationCap size={26} weight="bold" aria-hidden /></div>
						<div className="student-achievements-stat-content">
							<div className="student-achievements-stat-value">{achievements.completed_courses || 0}</div>
							<div className="student-achievements-stat-label">{t('Cursuri finalizate')}</div>
						</div>
					</div>
					<div className="student-achievements-stat-card">
						<div className="student-achievements-stat-icon"><BookOpenText size={26} weight="bold" aria-hidden /></div>
						<div className="student-achievements-stat-content">
							<div className="student-achievements-stat-value">{achievements.completed_lessons || 0}</div>
							<div className="student-achievements-stat-label">{t('Lecții finalizate')}</div>
						</div>
					</div>
					<div className="student-achievements-stat-card">
						<div className="student-achievements-stat-icon"><Timer size={26} weight="bold" aria-hidden /></div>
						<div className="student-achievements-stat-content">
							<div className="student-achievements-stat-value">{formatLearningTime(achievements, t)}</div>
							<div className="student-achievements-stat-label">{t('Timp de învățare')}</div>
						</div>
					</div>
				</div>
			)}

			{/* Milestones */}
			{achievements && achievements.milestones && achievements.milestones.length > 0 && (
				<div className="student-achievements-section">
					<h2 className="student-achievements-section-title">
						<span className="student-achievements-section-icon"><Target size={20} weight="bold" aria-hidden /></span>
						<span>{t('Etape atinse')}</span>
					</h2>
					<div className="student-milestones-timeline">
						{achievements.milestones.map((milestone, index) => (
							<div key={index} className="student-milestone-item">
								<div className="student-milestone-icon"><MilestoneIcon emoji={milestone.icon} /></div>
								<div className="student-milestone-content">
									<div className="student-milestone-title">{milestoneTitle(milestone.title, t)}</div>
									<div className="student-milestone-description">{t(milestone.description)}</div>
									<div className="student-milestone-date">
										{new Date(milestone.achieved_at).toLocaleDateString(dateLocale())}
									</div>
								</div>
							</div>
						))}
					</div>
				</div>
			)}
		</div>
	);
};

export default AchievementsPage;
