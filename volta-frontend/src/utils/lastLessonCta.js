/**
 * Textul butonului de la ultima lecție, după ce urmează cu adevărat: test de dat, rezultat de văzut
 * (fără încercări sau în corectare) sau încheierea cursului (teste promovate ori curs fără teste).
 */
export function lastLessonCta(progress) {
	if (!progress) return 'Urmează testul';
	if (progress.next_exam?.id) {
		return progress.next_exam.can_take === false ? 'Vezi rezultatul' : 'Urmează testul';
	}
	const lessons = [...(progress.root_lessons || []), ...(progress.modules || []).flatMap((m) => m.lessons || [])];
	const tests = [
		...(progress.course_level_tests || []),
		...(progress.modules || []).flatMap((m) => m.tests || []),
		...lessons.flatMap((l) => l.tests || []),
	];
	return tests.some((test) => !test.passed) ? 'Urmează testul' : 'Finalizează cursul';
}
