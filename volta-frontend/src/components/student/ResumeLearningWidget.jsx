import React from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpenText, Broadcast, FileText, Timer, VideoCamera } from '@phosphor-icons/react';
import { useT } from '../../contexts/LanguageContextShared.js';

function resumeMetaLine(nextLesson, t) {
	const parts = [];
	const number = Number(nextLesson.lesson_number);
	const count = Number(nextLesson.lesson_count);
	if (Number.isFinite(number) && number > 0 && Number.isFinite(count) && count > 0) {
		parts.push(t('Lecția {number} din {count}', { number, count }));
	} else if (nextLesson.module_title) {
		parts.push(nextLesson.module_title);
	}
	if (nextLesson.duration_minutes) {
		parts.push(t('aproximativ {minutes} minute', { minutes: nextLesson.duration_minutes }));
	}
	return parts.join(' · ');
}

const ResumeLearningWidget = ({ nextLesson, variant = 'dashboard' }) => {
	const navigate = useNavigate();
	const t = useT();
	const isBanner = variant === 'banner';

	if (!nextLesson) {
		if (isBanner) return null;
		return (
			<div className="student-widget student-resume-widget">
				<div className="student-widget-header">
					<h3>{t('Continuă învățarea')}</h3>
				</div>
				<div className="student-widget-content">
					<p className="student-widget-empty">{t('Nu există lecții disponibile momentan.')}</p>
				</div>
			</div>
		);
	}

	const handleResume = () => {
		// pagina cursului (cu lista lecțiilor și progresul), ca din mape; nu pagina separată a lecției
		navigate(`/courses/${nextLesson.course_id}?lesson=${nextLesson.id}`);
	};

	// curs neînceput: același text ca în Profil
	const notStarted = nextLesson.course_started === false;
	const meta = resumeMetaLine(nextLesson, t);
	// e prima lecție neterminată, deci toate cele dinaintea ei sunt terminate
	const done = (Number(nextLesson.lesson_number) - 1) / Number(nextLesson.lesson_count);

	if (isBanner) {
		return (
			<section className="courses-page-resume" aria-label={t('Continuă învățarea')}>
				<div className="courses-page-resume-copy">
					<p className="courses-page-resume-kicker">{t(notStarted ? 'Începe' : 'Continuă')}</p>
					<h2 className="courses-page-resume-title">{nextLesson.course_title || t('Cursul tău')}</h2>
					{meta ? <p className="courses-page-resume-meta">{meta}</p> : null}
					{nextLesson.title ? (
						<p className="courses-page-resume-lesson">{nextLesson.title}</p>
					) : null}
					{done >= 0 && done < 1 ? (
						<div className="courses-page-resume-bar" aria-hidden>
							<span style={{ width: `${done * 100}%` }} />
						</div>
					) : null}
				</div>
				<button type="button" className="courses-page-btn lms-btn-primary courses-page-btn-primary" onClick={handleResume}>
					{t(notStarted ? 'Începe cursul' : 'Continuă lecția')}
				</button>
			</section>
		);
	}

	return (
		<div className="student-widget student-resume-widget">
			<div className="student-widget-header">
				<h3>{t('Continuă învățarea')}</h3>
			</div>
			<div className="student-widget-content">
				<div className="student-resume-info">
					<div className="student-resume-course">{nextLesson.course_title}</div>
					<div className="student-resume-module">{nextLesson.module_title}</div>
					<div className="student-resume-lesson">
						<span className="student-resume-lesson-icon">
							{nextLesson.type === 'video' ? <VideoCamera size={18} weight="bold" aria-hidden />
								: nextLesson.type === 'text' ? <FileText size={18} weight="bold" aria-hidden />
									: nextLesson.type === 'live' ? <Broadcast size={18} weight="bold" aria-hidden />
										: <BookOpenText size={18} weight="bold" aria-hidden />}
						</span>
						<span className="student-resume-lesson-title">{nextLesson.title}</span>
					</div>
					{meta ? (
						<div className="student-resume-duration">{meta}</div>
					) : nextLesson.duration_minutes ? (
						<div className="student-resume-duration">
							<Timer size={16} weight="bold" aria-hidden /> {t('{minutes} min', { minutes: nextLesson.duration_minutes })}
						</div>
					) : null}
				</div>
				<button
					type="button"
					className="student-btn lms-btn-primary student-btn-primary student-btn-resume"
					onClick={handleResume}
				>
					{t('Continuă lecția →')}
				</button>
			</div>
		</div>
	);
};

export default ResumeLearningWidget;
