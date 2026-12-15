import React, { useEffect, useRef } from 'react';
import { ArrowUp, FileText, Paperclip, X } from '@phosphor-icons/react';

const ACCEPT = '.pdf,.doc,.docx,.txt,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain';
const MAX_HEIGHT = 220;

const LEVELS = [
	['incepator', 'Începător'],
	['mediu', 'Mediu'],
	['avansat', 'Avansat'],
];

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => from + index);

/** Câmpul de scris: text, documente atașate și setările cursului, într-o singură casetă. Acțiunea se alege deasupra. */
const VoltComposer = ({
	value,
	onChange,
	onSubmit,
	canSend,
	busy,
	placeholder,
	locked,
	showCourseSettings,
	courseSettings,
	onCourseSettingChange,
	canAttach,
	documents,
	uploading,
	onFiles,
	onRemoveDocument,
	focusSignal,
}) => {
	const textareaRef = useRef(null);
	const fileRef = useRef(null);

	useEffect(() => {
		const field = textareaRef.current;
		if (!field) return;
		field.style.height = 'auto';
		field.style.height = `${Math.min(field.scrollHeight, MAX_HEIGHT)}px`;
	}, [value]);

	useEffect(() => {
		if (focusSignal) textareaRef.current?.focus();
	}, [focusSignal]);

	return (
		<form
			className={`volt-composer${locked ? ' is-locked' : ''}`}
			onSubmit={(event) => {
				event.preventDefault();
				if (canSend) onSubmit();
			}}
		>
			{(documents.length > 0 || uploading) && (
				<ul className="volt-files">
					{documents.map((doc) => (
						<li key={doc.name} className="volt-file">
							<FileText size={18} aria-hidden="true" />
							<span>{doc.name}</span>
							<button type="button" onClick={() => onRemoveDocument(doc.name)} aria-label={`Elimină ${doc.name}`}>
								<X size={12} weight="bold" aria-hidden="true" />
							</button>
						</li>
					))}
					{uploading && <li className="volt-file" role="status"><span>Se citește documentul…</span></li>}
				</ul>
			)}
			<textarea
				ref={textareaRef}
				className="volt-composer-text"
				rows={1}
				value={value}
				placeholder={placeholder}
				// fără o acțiune aleasă nu se poate scrie
				disabled={locked}
				aria-label="Mesaj pentru Volt"
				onChange={(event) => onChange(event.target.value)}
				onKeyDown={(event) => {
					if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
					event.preventDefault();
					event.currentTarget.form?.requestSubmit();
				}}
			/>
			<div className="volt-composer-tools">
				<button
					type="button"
					className="volt-icon-btn"
					aria-label="Atașează PDF, Word sau TXT"
					title="Atașează PDF, Word sau TXT"
					disabled={locked || !canAttach || uploading}
					onClick={() => fileRef.current?.click()}
				>
					<Paperclip size={20} aria-hidden="true" />
				</button>
				<input
					ref={fileRef}
					type="file"
					accept={ACCEPT}
					multiple
					hidden
					onChange={async (event) => {
						const files = Array.from(event.target.files || []);
						event.target.value = '';
						if (files.length) await onFiles(files);
						textareaRef.current?.focus();
					}}
				/>
				{showCourseSettings && (
					<>
						<select
							className="volt-setting"
							aria-label="Nivel"
							value={courseSettings.level}
							onChange={(event) => onCourseSettingChange('level', event.target.value)}
						>
							{LEVELS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
						</select>
						<select
							className="volt-setting"
							aria-label="Module"
							value={courseSettings.modules}
							onChange={(event) => onCourseSettingChange('modules', Number(event.target.value))}
						>
							{range(2, 12).map((count) => <option key={count} value={count}>{count} module</option>)}
						</select>
						<select
							className="volt-setting"
							aria-label="Lecții pe modul"
							value={courseSettings.lessons}
							onChange={(event) => onCourseSettingChange('lessons', Number(event.target.value))}
						>
							{range(2, 8).map((count) => <option key={count} value={count}>{count} lecții / modul</option>)}
						</select>
					</>
				)}
				<button
					type="submit"
					className="volt-send"
					disabled={!canSend}
					aria-label={busy ? 'Volt răspunde' : 'Trimite'}
				>
					<ArrowUp size={18} weight="bold" aria-hidden="true" />
				</button>
			</div>
		</form>
	);
};

export default VoltComposer;
