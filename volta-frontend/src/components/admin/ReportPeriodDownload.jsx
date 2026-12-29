import React, { useState } from 'react';
import { useToast } from '../../contexts/ToastContextShared.js';
import { logger } from '../../utils/logger';

const MONTHS = ['Ianuarie', 'Februarie', 'Martie', 'Aprilie', 'Mai', 'Iunie', 'Iulie', 'August', 'Septembrie', 'Octombrie', 'Noiembrie', 'Decembrie'];
const CUSTOM = 'custom';

/**
 * Descărcarea unui raport Excel pe un an, o lună sau o perioadă aleasă.
 * `download` primește parametrii pentru server: { year }, { year, month } sau { date_from, date_to }.
 */
export default function ReportPeriodDownload({ label, reportName, title, errorMessage, download }) {
	const { error: showError } = useToast();
	const currentYear = new Date().getFullYear();
	const [year, setYear] = useState(currentYear);
	const [month, setMonth] = useState('');
	const [from, setFrom] = useState('');
	const [to, setTo] = useState('');
	const [loading, setLoading] = useState(false);
	const custom = month === CUSTOM;
	const invalidRange = custom && Boolean(from && to) && from > to;
	const ready = !custom || (from && to && !invalidRange);

	const handleDownload = async () => {
		setLoading(true);
		try {
			await download(custom ? { date_from: from, date_to: to } : { year, ...(month ? { month: Number(month) } : {}) });
		} catch (err) {
			logger.error(`${label} failed`, err);
			showError(errorMessage);
		} finally {
			setLoading(false);
		}
	};

	return (
		<div className="admin-events-report" role="group" aria-label={label}>
			<select
				className="admin-events-report-year"
				aria-label={`Luna sau perioada ${reportName}`}
				value={month}
				onChange={(e) => setMonth(e.target.value)}
				disabled={loading}
			>
				<option value="">Tot anul</option>
				{MONTHS.map((name, index) => (
					<option key={name} value={index + 1}>{name}</option>
				))}
				<option value={CUSTOM}>Perioadă aleasă</option>
			</select>
			{custom ? (
				<>
					<label className="admin-events-report-date">
						De la
						<input type="date" className="admin-events-report-year" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} disabled={loading} />
					</label>
					<label className="admin-events-report-date">
						Până la
						<input type="date" className="admin-events-report-year" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} disabled={loading} />
					</label>
				</>
			) : (
				<select
					className="admin-events-report-year"
					aria-label={`Anul ${reportName}`}
					value={year}
					onChange={(e) => setYear(Number(e.target.value))}
					disabled={loading}
				>
					{[0, 1, 2, 3].map((back) => (
						<option key={back} value={currentYear - back}>{currentYear - back}</option>
					))}
				</select>
			)}
			<button type="button" className="lms-btn-secondary" onClick={handleDownload} disabled={loading || !ready} title={title}>
				{loading ? 'Se generează…' : `${label} (.xlsx)`}
			</button>
			{invalidRange ? <p className="admin-events-report-error" role="alert">Data de sfârșit este înaintea celei de început.</p> : null}
		</div>
	);
}
