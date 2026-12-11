import React, { useId, useState } from 'react';
import { Star, TelegramLogo, WhatsappLogo, X } from '@phosphor-icons/react';
import { useAuth } from '../../contexts/AuthContextShared.js';
import { useToast } from '../../contexts/ToastContextShared.js';
import { useT } from '../../contexts/LanguageContextShared.js';
import Modal from '../common/Modal';
import '../../styles/student-feedback.css';

const channels = [
	{ name: 'WhatsApp', url: 'https://wa.me/37378567866', Icon: WhatsappLogo },
	{ name: 'Telegram', url: 'https://t.me/Mjsky03', Icon: TelegramLogo },
];

export default function StudentFeedback({ required = false }) {
	const t = useT();
	const { submitFeedback } = useAuth();
	const { success } = useToast();
	const id = useId();
	const [open, setOpen] = useState(false);
	const [rating, setRating] = useState(0);
	const [ratingError, setRatingError] = useState(false);
	const [comment, setComment] = useState('');
	const [submitting, setSubmitting] = useState(false);
	const [submitError, setSubmitError] = useState('');

	function close() {
		setRatingError(false);
		setSubmitError('');
		setOpen(false);
	}

	async function send(event) {
		event.preventDefault();
		const channel = event.nativeEvent.submitter?.value;
		const message = comment.trim();
		setSubmitting(true);
		setSubmitError('');
		// Reserve the tab on the click so opening it does not depend on network timing.
		const tab = channel ? window.open('about:blank', '_blank') : null;
		if (tab) tab.opener = null;
		try {
			await submitFeedback(rating, message || null);
		} catch {
			tab?.close();
			setSubmitError('Feedbackul nu a putut fi trimis. Încearcă din nou.');
			setSubmitting(false);
			return;
		}

		success(t('Feedbackul a fost trimis.'));
		setSubmitting(false);
		setRating(0);
		setComment('');
		close();
		if (!channel) return;

		const destination = new URL(channel);
		destination.searchParams.set('text', `${t('Feedback Volta Academy · Nota {rating}/5', { rating })}\n\n${message}`);
		if (tab && !tab.closed) {
			tab.location.replace(destination.href);
		} else {
			window.location.assign(destination.href);
		}
	}

	return (
		<>
			{!required && <button type="button" className="lms-btn-secondary" onClick={() => setOpen(true)}>{t('Lasă feedback')}</button>}
			<Modal
				isOpen={required || open}
				onClose={close}
				closeOnEscape={!required && !submitting}
				closeOnBackdropClick={!required && !submitting}
				ariaLabelledby={`${id}-title`}
				ariaDescribedby={`${id}-description`}
				className="student-feedback-overlay"
				contentClassName="student-feedback-dialog"
				unstyledContent
			>
				<form className="student-feedback-form" onSubmit={send} aria-busy={submitting}>
					<header className="student-feedback-header">
						<h2 id={`${id}-title`} tabIndex={required ? 0 : undefined} data-modal-initial-focus={required || undefined}>
							{t('Cum ți se pare platforma?')}
						</h2>
						{!required && (
							<button className="student-feedback-close" type="button" aria-label={t('Închide')} onClick={close} disabled={submitting} data-modal-initial-focus>
								<X size={20} aria-hidden />
							</button>
						)}
						<p id={`${id}-description`} className="student-feedback-description">
							{t('Platforma este în continuă dezvoltare. Feedbackul tău ne ajută să o îmbunătățim.')}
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
						<legend>{t('Nota ta')}</legend>
						<div className="student-feedback-stars">
							{[1, 2, 3, 4, 5].map(value => (
								<label key={value} className={value <= rating ? 'is-filled' : undefined}>
									<input
										type="radio"
										name={`${id}-rating`}
										value={value}
										aria-label={value === 1 ? t('1 stea din 5') : t('{value} stele din 5', { value })}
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
						{ratingError && <p id={`${id}-error`} className="student-feedback-error" role="alert">{t('Alege o notă înainte de a continua.')}</p>}
					</fieldset>

					<div className="student-feedback-message">
						<label htmlFor={`${id}-comment`}>{t('Mesaj')} <span>{t('Opțional')}</span></label>
						<textarea
							id={`${id}-comment`}
							rows={3}
							maxLength={1000}
							placeholder={t('Ce ți-a plăcut sau ce putem îmbunătăți?')}
							value={comment}
							onChange={event => setComment(event.target.value)}
						/>
					</div>

					<footer className="student-feedback-footer">
						<div className="student-feedback-actions">
							{comment.trim() && channels.map(({ name, url, Icon }) => (
								<button key={name} type="submit" value={url} aria-label={name} title={name} disabled={submitting}>
									<Icon size={25} weight="fill" aria-hidden />
								</button>
							))}
							<button className="student-feedback-submit" type="submit" disabled={submitting}>
								{submitting ? t('Se trimite…') : t('Trimite')}
							</button>
						</div>
					</footer>
					{submitError && <p className="student-feedback-error" role="alert">{t(submitError)}</p>}
				</form>
			</Modal>
		</>
	);
}
