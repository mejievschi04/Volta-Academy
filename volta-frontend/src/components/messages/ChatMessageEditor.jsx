import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import { Extension } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import { TextB, TextItalic, TextUnderline } from '@phosphor-icons/react';
import { hasInlineFormatting } from '../../utils/messageFormatting';
import { useT } from '../../contexts/LanguageContextShared.js';
import './ChatMessageEditor.css';

const FORMAT_BUTTONS = [
	{ mark: 'bold', label: 'Bold', shortcut: 'Ctrl+B', Icon: TextB, toggle: (chain) => chain.toggleBold() },
	{ mark: 'italic', label: 'Cursiv', shortcut: 'Ctrl+I', Icon: TextItalic, toggle: (chain) => chain.toggleItalic() },
	{ mark: 'underline', label: 'Subliniat', shortcut: 'Ctrl+U', Icon: TextUnderline, toggle: (chain) => chain.toggleUnderline() },
];

/**
 * Câmp de scriere pentru chat: bold, cursiv, subliniat.
 * Enter trimite (onSubmit), Shift+Enter trece pe rând nou, Esc apelează onCancel.
 * Prin ref: getPayload() → { content, format, text }, clear(), setHtml(html), focus().
 */
const ChatMessageEditor = forwardRef(function ChatMessageEditor(
	{ initialHtml = '', placeholder = '', ariaLabel, disabled = false, autoFocus = false, onSubmit, onCancel, onEmptyChange, onHtmlChange, className = '' },
	ref,
) {
	const t = useT();
	// TipTap reține extensiile la creare; callback-urile actuale le citim dintr-un ref
	const callbacks = useRef({ onSubmit, onCancel, onEmptyChange, onHtmlChange });
	useEffect(() => {
		callbacks.current = { onSubmit, onCancel, onEmptyChange, onHtmlChange };
	});

	const editor = useEditor({
		extensions: [
			StarterKit.configure({
				heading: false,
				bulletList: false,
				orderedList: false,
				listItem: false,
				listKeymap: false,
				blockquote: false,
				code: false,
				codeBlock: false,
				horizontalRule: false,
				strike: false,
				link: false,
				dropcursor: false,
				gapcursor: false,
				trailingNode: false,
			}),
			Placeholder.configure({ placeholder }),
			Extension.create({
				name: 'chatKeys',
				priority: 1000,
				addKeyboardShortcuts() {
					return {
						Enter: ({ editor: ed }) => {
							if (ed.view.composing) return false;
							callbacks.current.onSubmit?.();
							return true;
						},
						Escape: () => {
							if (!callbacks.current.onCancel) return false;
							callbacks.current.onCancel();
							return true;
						},
					};
				},
			}),
		],
		content: initialHtml,
		editable: !disabled,
		autofocus: autoFocus ? 'end' : false,
		shouldRerenderOnTransaction: true,
		editorProps: {
			attributes: {
				class: 'chat-editor__content',
				role: 'textbox',
				'aria-multiline': 'true',
				...(ariaLabel ? { 'aria-label': ariaLabel } : {}),
			},
		},
		onUpdate: ({ editor: ed }) => {
			const empty = ed.getText().trim() === '';
			callbacks.current.onEmptyChange?.(empty);
			callbacks.current.onHtmlChange?.(empty ? '' : ed.getHTML());
		},
	});

	useEffect(() => {
		if (editor && editor.isEditable === disabled) editor.setEditable(!disabled);
	}, [editor, disabled]);

	useImperativeHandle(ref, () => ({
		getPayload() {
			if (!editor) return { content: '', format: 'text', text: '' };
			const html = editor.getHTML();
			const text = editor.getText({ blockSeparator: '\n' }).trim();
			return hasInlineFormatting(html) ? { content: html, format: 'html', text } : { content: text, format: 'text', text };
		},
		clear() {
			editor?.commands.clearContent(true);
		},
		setHtml(html) {
			editor?.commands.setContent(html || '', { emitUpdate: true });
			editor?.commands.focus('end');
		},
		focus() {
			editor?.commands.focus('end');
		},
	}), [editor]);

	return (
		<div className={`chat-editor${disabled ? ' is-disabled' : ''} ${className}`.trim()}>
			<EditorContent editor={editor} className="chat-editor__scroll" />
			<div className="chat-editor__toolbar" role="toolbar" aria-label={t('Formatare text')}>
				{FORMAT_BUTTONS.map(({ mark, label, shortcut, Icon, toggle }) => {
					const active = !!editor?.isActive(mark);
					const formatLabel = t(label);
					return (
						<button
							key={mark}
							type="button"
							className={`chat-editor__format-btn${active ? ' is-active' : ''}`}
							aria-label={formatLabel}
							aria-pressed={active}
							title={`${formatLabel} (${shortcut})`}
							disabled={disabled || !editor}
							onMouseDown={(e) => e.preventDefault()}
							onClick={() => editor && toggle(editor.chain().focus()).run()}
						>
							<Icon size={18} weight="bold" aria-hidden />
						</button>
					);
				})}
			</div>
		</div>
	);
});

export default ChatMessageEditor;
