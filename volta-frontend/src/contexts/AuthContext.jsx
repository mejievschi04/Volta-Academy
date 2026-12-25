import { setVoltCapabilities } from '../utils/voltAvailability';
import { AuthContext } from './AuthContextShared.js';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { clearApiCache, ensureApiCsrfCookie, resetSessionExpiredNotice } from '../api';
import { authService } from '../services/api';



const STORAGE_VIEW_KEY = 'voltaAdminViewMode';

function readStoredAdminView() {
	try {
		return sessionStorage.getItem(STORAGE_VIEW_KEY) === 'student' ? 'student' : 'admin';
	} catch {
		return 'admin';
	}
}

function writeStoredAdminView(mode) {
	try {
		sessionStorage.setItem(STORAGE_VIEW_KEY, mode);
	} catch {
		/* ignore */
	}
}

/** Contul real rămâne admin; `role` devine efectiv (admin | student) când comuți vizualizarea. */
function buildContextUser(rawUser, adminViewMode) {
	if (!rawUser) return null;
	const actualRole = rawUser.role ?? 'student';
	if (actualRole !== 'admin') {
		return { ...rawUser, actualRole };
	}
	const effectiveRole = adminViewMode === 'student' ? 'student' : 'admin';
	return { ...rawUser, role: effectiveRole, actualRole: 'admin' };
}



export const AuthProvider = ({ children }) => {
	const [rawUser, setRawUser] = useState(null);
	const [loading, setLoading] = useState(true);
	const [adminViewMode, setAdminViewModeState] = useState(readStoredAdminView);
	const authCheckId = useRef(0);

	const setAdminViewMode = useCallback((mode) => {
		if (mode !== 'admin' && mode !== 'student') return;
		setAdminViewModeState(mode);
		writeStoredAdminView(mode);
	}, []);

	const user = useMemo(
		() => buildContextUser(rawUser, adminViewMode),
		[rawUser, adminViewMode]
	);

	const canMutateInAdminArea = useMemo(() => {
		if (!user) return false;
		const ar = user.actualRole ?? 'student';
		if (ar === 'analyst') return false;
		if (ar === 'admin') return user.role === 'admin';
		if (ar === 'instructor') return true;
		return false;
	}, [user]);

	/** Admin în preview „student” sau instructor: poate deschide builder / editează curs, fără a depinde de canMutateInAdminArea. */
	const canEditCoursesAsStaff = useMemo(() => {
		if (!user) return false;
		const ar = user.actualRole ?? user.role ?? 'student';
		if (ar === 'analyst') return false;
		return ar === 'admin' || ar === 'instructor';
	}, [user]);

	const checkAuth = useCallback(async () => {
		const id = ++authCheckId.current;
		try {
			const data = await authService.me();
			if (id !== authCheckId.current) return;
			setVoltCapabilities(data?.user?.capabilities);
			setRawUser(data?.user ?? null);
		} catch {
			// Rețea / 5xx pe /auth/me: nu ștergem sesiunea din UI (evită logout fals).
			// 401 e tratat în authService.me() → { user: null }, fără throw.
		} finally {
			if (id === authCheckId.current) {
				setLoading(false);
			}
		}
	}, []);

	useEffect(() => {
		let cancelled = false;
		(async () => {
			try {
				await ensureApiCsrfCookie();
			} catch {
				/* rețea / backend indisponibil */
			}
			// Rulare anulată (demontare / dublul efect din StrictMode): nu marcăm încărcarea ca terminată
			// fără utilizator, altfel rutele protejate redirecționează la /login deși sesiunea e validă.
			if (cancelled) {
				return;
			}
			await checkAuth();
		})();
		return () => {
			cancelled = true;
			authCheckId.current += 1;
		};
	}, [checkAuth]);

	// Feedbackul obligatoriu: dacă studentul a răspuns din alt tab sau de pe alt dispozitiv,
	// tabul acesta ar ține fereastra deschisă cu starea veche. Reverificăm când revine în prim-plan.
	const feedbackPending = (rawUser?.role ?? 'student') === 'student' && rawUser?.feedback_prompt_completed === false;
	useEffect(() => {
		if (!feedbackPending) return undefined;
		const recheck = () => {
			if (document.visibilityState === 'visible') checkAuth();
		};
		document.addEventListener('visibilitychange', recheck);
		window.addEventListener('pageshow', recheck);
		return () => {
			document.removeEventListener('visibilitychange', recheck);
			window.removeEventListener('pageshow', recheck);
		};
	}, [feedbackPending, checkAuth]);

	// sesiune expirată (401 pe orice cerere): golim utilizatorul, iar rutele protejate duc la /login
	useEffect(() => {
		const onExpired = () => {
			authCheckId.current += 1;
			clearApiCache();
			setVoltCapabilities(null);
			setRawUser(null);
			setLoading(false);
		};
		window.addEventListener('volta:session-expired', onExpired);
		return () => window.removeEventListener('volta:session-expired', onExpired);
	}, []);

	// Serverul cere schimbarea parolei: marcăm utilizatorul, ca să apară fereastra
	useEffect(() => {
		const onRequired = () => {
			setRawUser((current) => (current && !current.must_change_password
				? { ...current, must_change_password: true }
				: current));
		};
		window.addEventListener('volta:password-change-required', onRequired);
		return () => window.removeEventListener('volta:password-change-required', onRequired);
	}, []);

	const login = async (email, password) => {
		authCheckId.current += 1;
		const data = await authService.login(email, password);
		resetSessionExpiredNotice();
		setVoltCapabilities(data.user?.capabilities);
		setRawUser(data.user);
		setLoading(false);
		return data;
	};

	const changePassword = async (currentPassword, newPassword, newPasswordConfirmation) => {
		const data = await authService.changePassword(currentPassword, newPassword, newPasswordConfirmation);
		setVoltCapabilities(data.user?.capabilities);
		setRawUser(data.user);
		return data;
	};

	const logout = async () => {
		await authService.logout();
		setVoltCapabilities(null);
		setRawUser(null);
	};

	const submitFeedback = async (rating, message) => {
		await authService.submitFeedback(rating, message);
		setRawUser(current => current?.id === rawUser.id
			? { ...current, feedback_prompt_completed: true }
			: current);
	};

	return (
		<AuthContext.Provider
			value={{
				user,
				rawUser,
				loading,
				login,
				logout,
				checkAuth,
				changePassword,
				submitFeedback,
				adminViewMode,
				setAdminViewMode,
				canMutateInAdminArea,
				canEditCoursesAsStaff,
			}}
		>
			{children}
		</AuthContext.Provider>
	);
};
