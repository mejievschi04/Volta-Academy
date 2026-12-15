import { useEffect, useRef } from 'react';

const VOLT_CONTENT_EVENT = 'volta:content-changed';

/** Volt a salvat ceva din chat: paginile deschise în spate își reîncarcă lista. */
export function notifyVoltContentChanged() {
	window.dispatchEvent(new CustomEvent(VOLT_CONTENT_EVENT));
}

export function useVoltContentRefresh(handler) {
	const handlerRef = useRef(handler);
	useEffect(() => {
		handlerRef.current = handler;
	});
	useEffect(() => {
		const onChange = () => handlerRef.current?.();
		window.addEventListener(VOLT_CONTENT_EVENT, onChange);
		return () => window.removeEventListener(VOLT_CONTENT_EVENT, onChange);
	}, []);
}
