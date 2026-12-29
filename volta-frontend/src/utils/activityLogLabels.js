/** Helpers pentru jurnalul de activitate — texte în română, fără coduri brute în UI. */
import { formatPercent } from './formatPercent.js';
import { htmlToText } from './sanitizeHtml.js';

function stripHtml(html) {
	if (!html) return '';
	return htmlToText(html);
}

/** Titlurile lecției / testului / cursului: întâi cele atașate de server, apoi cele salvate la eveniment. */
function logTitles(log) {
	const ctx = log?.context && typeof log.context === 'object' ? log.context : {};
	const nv = log?.new_values && typeof log.new_values === 'object' ? log.new_values : {};
	return {
		lesson: ctx.lesson_title || nv.lesson_title || '',
		test: ctx.test_title || nv.test_title || nv.exam_title || '',
		course: ctx.course_title || nv.course_title || '',
	};
}

const quote = (title) => `„${title}”`;
const inCourse = (course) => (course ? ` din cursul ${quote(course)}` : '');

function formatMinutes(seconds) {
	const sec = Number(seconds) || 0;
	if (sec < 60) return `${sec} secunde`;
	const min = Math.round(sec / 60);
	return min === 1 ? '1 minut' : `${min} minute`;
}

/** „„A”, „B”, „C” și încă 2” — maxim trei titluri, ca rândul să rămână scurt. */
function titleList(titles, max = 3) {
	const unique = [...new Set(titles.filter(Boolean))];
	if (unique.length === 0) return '';
	const shown = unique.slice(0, max).map(quote).join(', ');
	const rest = unique.length - max;
	return rest > 0 ? `${shown} și încă ${rest}` : shown;
}

/** Denumire afișată în română pentru fiecare cod de acțiune din jurnal. */
export const ACTION_LABELS_RO = {
	completed_course: 'Finalizare curs',
	completed_lesson: 'Finalizare lecție',
	completed_exam: 'Finalizare test (notă)',
	enrolled_course: 'Înscriere la curs',
	logged_in: 'Autentificare',
	session_started: 'Sesiune platformă (deschidere app)',
	logged_out: 'Deconectare',
	'telemetry.admin_course_created': 'Creare curs (administrator)',
	'telemetry.admin_course_version_published': 'Publicare versiune curs',
	'telemetry.admin_test_created': 'Creare test (administrator)',
	'telemetry.admin_test_published': 'Publicare test',
	'telemetry.admin_test_created_from_course': 'Creare test din curs',
	'telemetry.learner_attempt_started': 'Începere încercare la test',
	'telemetry.learner_answer_saved': 'Salvare răspuns la test',
	'telemetry.learner_attempt_submitted': 'Trimitere încercare la test',
	'telemetry.learner_result_viewed': 'Vizualizare rezultat test',
	'telemetry.learner_retake_weak_areas_started': 'Reluare test pe zone slabe',
	'telemetry.learner_focus_seconds': 'Timp petrecut pe lecție (telemetrie)',
	'builder.upload_content_file': 'Încărcare fișier de conținut',
	'builder.create_module': 'Creare modul',
	'builder.create_lesson': 'Creare lecție',
	'builder.update_lesson': 'Actualizare lecție',
	'builder.create_content_block': 'Creare bloc de conținut',
	'builder.update_content_block': 'Actualizare bloc de conținut',
	'builder.delete_content_block': 'Ștergere bloc de conținut',
	'builder.reorder_content_blocks': 'Reordonare blocuri de conținut',
	'builder.submit_for_review': 'Trimitere curs spre verificare',
	'builder.publish_course': 'Publicare curs',
	'builder.reorder_modules': 'Reordonare module',
	'builder.reorder_lessons': 'Reordonare lecții',
	'builder.move_lesson': 'Mutare lecție',
	'builder.update_module_status': 'Actualizare stare modul',
	'builder.update_lesson_status': 'Actualizare stare lecție',
	'builder.update_lesson_preview': 'Actualizare previzualizare lecție',
	'builder.set_lesson_prerequisite': 'Setare condiționare între lecții',
	'builder.clone_course': 'Clonare curs',
	'builder.create_version': 'Creare versiune curs',
	'builder.restore_version': 'Restaurare versiune curs',
};

/** Contul poate fi șters definitiv; numele rămâne în descrierea salvată la eveniment („Ana s-a autentificat”). */
function logUserName(log) {
	if (log?.user?.name) return log.user.name;
	const match = stripHtml(log?.description || '').trim().match(/^(.+?) (?:s-a |a (?:deschis|finalizat|promovat|trimis) )/);
	return match ? match[1] : 'Un utilizator';
}

