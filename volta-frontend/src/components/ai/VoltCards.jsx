import React from 'react';
import { Check, CheckCircle, DownloadSimple } from '@phosphor-icons/react';
import { getLessonContentFromPlanItem, summarizeVoltPlanOperations } from '../../utils/voltCoursePlan';

const OPERATION_LABELS = {
	create_module: 'Modul nou',
	update_module: 'Modul modificat',
	delete_module: 'Modul șters',
	create_lesson: 'Lecție nouă',
	update_lesson: 'Lecție modificată',
	delete_lesson: 'Lecție ștearsă',
	move_lesson: 'Lecție mutată',
	reorder_modules: 'Altă ordine a modulelor',
	reorder_lessons: 'Altă ordine a lecțiilor',
};

const operationKey = (op) => String(op?.op || '').trim().replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

/** Textul lecției, cu paragrafe, fără să executăm nimic din HTML-ul primit. */
function lessonText(lesson) {
	const html = getLessonContentFromPlanItem(lesson)
		.replace(/<br\s*\/?>/gi, '\n')
		.replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n');
	return (new DOMParser().parseFromString(html, 'text/html').body.textContent || '')
		.replace(/[ \t]+/g, ' ')
		.replace(/\s*\n\s*/g, '\n\n')
		.trim();
}

const Expandable = ({ label, children }) => (children
	? <details><summary>{label}</summary><div className="volt-draft-detail">{children}</div></details>
	: <span>{label}</span>);

const Lessons = ({ lessons }) => (
	<ul>
		{lessons.map((lesson, index) => (
			<li key={index}>
				<Expandable label={lesson?.title || lesson?.name || 'Lecție'}>{lessonText(lesson)}</Expandable>
			</li>
		))}
	</ul>
);

const SavedNote = ({ children }) => (
	<p className="volt-draft-saved">
		<CheckCircle size={18} weight="fill" aria-hidden="true" />
		<b>{children}</b>
	</p>
);

const Confirm = ({ card, label, busy, onApply, onDismiss, saved }) => (card.state === 'saved'
	? <SavedNote>{saved}</SavedNote>
	: (
		<div className="volt-draft-actions">
			<button type="button" className="volt-btn is-primary" onClick={onApply} disabled={busy}>
				{busy ? 'Se salvează…' : label}
			</button>
			<button type="button" className="volt-btn" onClick={onDismiss} disabled={busy}>Renunță</button>
		</div>
	));

const TestCard = ({ card, ...actions }) => (
	<section className="volt-draft" aria-label={`Test: ${card.title}`}>
		<h3>{card.title}</h3>
		{card.description && <p>{card.description}</p>}
		<ol>
			{card.questions.map((question, index) => (
				<li key={index}>
					<Expandable label={question.content}>
						{question.answers?.length > 0 && (
							<ul className="volt-answers">
								{question.answers.map((answer, answerIndex) => (
									<li key={answerIndex} className={answer.is_correct ? 'is-correct' : undefined}>
										{answer.text}
										{answer.is_correct && <Check size={16} weight="bold" aria-label="răspuns corect" />}
									</li>
								))}
							</ul>
						)}
					</Expandable>
				</li>
			))}
		</ol>
		{card.state === 'pending' && card.previousCount != null && (
			<p>Întrebări acum: {card.previousCount}. După salvare: {card.questions.length}.</p>
		)}
		{card.state === 'pending' && card.removed > 0 && (
			<p className="volt-draft-warning">Atenție: întrebări existente care vor fi șterse: {card.removed}.</p>
		)}
		<Confirm
			card={card}
			{...actions}
			label={card.id ? 'Salvează modificările' : 'Salvează testul'}
			saved={card.created ? 'Salvat ca ciornă, în Conținut, la Teste' : 'Modificările sunt salvate'}
		/>
	</section>
);

const MapCard = ({ card, ...actions }) => (
	<section className="volt-draft" aria-label={`Mapă: ${card.name}`}>
		<h3>{card.name}</h3>
		{card.description && <p>{card.description}</p>}
		{card.course_ids.length > 0 && <p>Cursuri adăugate în mapă: {card.course_ids.length}</p>}
		{card.attachFailed && (
			<p className="volt-draft-warning">Mapa e salvată, dar cursurile nu au putut fi adăugate în ea.</p>
		)}
		<Confirm
			card={card}
			{...actions}
			label={card.id ? 'Salvează modificările' : 'Salvează mapa'}
			saved={card.created ? 'Salvată în Conținut, la Cursuri' : 'Modificările sunt salvate'}
		/>
	</section>
);

