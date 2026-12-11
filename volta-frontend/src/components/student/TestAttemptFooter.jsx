import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useT } from '../../contexts/LanguageContextShared.js';
import { CaretLeft, CaretRight } from '@phosphor-icons/react';
import './TestAttemptFooter.css';

export default function TestAttemptFooter({
    currentIndex,
    total,
    onNavigate,
    onSubmit,
    submitting = false,
    canSubmit = true,
    submitHint = '',
    canGoBack = true,
    canGoNext = true,
    submitted = false,
    homeTo = null,
    homeLabel = 'Pagina principală',
    children,
}) {
    const t = useT();
    const footerRef = useRef(null);

    useEffect(() => {
        const viewport = window.visualViewport;
        if (!viewport) return undefined;
        const update = () => {
            const inset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
            footerRef.current?.style.setProperty('--keyboard-inset', `${Math.round(inset)}px`);
        };
        viewport.addEventListener('resize', update);
        viewport.addEventListener('scroll', update);
        update();
        return () => {
            viewport.removeEventListener('resize', update);
            viewport.removeEventListener('scroll', update);
        };
    }, []);

    const showSubmit = !submitted && total > 0 && currentIndex === total - 1;
    const nextBlocked = !submitted && !submitting && total > 0 && currentIndex < total - 1 && !canGoNext;

    return (
        <footer ref={footerRef} className={`test-attempt-footer${showSubmit ? ' test-attempt-footer--submit' : ''}`}>
            {nextBlocked && (
                <p className="test-attempt-footer-hint" role="status">{t('Alege un răspuns ca să continui.')}</p>
            )}
            {showSubmit && !submitting && submitHint && (
                <p className="test-attempt-footer-hint" role="status">{submitHint}</p>
            )}
            {!submitted && total > 0 && <nav className="test-attempt-footer-navigation" aria-label={t('Navigare întrebări')}>
				<button type="button" className="test-attempt-nav-btn test-attempt-nav-btn--prev" aria-label={t('Întrebarea anterioară')}
                    title={!submitted && currentIndex > 0 && !canGoBack ? t('Nu poți reveni la o întrebare deja răspunsă.') : undefined}
                    disabled={submitting || currentIndex === 0 || !canGoBack} onClick={() => onNavigate(currentIndex - 1)}>
                    <CaretLeft size={28} weight="bold" aria-hidden />
                </button>
                <span className="test-attempt-footer-q-count" aria-live="polite">{currentIndex + 1} / {total}</span>
                <button type="button" className="test-attempt-nav-btn" aria-label={t('Întrebarea următoare')}
                    disabled={submitting || currentIndex >= total - 1 || !canGoNext} onClick={() => onNavigate(currentIndex + 1)}>
                    <CaretRight size={28} weight="bold" aria-hidden />
                </button>
            </nav>}
            <div className="test-attempt-footer-submit">
                {showSubmit && <button type="button"
                    className="lms-btn-primary" disabled={submitting || !canSubmit} onClick={onSubmit}>
                    {submitting ? t('Se trimite…') : t('Trimite testul')}
                </button>}
                {children}
                {submitted && (
                    <Link to={homeTo || '/courses'} className={homeTo ? 'lms-btn-primary' : 'test-attempt-home-btn'}>{t(homeLabel)}</Link>
                )}
            </div>
        </footer>
    );
}