const isDeletedAccount = (log) => Boolean(log?.user?.deleted_at || (!log?.user && logUserName(log) !== 'Un utilizator'));

/** Acțiunile din editor spun și la ce s-a lucrat: „Creare lecție „Siguranța” din cursul „Electrică””. */
function adminActionLine(log) {
	const t = logTitles(log);
	const own = t.lesson || t.test || (log.action === 'builder.create_module' ? log.new_values?.title : '');
	const label = getActionLabelRo(log.action);
	if (own) return `${label} ${quote(own)}${inCourse(t.course)}`;
	return t.course ? `${label} ${quote(t.course)}` : label;
}

export function getActionLabelRo(action) {
	if (!action) return 'Acțiune nespecificată';
	if (ACTION_LABELS_RO[action]) return ACTION_LABELS_RO[action];
	return 'Activitate înregistrată în jurnal';
}

/** Etichete pentru evenimentele agregate din dashboard (câmpul `type`). */
export const DASHBOARD_ACTIVITY_TYPE_LABEL_RO = {
	enrollment: 'Înscriere',
	completion: 'Finalizare',
	lesson_completed: 'Lecție finalizată',
	learning_time: 'Timp de studiu',
	payment: 'Plată',
	course_created: 'Curs nou',
	user_registered: 'Utilizator nou',
	exam_submitted: 'Test trimis',
	test: 'Test',
	course_published: 'Curs publicat',
	user_invited: 'Invitație',
};

/** Linie scurtă pentru feed-ul din dashboard când nu există cod `action`. */
export function getDashboardActivityActionLabel(activity) {
	const raw = activity?.action;
	if (raw && typeof raw === 'string' && raw.trim()) {
		return getActionLabelRo(raw.trim());
	}
	const t = activity?.type;
	if (t && DASHBOARD_ACTIVITY_TYPE_LABEL_RO[t]) {
		return DASHBOARD_ACTIVITY_TYPE_LABEL_RO[t];
	}
	return 'Activitate în platformă';
}

/** Un singur rând, pe română simplu — fără nume de acțiuni din cod. */
export function getFriendlyLogLine(log) {
	const descRaw = log.description || '';
	const desc = stripHtml(descRaw).trim();
	const telemetryGeneric = /^Telemetry event:/i.test(desc);
	const nv = log.new_values && typeof log.new_values === 'object' ? log.new_values : {};
	const name = logUserName(log);
	const action = log.action || '';

	if (action.startsWith('builder.') || action.startsWith('telemetry.admin_')) {
		return `${name}: ${adminActionLine(log)}`;
	}

	// Jurnalul admin (rânduri cu `context`): textul se compune din titluri, ca să spună ce lecție / ce test.
	// Pagina cursantului nu are `context` și își păstrează descrierile.
	const t = logTitles(log);
	const structured = Boolean(log.context);
	if (structured && action === 'completed_lesson' && t.lesson) {
		return `${name} a finalizat lecția ${quote(t.lesson)}${inCourse(t.course)}.`;
	}
	if (structured && (action === 'completed_course' && t.course)) {
		return `${name} a finalizat cursul ${quote(t.course)}.`;
	}
	if (structured && (action === 'enrolled_course' && t.course)) {
		return `${name} s-a înscris la cursul ${quote(t.course)}.`;
	}
	if (structured && (action === 'completed_exam' || action === 'telemetry.learner_attempt_submitted')) {
		const pct = nv.percentage ?? nv.score_percentage ?? nv.percent;
		const verb = action === 'completed_exam' ? 'a promovat' : 'a trimis';
		const what = t.test ? `testul ${quote(t.test)}` : 'un test';
		const score = nv.needs_manual_review ? ' — așteaptă verificarea' : (pct != null ? ` — ${formatPercent(pct)}` : '');
		if (t.test || pct != null) return `${name} ${verb} ${what}${inCourse(t.course)}${score}.`;
	}
	if (structured && (action === 'telemetry.learner_focus_seconds')) {
		const time = nv.seconds ? ` (${formatMinutes(nv.seconds)})` : '';
		return t.lesson
			? `${name} a citit lecția ${quote(t.lesson)}${inCourse(t.course)}${time}.`
			: `${name} a citit o lecție${time}.`;
	}

	if (desc && !telemetryGeneric) {
		return desc;
	}

	if (action === 'logged_in') {
		return `${name} s-a autentificat în platformă.`;
	}
	if (action === 'logged_out') {
		return `${name} s-a deconectat.`;
	}
	if (action === 'completed_course') {
		return t.course ? `${name} a finalizat cursul ${quote(t.course)}.` : `${name} a finalizat un curs.`;
	}
	if (action === 'completed_lesson') {
		return t.lesson ? `${name} a finalizat lecția ${quote(t.lesson)}.` : `${name} a finalizat o lecție.`;
	}
	if (action === 'completed_exam' || action === 'telemetry.learner_attempt_submitted') {
		const pct = nv.percentage ?? nv.score_percentage ?? nv.percent;
		const what = t.test ? `testul ${quote(t.test)}` : 'un test';
		const verb = action === 'completed_exam' ? 'a finalizat' : 'a trimis';
		return pct != null ? `${name} ${verb} ${what} și a obținut ${formatPercent(pct)}.` : `${name} ${verb} ${what}.`;
	}
	if (action === 'telemetry.learner_focus_seconds') {
		const sec = nv.seconds;
		return sec ? `${name} a petrecut timp pe o lecție (${sec} secunde).` : `${name} a avansat la o lecție.`;
	}
	if (action === 'telemetry.learner_attempt_started') {
		return `${name} a început un test.`;
	}
	if (action === 'telemetry.learner_result_viewed') {
		return `${name} a vizualizat rezultatul unui test.`;
	}
	if (action === 'telemetry.learner_answer_saved') {
		return `${name} a salvat un răspuns la test.`;
	}
	if (action === 'telemetry.learner_retake_weak_areas_started') {
		return `${name} a reluat testul pe zone slabe.`;
	}

	if (telemetryGeneric) {
		if (action) {
			return `${name}: ${getActionLabelRo(action)}`;
		}
		const rest = desc.replace(/^Telemetry event:\s*/i, '').trim();
		if (rest) {
			return `${name}: ${getActionLabelRo(`telemetry.${rest}`)}`;
		}
		return `${name} — activitate în platformă`;
	}
	return desc || `${name} — activitate în platformă`;
}