const CourseCard = ({ card }) => {
	const modules = card.plan?.modules || card.plan?.course?.modules || [];
	return (
		<section className="volt-draft" aria-label={`Curs: ${card.plan?.title || 'ciornă'}`}>
			<h3>{card.plan?.title || card.plan?.course?.title || 'Curs nou'}</h3>
			{modules.map((module, index) => (
				<div key={index} className="volt-module">
					<h4>{module.title || module.name || 'Modul'}</h4>
					<Lessons lessons={Array.isArray(module.lessons) ? module.lessons : []} />
				</div>
			))}
			<SavedNote>Salvat ca ciornă, în Conținut, la Cursuri</SavedNote>
		</section>
	);
};

const PlanCard = ({ card, ...actions }) => {
	const operations = card.plan.operations;
	const { counts } = summarizeVoltPlanOperations(card.plan);
	const keys = operations.map(operationKey);
	const changesModules = keys.some((key) => key === 'create_module' || key === 'update_module');
	const changesLessons = keys.some((key) => key === 'create_lesson' || key === 'update_lesson')
		|| operations.some((op) => Array.isArray(op?.lessons) && op.lessons.length > 0);

	return (
		<section className="volt-draft" aria-label="Modificări în curs">
			<h3>Modificări în curs</h3>
			{card.plan.summary && <p>{card.plan.summary}</p>}
			<ul>
				{operations.map((op, index) => {
					const title = op?.title || op?.name;
					const label = `${OPERATION_LABELS[keys[index]] || 'Modificare'}${title ? `: ${title}` : ''}`;
					return (
						<li key={index}>
							<Expandable label={label}>{lessonText(op)}</Expandable>
							{Array.isArray(op?.lessons) && op.lessons.length > 0 && <Lessons lessons={op.lessons} />}
						</li>
					);
				})}
			</ul>
			{card.state === 'pending' && counts.delete > 0 && (
				<p className="volt-draft-warning">Atenție: unele elemente vor fi șterse.</p>
			)}
			{card.state === 'pending' && changesModules && !changesLessons && (
				<p className="volt-draft-warning">Atenție: modificările nu conțin lecții. Pot fi incomplete.</p>
			)}
			<Confirm card={card} {...actions} label="Aplică modificările" saved="Modificările sunt în curs" />
		</section>
	);
};

const REPORT_PREVIEW_ROWS = 10;

const ReportCard = ({ card, onDownload }) => (
	<section className="volt-draft" aria-label={`Raport: ${card.title}`}>
		<h3>{card.title}</h3>
		{card.rows.length > 0 && (
			<div className="volt-table" tabIndex={0} role="group" aria-label="Primele rânduri din raport">
				<table>
					<thead>
						<tr>{card.headers.map((header, index) => <th key={index}>{header}</th>)}</tr>
					</thead>
					<tbody>
						{card.rows.slice(0, REPORT_PREVIEW_ROWS).map((row, index) => (
							<tr key={index}>{row.map((cell, cellIndex) => <td key={cellIndex}>{cell ?? ''}</td>)}</tr>
						))}
					</tbody>
				</table>
			</div>
		)}
		{card.rows.length > REPORT_PREVIEW_ROWS && (
			<p>Aici sunt primele {REPORT_PREVIEW_ROWS} rânduri din {card.rows.length}. Restul e în fișier.</p>
		)}
		<div className="volt-draft-actions">
			<button type="button" className="volt-btn" onClick={onDownload}>
				<DownloadSimple size={18} aria-hidden="true" />
				Descarcă din nou
			</button>
		</div>
	</section>
);

const CARDS = { test: TestCard, map: MapCard, course: CourseCard, plan: PlanCard, report: ReportCard };

/** Rezultatul unei acțiuni, direct în conversație: îl verifici, îl salvezi și îl continui tot aici. */
const VoltCard = ({ card, ...actions }) => {
	if (card.state === 'dismissed' || card.state === 'replaced') return null;
	const Card = CARDS[card.type];
	return <Card card={card} {...actions} />;
};

export default VoltCard;
