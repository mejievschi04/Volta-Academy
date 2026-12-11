import React from 'react';
import { useT } from '../../contexts/LanguageContextShared.js';
import {
	getChoiceTypeLabel,
	isMultiSelectChoiceQuestion,
	isChoiceOptionSelected,
	toggleMultiChoiceIndex,
} from '../../utils/examChoiceQuestions';
import { stripRichTextToPlain } from '../../utils/richTextContent';

export default function ChoiceQuestionOptions({
	question,
	value,
	onChange,
	disabled = false,
}) {
	const t = useT();
	const multi = isMultiSelectChoiceQuestion(question);
	const inputType = multi ? 'checkbox' : 'radio';

	return (
		<div className="student-exam-choice-block">
			<p className="student-exam-choice-hint">
				<span className="student-exam-choice-type">{t(getChoiceTypeLabel(question))}</span>
				{multi ? t(' — poți selecta mai multe variante') : t(' — selectează o singură variantă')}
			</p>
			<div className="student-exam-answer-options" role={multi ? 'group' : 'radiogroup'} aria-label={t('Variante de răspuns')}>
				{question.options.map((opt, i) => {
					const isSelected = isChoiceOptionSelected(question, value, i);

					return (
						<label
							key={i}
							className={`student-exam-answer-option ${isSelected ? 'selected' : 'default'}`}
						>
							<input
								type={inputType}
								name={multi ? undefined : String(question.id)}
								checked={isSelected}
								disabled={disabled}
								onChange={() => {
									if (disabled) return;
									if (multi) {
										onChange(toggleMultiChoiceIndex(value, i));
									} else {
										onChange(i);
									}
								}}
							/>
							{multi ? <span className="student-exam-answer-option-mark" aria-hidden="true" /> : null}
							<span className="student-exam-answer-option-text">{stripRichTextToPlain(String(opt ?? '')) || opt}</span>
						</label>
					);
				})}
			</div>
		</div>
	);
}
