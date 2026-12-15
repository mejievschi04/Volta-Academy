import React, { memo, useEffect, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy, FileText } from '@phosphor-icons/react';

const PLUGINS = [remarkGfm];
const COMPONENTS = {
	a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer" />,
	table: ({ node: _node, ...props }) => <div className="volt-table"><table {...props} /></div>,
};

const CopyButton = ({ text }) => {
	const [copied, setCopied] = useState(false);

	useEffect(() => {
		if (!copied) return undefined;
		const timer = window.setTimeout(() => setCopied(false), 1600);
		return () => window.clearTimeout(timer);
	}, [copied]);

	return (
		<button
			type="button"
			className="volt-copy"
			aria-label={copied ? 'Copiat' : 'Copiază răspunsul'}
			title={copied ? 'Copiat' : 'Copiază'}
			onClick={async () => {
				try {
					await navigator.clipboard.writeText(text);
					setCopied(true);
				} catch {
					setCopied(false);
				}
			}}
		>
			{copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
		</button>
	);
};

/** Un mesaj din conversație: cererea ta într-o bulă, răspunsul lui Volt ca text simplu pe pagină. */
const VoltMessage = ({ message, streaming }) => {
	if (message.role === 'user') {
		return (
			<div className="volt-msg is-user">
				{message.files?.length > 0 && (
					<ul className="volt-files">
						{message.files.map((file) => (
							<li key={file.name} className="volt-file">
								<FileText size={18} aria-hidden="true" />
								<span>{file.name}</span>
							</li>
						))}
					</ul>
				)}
				<div className="volt-bubble">{message.display || message.content}</div>
			</div>
		);
	}

	if (message.status) {
		return <output className="volt-status">{message.content}</output>;
	}

	return (
		<div className="volt-msg is-volt">
			<div className="volt-prose">
				<Markdown remarkPlugins={PLUGINS} components={COMPONENTS}>{message.content}</Markdown>
			</div>
			{message.sources?.length > 0 && <footer className="volt-sources">Surse: {message.sources.join(', ')}</footer>}
			{!streaming && <CopyButton text={message.content} />}
		</div>
	);
};

export default memo(VoltMessage);