function localDayKey(value) {
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return '';
	const month = String(date.getMonth() + 1).padStart(2, '0');
	const day = String(date.getDate()).padStart(2, '0');
	return `${date.getFullYear()}-${month}-${day}`;
}

function storedCount(log) {
	const count = Number(log?.new_values?.count);
	return Number.isFinite(count) && count > 1 ? count : 1;
}

/** Același utilizator, același tip de eveniment, aceeași zi calendaristică. */
export function groupActivityLogs(logs) {
	const groups = [];
	const byKey = new Map();
	(logs || []).forEach((log) => {
		// jurnalul admin primește gruparea de la server (rândurile se paginează acolo)
		const key = log.group_key || `${log.user_id ?? 'none'}|${log.action || ''}|${localDayKey(log.created_at)}`;
		let group = byKey.get(key);
		if (!group) {
			group = { key, items: [] };
			byKey.set(key, group);
			groups.push(group);
		}
		group.items.push(log);
	});
	return groups;
}

export function activityGroupCount(group) {
	return (group?.items || []).reduce((sum, log) => sum + storedCount(log), 0);
}

/** Rândul din listă: o singură activitate păstrează textul ei, repetările devin un total. */
export function getGroupedLogLine(group) {
	const items = group?.items || [];
	const lead = items[0];
	if (!lead) return '';
	const count = activityGroupCount(group);
	if (count <= 1) return getFriendlyLogLine(lead);

	const name = logUserName(lead);
	const action = lead.action || '';
	if (action === 'session_started') return `${name} a intrat în aplicație de ${count} ori.`;
	if (action === 'logged_in') return `${name} s-a autentificat de ${count} ori.`;
	if (action === 'logged_out') return `${name} s-a deconectat de ${count} ori.`;
	// Jurnalul admin: grupul numește lecțiile / testele / cursurile din el
	if (lead.context) {
		const titles = (key) => titleList(items.map((log) => logTitles(log)[key]));
		const suffix = (list) => (list ? `: ${list}` : '');
		if (action === 'completed_lesson') return `${name} a finalizat ${count} lecții${suffix(titles('lesson'))}.`;
		if (action === 'completed_course') return `${name} a finalizat ${count} cursuri${suffix(titles('course'))}.`;
		if (action === 'enrolled_course') return `${name} s-a înscris la ${count} cursuri${suffix(titles('course'))}.`;
		if (action === 'completed_exam') return `${name} a promovat ${count} teste${suffix(titles('test'))}.`;
		if (action === 'telemetry.learner_attempt_submitted') {
			return `${name} a trimis ${count} teste${suffix(titles('test'))}.`;
		}
		if (action === 'telemetry.learner_focus_seconds') {
			const seconds = items.reduce((sum, log) => sum + Number(log.new_values?.seconds || 0), 0);
			const lessons = titles('lesson');
			const time = seconds > 0 ? ` (${formatMinutes(seconds)} în total)` : '';
			return lessons ? `${name} a citit${time}: ${lessons}.` : `${name} a citit lecții${time}.`;
		}
	}
	if (action === 'completed_lesson') return `${name} a finalizat ${count} lecții.`;
	if (action === 'completed_course') return `${name} a finalizat ${count} cursuri.`;
	if (action === 'completed_exam' || action === 'telemetry.learner_attempt_submitted') {
		return `${name} a susținut ${count} teste.`;
	}
	if (action === 'telemetry.learner_focus_seconds') {
		const seconds = items.reduce((sum, log) => sum + Number(log.new_values?.seconds || 0), 0);
		return seconds > 0
			? `${name} a petrecut timp pe lecții (${Math.round(seconds / 60)} minute, ${count} înregistrări).`
			: `${name} a avansat la lecții de ${count} ori.`;
	}
	return `${name}: ${getActionLabelRo(action)} · ${count} înregistrări`;
}

