import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FileText, PaperPlaneTilt, Trash } from '@phosphor-icons/react';
import { guidesService } from '../../services/api';
import { useToast } from '../../contexts/ToastContextShared.js';
import { useT } from '../../contexts/LanguageContextShared.js';
import { isVoltEnabled } from '../../utils/voltAvailability.js';
import { logger } from '../../utils/logger';

const ACCEPT = '.pdf,.docx,.txt,application/pdf,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const ALLOWED = new Set(['pdf', 'docx', 'txt']);
const MAX_BYTES = 50 * 1024 * 1024;

const FIXED_ANSWERS = new Set([
	'Nu am găsit răspunsul în documentele încărcate.',
	'Nu există încă documente încărcate.',
]);

function extensionOf(name) {
	const parts = String(name || '').toLowerCase().split('.');
	return parts.length > 1 ? parts.pop() : '';
}

function formatSize(bytes) {
	const size = Number(bytes) || 0;
	if (size < 1024) return `${size} B`;
	if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
	return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function nextId() {
	return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

const GuidesNotebook = ({ canManage, userId, isAdmin }) => {
	const t = useT();
	// cursantul nu poate încărca documente, deci nu-i spunem că poate
	const assistantOffText = canManage
		? 'Asistentul nu este disponibil momentan. Documentele pot fi încărcate în continuare.'
		: 'Asistentul nu este disponibil momentan.';
	const { success: showSuccess, error: showError } = useToast();
	const fileRef = useRef(null);
	const logRef = useRef(null);
	const [documents, setDocuments] = useState([]);
	const [loadingDocs, setLoadingDocs] = useState(true);
	const [docsError, setDocsError] = useState(null);
	const [uploading, setUploading] = useState(false);
	const [deletingId, setDeletingId] = useState(null);
	const [messages, setMessages] = useState([]);
	const [question, setQuestion] = useState('');
	const [asking, setAsking] = useState(false);
	const voltOn = isVoltEnabled();

	const loadDocuments = useCallback(async () => {
		setLoadingDocs(true);
		setDocsError(null);
		try {
			const data = await guidesService.listDocuments();
			setDocuments(Array.isArray(data?.data) ? data.data : []);
		} catch (err) {
			logger.error('Guide documents', err);
			setDocsError(err.response?.data?.message || 'Nu s-au putut încărca documentele.');
			setDocuments([]);
		} finally {
			setLoadingDocs(false);
		}
	}, []);

	useEffect(() => {
		loadDocuments();
	}, [loadDocuments]);

	useEffect(() => {
		const log = logRef.current;
		if (!log) return;
		log.scrollTop = log.scrollHeight;
	}, [messages, asking]);

	const canDelete = (document) => {
		if (!document || !userId) return false;
		if (isAdmin) return true;
		return canManage && document.uploader?.id === userId;
	};

	const onUpload = async (event) => {
		const file = event.target.files?.[0];
		event.target.value = '';
		if (!file) return;
		const extension = extensionOf(file.name);
		if (!ALLOWED.has(extension)) {
			showError(t('Încarcă un PDF, DOCX sau TXT.'));
			return;
		}
		if (file.size > MAX_BYTES) {
			showError(t('Fișierul este prea mare. Limita este 50 MB.'));
			return;
		}
		setUploading(true);
		try {
			await guidesService.uploadDocument(file);
			showSuccess(t('Document încărcat.'));
			await loadDocuments();
		} catch (err) {
			logger.error('Guide document upload', err);
			const message = err.response?.data?.message || 'Încărcarea documentului a eșuat.';
			showError(t(message));
		} finally {
			setUploading(false);
		}
	};

	const onDelete = async (document) => {
		if (!window.confirm(t('Elimini „{name}” din documentație?', { name: document.original_name }))) return;
		setDeletingId(document.id);
		try {
			await guidesService.deleteDocument(document.id);
			showSuccess(t('Document eliminat.'));
			await loadDocuments();
		} catch (err) {
			logger.error('Guide document delete', err);
			showError(t(err.response?.data?.message || 'Ștergerea a eșuat.'));
		} finally {
			setDeletingId(null);
		}
	};

	const onAsk = async (event) => {
		event.preventDefault();
		const text = question.trim();
		if (!text || asking || !voltOn) return;
		const history = messages.slice(-8).map((message) => ({
			role: message.role,
			content: message.content.slice(0, 4000),
		}));
		setQuestion('');
		setMessages((prev) => [...prev, { id: nextId(), role: 'user', content: text, sources: [] }]);
		setAsking(true);
		try {
			const result = await guidesService.ask({ question: text, history });
			const answer = String(result?.answer || '').trim();
			setMessages((prev) => [...prev, {
				id: nextId(),
				role: 'assistant',
				content: answer || 'Nu s-a putut obține un răspuns.',
				sources: result?.grounded && Array.isArray(result.sources) ? result.sources : [],
			}]);
		} catch (err) {
			logger.error('Guide ask', err);
			const status = err.response?.status;
			const message = status === 404
				? assistantOffText
				: (err.response?.data?.message || 'Nu s-a putut obține un răspuns.');
			showError(t(message));
		} finally {
			setAsking(false);
		}
	};

	const onQuestionKeyDown = (event) => {
		if (event.key === 'Enter' && !event.shiftKey) {
			event.preventDefault();
			event.currentTarget.form?.requestSubmit();
		}
	};

	return (
		<section className="guides-notebook" aria-label={t('Documentație')}>
			<div className="guides-docs">
				<div className="guides-panel-head">
					<h2 className="library-section-title" id="guides-docs-heading">{t('Documentație')}</h2>
					{canManage && (
						<>
							<input
								ref={fileRef}
								className="guides-file-input"
								type="file"
								accept={ACCEPT}
								onChange={onUpload}
							/>
							<button
								type="button"
								className="library-btn library-btn--secondary"
								disabled={uploading}
								onClick={() => fileRef.current?.click()}
							>
								{uploading ? t('Se încarcă...') : t('Încarcă document')}
							</button>
						</>
					)}
				</div>
				{canManage && (
					<p className="guides-panel-note">
						{t('PDF, DOCX sau TXT. Maxim 50 MB.')}
					</p>
				)}
				{docsError && <p className="library-error" role="alert">{t(docsError)}</p>}
				{loadingDocs ? (
					<p className="guides-panel-note">{t('Se încarcă documentele...')}</p>
				) : documents.length === 0 ? (
					<p className="guides-panel-note">
						{canManage
							? t('Încarcă un PDF, DOCX sau TXT ca să poți pune întrebări.')
							: t('Când apar documente, poți pune întrebări despre ele.')}
					</p>
				) : (
					<ul className="guides-doc-list" aria-labelledby="guides-docs-heading">
						{documents.map((document) => (
							<li key={document.id} className="guides-doc-row">
								<FileText size={18} weight="duotone" aria-hidden />
								<div className="guides-doc-copy">
									<p className="guides-doc-name" title={document.original_name}>{document.original_name}</p>
									<p className="guides-doc-meta">
										{formatSize(document.size_bytes)}
										{document.uploader?.name ? ` · ${document.uploader.name}` : ''}
									</p>
								</div>
								{canDelete(document) && (
									<button
										type="button"
										className="library-btn va-btn-delete library-btn--danger library-btn--icon"
										disabled={deletingId === document.id}
										onClick={() => onDelete(document)}
										title={t('Șterge documentul')}
										aria-label={t('Șterge documentul')}
									>
										<Trash size={16} weight="bold" aria-hidden />
									</button>
								)}
							</li>
						))}
					</ul>
				)}
			</div>

			<div className="guides-chat">
				<div className="guides-panel-head">
					<h2 className="library-section-title" id="guides-chat-heading">{t('Întreabă documentele')}</h2>
				</div>
				<p className="guides-panel-note">{t('Răspunsurile folosesc doar fișierele încărcate.')}</p>
				<div
					className="guides-chat-log"
					ref={logRef}
					role="log"
					aria-live="polite"
					aria-relevant="additions"
					aria-labelledby="guides-chat-heading"
					aria-busy={asking}
				>
					{!voltOn && (
						<p className="guides-panel-note">
							{t(assistantOffText)}
						</p>
					)}
					{voltOn && messages.length === 0 && !asking && (
						<p className="guides-panel-note">{t('Pune o întrebare despre documentele încărcate.')}</p>
					)}
					{messages.map((message) => (
						<article
							key={message.id}
							className={message.role === 'user' ? 'guides-chat-question' : 'guides-chat-answer'}
						>
							<p>
								{message.role === 'assistant' && FIXED_ANSWERS.has(message.content)
									? t(message.content)
									: message.content}
							</p>
							{message.sources?.length > 0 && (
								<p className="guides-chat-sources">
									{t('Surse')}: {message.sources.join(', ')}
								</p>
							)}
						</article>
					))}
					{asking && <p className="guides-panel-note">{t('Se caută în documente...')}</p>}
				</div>
				<form className="guides-chat-form" onSubmit={onAsk}>
					<label className="guides-file-input" htmlFor="guides-question">{t('Scrie o întrebare...')}</label>
					<textarea
						id="guides-question"
						rows={2}
						value={question}
						disabled={!voltOn || asking}
						placeholder={t('Scrie o întrebare...')}
						onChange={(event) => setQuestion(event.target.value)}
						onKeyDown={onQuestionKeyDown}
						maxLength={2000}
					/>
					<button
						type="submit"
						className="library-btn lms-btn-primary library-btn--primary"
						disabled={!voltOn || asking || question.trim() === ''}
					>
						<PaperPlaneTilt size={16} weight="bold" aria-hidden />
						{t('Trimite întrebarea')}
					</button>
				</form>
			</div>
		</section>
	);
};

export default GuidesNotebook;
