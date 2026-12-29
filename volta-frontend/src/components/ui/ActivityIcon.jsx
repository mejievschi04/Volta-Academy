import React from 'react';
import { BookOpen, Check, Exam, GraduationCap, Plus, SignIn, SignOut, Trophy } from '@phosphor-icons/react';

const ICONS = {
	completed_course: Trophy,
	completed_lesson: BookOpen,
	completed_exam: Exam,
	enrolled_course: Plus,
	logged_in: SignIn,
	logged_out: SignOut,
	'telemetry.learner_attempt_submitted': Exam,
};

/** Iconița unei acțiuni din jurnalul de activitate. */
export default function ActivityIcon({ action }) {
	const Icon = ICONS[action] || (String(action || '').startsWith('telemetry.learner') ? GraduationCap : Check);
	return <Icon size={18} weight="bold" aria-hidden />;
}