const plural = (n, one, many) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/**
 * Rândul scurt din jurnalul admin: doar cine și câte („a finalizat 5 lecții”).
 * Denumirile lecțiilor / testelor apar la deschiderea rândului (getActivityDetailLine).
 */
export function getShortGroupLine(group) {
	const items = group?.items || [];
	const lead = items[0];
	if (!lead) return '';
	const count = activityGroupCount(group);
	const name = `${logUserName(lead)}${isDeletedAccount(lead) ? ' (cont șters)' : ''}`;
	const action = lead.action || '';
	const distinct = (key) => new Set(items.map((log) => logTitles(log)[key] || log.id)).size;

	switch (action) {
		case 'completed_lesson':
			return `${name} a finalizat ${plural(count, 'lecție', 'lecții')}`;
		case 'completed_course':
			return `${name} a finalizat ${plural(count, 'curs', 'cursuri')}`;
		case 'enrolled_course':
			return `${name} s-a înscris la ${plural(count, 'curs', 'cursuri')}`;
		case 'completed_exam':
			return `${name} a promovat ${plural(count, 'test', 'teste')}`;
		case 'telemetry.learner_attempt_submitted': {
			const pct = lead.new_values?.percentage ?? lead.new_values?.score_percentage ?? lead.new_values?.percent;
			if (count === 1 && lead.new_values?.needs_manual_review) return `${name} a trimis 1 test · așteaptă verificarea`;
			return count === 1 && pct != null
				? `${name} a trimis 1 test · ${formatPercent(pct)}`
				: `${name} a trimis ${plural(count, 'test', 'teste')}`;
		}
		case 'telemetry.learner_focus_seconds': {
			const seconds = items.reduce((sum, log) => sum + Number(log.new_values?.seconds || 0), 0);
			const time = seconds > 0 ? ` · ${formatMinutes(seconds)}` : '';
			return `${name} a citit ${plural(distinct('lesson'), 'lecție', 'lecții')}${time}`;
		}
		case 'session_started':
			return count > 1 ? `${name} a intrat în aplicație de ${count} ori` : `${name} a intrat în aplicație`;
		case 'logged_in':
			return count > 1 ? `${name} s-a autentificat de ${count} ori` : `${name} s-a autentificat`;
		case 'logged_out':
			return count > 1 ? `${name} s-a deconectat de ${count} ori` : `${name} s-a deconectat`;
		default:
			return count > 1
				? `${name}: ${getActionLabelRo(action)} (${count})`
				: `${name}: ${adminActionLine(lead)}`;
	}
}

/** Linia unui eveniment din rândul deschis: fără numele persoanei (e deja în rând). */
export function getActivityDetailLine(log) {
	const name = logUserName(log);
	const line = getFriendlyLogLine(log).replace(/\.$/, '');
	for (const prefix of [`${name}: `, `${name} `]) {
		if (line.startsWith(prefix)) {
			const rest = line.slice(prefix.length);
			return rest.charAt(0).toUpperCase() + rest.slice(1);
		}
	}
	return line;
}
