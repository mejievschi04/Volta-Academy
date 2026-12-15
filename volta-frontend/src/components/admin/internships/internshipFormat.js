/** Afișarea unui stagiu: date, statut, progres și nota la testul final. */

export const OPEN_STATUSES = ['pending', 'active'];

/** Statuturi care închid stagiul fără ca stagiarul să fi terminat: la ele se poate suspenda contul. */
export const LEAVING_STATUSES = ['withdrawn', 'rejected_store', 'rejected_cip'];

export function formatDate(value) {
	if (!value) return '—';
	const date = new Date(`${value}T00:00:00`);
	if (Number.isNaN(date.getTime())) return value;
	return date.toLocaleDateString('ro-RO', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function formatDateTime(value) {
	if (!value) return '';
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return value;
	return date.toLocaleString('ro-RO', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function progressLabel(progress) {
	if (!progress) return null;
	const percent = progress.total > 0 ? Math.round((progress.completed / progress.total) * 100) : 0;
	return { ...progress, percent };
}

export function scoreLabel(score) {
	if (!score) return null;
	if (score.pending_review) return { text: 'În verificare', tone: 'pending' };
	const value = Number(score.percentage);
	const text = `${Number.isInteger(value) ? value : value.toFixed(1)}%`;
	return { text, tone: score.passed ? 'passed' : 'failed' };
}

export function today() {
	const now = new Date();
	const pad = (n) => String(n).padStart(2, '0');
	return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
