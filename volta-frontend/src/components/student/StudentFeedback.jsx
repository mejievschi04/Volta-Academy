import React, { useId, useState } from 'react';
import { Star, TelegramLogo, WhatsappLogo, X } from '@phosphor-icons/react';
import Modal from '../common/Modal';
import '../../styles/student-feedback.css';

const channels = [
	{ name: 'WhatsApp', url: 'https://wa.me/37378567866', Icon: WhatsappLogo },
	{ name: 'Telegram', url: 'https://t.me/Mjsky03', Icon: TelegramLogo },
];

export default function StudentFeedback({ required = false, onComplete }) {
	const id = useId();
	const [open, setOpen] = useState(false);
	const [rating, setRating] = useState(0);
	const [ratingError, setRatingError] = useState(false);
	const [comment, setComment] = useState('');
	const [submitting, setSubmitting] = useState(false);
	const [submitError, setSubmitError] = useState('');

	function close() {
		setRatingError(false);
		setOpen(false);
	}

	async function send(event) {
		event.preventDefault();
		const destination = new URL(event.nativeEvent.submitter.value);
		const message = [`Feedback Volta Academy · Nota ${rating}/5`, comment.trim()].filter(Boolean).join('\n\n');
		destination.searchParams.set('text', message);

		if (!required) {
			window.open(destination.href, '_blank', 'noopener,noreferrer');
			close();
			return;
		}

		setSubmitting(true);
		setSubmitError('');
		// Reserve the tab on the click so opening it does not depend on network timing.
		const tab = window.open('about:blank', '_blank');
		if (tab) tab.opener = null;
		try {
			await onComplete();
		} catch {
			tab?.close();
			setSubmitError('Nu am putut salva progresul. Încearcă din nou.');
			setSubmitting(false);
			return;
		}
		if (tab && !tab.closed) {
			tab.location.replace(destination.href);
		} else {
			window.location.assign(destination.href);
		}
	}

	return (
		<>
			{!required && <button type="button" className="lms-btn-secondary" onClick={() => setOpen(true)}>Lasă feedback</button>}
			<Modal
				isOpen={required || open}
				onClose={close}
				closeOnEscape={!required}
				closeOnBackdropClick={!required}
				ariaLabelledby={`${id}-title`}
				ariaDescribedby={`${id}-description`}
				className="student-feedback-overlay"
				contentClassName="student-feedback-dialog"
				unstyledContent
			>
				<form className="student-feedback-form" onSubmit={send} aria-busy={submitting}>
					<header className="student-feedback-header">
						<h2 id={`${id}-title`} tabIndex={required ? 0 : undefined} data-modal-initial-focus={required || undefined}>
							Cum ți se pare platforma?
						</h2>
						{!required && (
							<button className="student-feedback-close" type="button" aria-label="Închide" onClick={close} data-modal-initial-focus>
								<X size={20} aria-hidden />
							</button>
						)}
						<p id={`${id}-description`} className="student-feedback-description">
							Platforma este în continuă dezvoltare. Feedbackul tău ne ajută să o îmbunătățim.
						</p>
					</header>

					<fieldset
						className="student-feedback-rating"
						aria-describedby={ratingError ? `${id}-error` : undefined}
						onInvalid={event => {
							event.preventDefault();
							setRatingError(true);
							event.currentTarget.querySelector('input:required').focus();
						}}
					>
						<legend>Nota ta</legend>
						<div className="student-feedback-stars">
							{[1, 2, 3, 4, 5].map(value => (
								<label key={value} className={value <= rating ? 'is-filled' : undefined}>
									<input
										type="radio"
										name={`${id}-rating`}
										value={value}
										aria-label={value === 1 ? '1 stea din 5' : `${value} stele din 5`}
										checked={rating === value}
										required={value === 1}
										onChange={() => {
											setRating(value);
											setRatingError(false);
										}}
									/>
									<Star size={27} weight={value <= rating ? 'fill' : 'regular'} aria-hidden />
								</label>
							))}
						</div>
						{ratingError && <p id={`${id}-error`} className="student-feedback-error" role="alert">Alege o notă înainte de a continua.</p>}
					</fieldset>

					<div className="student-feedback-message">
						<label htmlFor={`${id}-comment`}>Mesaj <span>Opțional</span></label>
						<textarea
							id={`${id}-comment`}
							rows={3}
							maxLength={1000}
							placeholder="Ce ți-a plăcut sau ce putem îmbunătăți?"
							value={comment}
							onChange={event => setComment(event.target.value)}
						/>
					</div>

					<footer className="student-feedback-footer">
						<span>{submitting ? 'Se pregătește…' : 'Trimite prin'}</span>
						<div className="student-feedback-actions">
							{channels.map(({ name, url, Icon }) => (
								<button key={name} type="submit" value={url} aria-label={name} title={name} disabled={submitting}>
									<Icon size={25} weight="fill" aria-hidden />
								</button>
							))}
						</div>
					</footer>
					{submitError && <p className="student-feedback-error" role="alert">{submitError}</p>}
				</form>
			</Modal>
		</>
	);
}
