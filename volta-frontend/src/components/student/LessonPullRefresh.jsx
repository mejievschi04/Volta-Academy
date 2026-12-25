import { useLessonPullRefresh } from '../../hooks/useLessonPullRefresh';
import { createPortal } from 'react-dom';
import { useT } from '../../contexts/LanguageContextShared.js';
import './LessonPullRefresh.css';

export default function LessonPullRefresh({ onRefresh }) {
	const t = useT();
	const { pull, refreshing, ready } = useLessonPullRefresh(onRefresh);
	const visible = pull > 6 || refreshing;
	const label = refreshing
		? t('Se actualizează')
		: ready
			? t('Eliberează pentru actualizare')
			: t('Trage pentru actualizare');

	return createPortal((
		<div
			className={`lesson-pull-refresh${visible ? ' is-visible' : ''}${refreshing ? ' is-refreshing' : ''}`}
			style={{ '--lesson-pull': `${pull}px` }}
			aria-hidden={!visible}
		>
			<div className="lesson-pull-refresh-chip" role="status" aria-live="polite">
				<span className="lesson-pull-refresh-spinner" />
				<span>{label}</span>
			</div>
		</div>
	), document.body);
}
