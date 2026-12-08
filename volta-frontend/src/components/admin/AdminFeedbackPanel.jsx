import React, { useEffect, useState } from 'react';
import { Star } from '@phosphor-icons/react';
import { adminService } from '../../services/api';
import './AdminFeedbackPanel.css';

const formatScore = new Intl.NumberFormat('ro-RO', { maximumFractionDigits: 1 });

export default function AdminFeedbackPanel() {
	const [page, setPage] = useState(1);
	const [result, setResult] = useState(null);
	const [error, setError] = useState(false);

	useEffect(() => {
		let active = true;
		adminService.getFeedback(page)
			.then(data => { if (active) setResult(data); })
			.catch(() => { if (active) setError(true); });
		return () => { active = false; };
	}, [page]);

	function changePage(nextPage) {
		setResult(null);
		setPage(nextPage);
	}

	const scores = result?.scores;

	return (
		<section className="admin-settings-section admin-feedback-panel" aria-labelledby="admin-feedback-title">
			<h2 className="admin-settings-section-title" id="admin-feedback-title">Feedback utilizatori</h2>
			{error && <p role="alert">Feedbackul nu a putut fi încărcat.</p>}
			{!result && !error && <p role="status">Se încarcă feedbackul…</p>}
			{scores?.total === 0 && <p>Încă nu ai primit evaluări.</p>}
			{scores?.total > 0 && (
				<>
					<dl className="admin-feedback-summary">
						<div>
							<dt>Scor mediu</dt>
							<dd>{formatScore.format(result.average)} / 5</dd>
						</div>
						<div>
							<dt>Evaluări</dt>
							<dd>{scores.total}</dd>
						</div>
					</dl>
					<ul className="admin-feedback-list">
						{scores.data.map(({ user_id, name, rating, message }) => (
							<li key={user_id}>
								<div className="admin-feedback-row">
									<strong>{name}</strong>
									<span><Star size={17} weight="fill" aria-hidden /> {rating} / 5</span>
								</div>
								{message && <p>{message}</p>}
							</li>
						))}
					</ul>
					{scores.last_page > 1 && (
						<nav className="admin-feedback-pagination" aria-label="Pagini feedback">
							<button type="button" className="lms-btn-secondary" disabled={page === 1} onClick={() => changePage(page - 1)}>Înapoi</button>
							<span>Pagina {page} din {scores.last_page}</span>
							<button type="button" className="lms-btn-secondary" disabled={page >= scores.last_page} onClick={() => changePage(page + 1)}>Înainte</button>
						</nav>
					)}
				</>
			)}
		</section>
	);
}
