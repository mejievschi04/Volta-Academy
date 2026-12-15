import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from '@phosphor-icons/react';
import voltaLogo from '../../assets/Volta Logo 2@300x 1.png';
import ErrorBoundary from '../common/ErrorBoundary';
import './VoltAssistantWidget.css';

const AICourseChat = lazy(() => import('../admin/ai/AICourseChat'));

const VoltAssistantWidget = () => {
	const [open, setOpen] = useState(false);
	// conversația rămâne montată după prima deschidere, ca să o regăsești când revii
	const [chatAlive, setChatAlive] = useState(false);
	const [focusSignal, setFocusSignal] = useState(0);
	const launcherRef = useRef(null);

	useEffect(() => {
		if (!open) return undefined;
		const dismiss = (event) => {
			if (event.key !== 'Escape') return;
			setOpen(false);
			launcherRef.current?.focus();
		};
		const previousOverflow = document.body.style.overflow;
		document.body.style.overflow = 'hidden';
		document.addEventListener('keydown', dismiss);
		return () => {
			document.body.style.overflow = previousOverflow;
			document.removeEventListener('keydown', dismiss);
		};
	}, [open]);

	return createPortal(
		<>
			<div className={`volt-shell${open ? '' : ' is-hidden'}`} role="region" aria-label="Volt" aria-hidden={open ? undefined : true}>
				{chatAlive && (
					<ErrorBoundary fallback={() => (
						<p className="volt-shell-note">Volt nu a putut porni. Închide și deschide din nou.</p>
					)}>
						<Suspense fallback={<p className="volt-shell-note">Se încarcă Volt…</p>}>
							<AICourseChat focusSignal={focusSignal} />
						</Suspense>
					</ErrorBoundary>
				)}
				<button type="button" className="volt-shell-close" onClick={() => setOpen(false)} aria-label="Închide Volt" title="Închide">
					<X size={20} aria-hidden="true" />
				</button>
			</div>
			<button
				type="button"
				ref={launcherRef}
				className={`volt-widget-launcher${open ? ' is-hidden' : ''}`}
				aria-expanded={open}
				aria-label="Deschide Volt"
				title="Volt"
				onClick={() => {
					setChatAlive(true);
					setFocusSignal((value) => value + 1);
					setOpen(true);
				}}
			>
				<img src={voltaLogo} alt="" />
			</button>
		</>,
		document.body
	);
};

export default VoltAssistantWidget;
