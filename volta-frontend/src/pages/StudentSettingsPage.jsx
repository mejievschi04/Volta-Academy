import React, { useState, useEffect } from 'react';
import {
	EnvelopeSimple,
	FloppyDisk,
	IdentificationBadge,
	PaintBrush,
	ShieldCheck,
	Translate,
} from '@phosphor-icons/react';
import StudentFeedback from '../components/student/StudentFeedback';
import ThemePreferenceControl from '../components/ThemePreferenceControl';
import { profileService } from '../services/api';
import { useAuth } from '../contexts/AuthContextShared.js';
import { useT } from '../contexts/LanguageContextShared.js';
import LanguagePreferenceControl from '../components/LanguagePreferenceControl';
import { useToast } from '../contexts/ToastContextShared.js';
import { toImageUrl } from '../utils/imageUrl';
import '../styles/student-settings.css';
import { nameInitials } from '../utils/initials';

const emptyFieldErrors = { name: '', email: '', bio: '' };

const StudentSettingsPage = () => {
	const { user, loading: authLoading, checkAuth } = useAuth();
	const { showToast } = useToast();
	const t = useT();
	const [name, setName] = useState('');
	const [email, setEmail] = useState('');
	const [bio, setBio] = useState('');
	const [saving, setSaving] = useState(false);
	const [fieldErrors, setFieldErrors] = useState(emptyFieldErrors);

	useEffect(() => {
		if (!user) return;
		setName(user.name ?? '');
		setEmail(user.email ?? '');
		setBio(user.bio ?? '');
		setFieldErrors(emptyFieldErrors);
	}, [user]);

	const isStudent = user?.role === 'student';
	const initials = nameInitials(user?.name || user?.email);

	const handleSubmit = async (e) => {
		e.preventDefault();
		setFieldErrors(emptyFieldErrors);
		setSaving(true);
		try {
			const payload = isStudent
				? { email: email.trim(), bio: bio.trim() || '' }
				: { name: name.trim(), email: email.trim(), bio: bio.trim() || '' };
			await profileService.updateProfile(payload);
			await checkAuth();
			showToast(t('Datele au fost salvate'), 'success');
		} catch (err) {
			const res = err?.response;
			if (res?.status === 422 && res.data?.errors) {
				const next = { ...emptyFieldErrors };
				for (const key of Object.keys(next)) {
					if (res.data.errors[key]?.[0]) next[key] = res.data.errors[key][0];
				}
				setFieldErrors(next);
				showToast(t(res.data.message || 'Verifică câmpurile marcate'), 'error');
			} else {
				showToast(t(res?.data?.message || 'Nu s-au putut salva datele'), 'error');
			}
		} finally {
			setSaving(false);
		}
	};

	if (authLoading || !user) {
		return (
			<div className="student-settings-page">
				<p className="va-muted">{t('Se încarcă...')}</p>
			</div>
		);
	}

	return (
		<div className="student-settings-page">
			<header className="student-settings-header">
				<h1 className="va-page-title student-settings-title">{t('Setări')}</h1>
			</header>

			<div className="student-settings-grid">
				<div className="student-settings-rail">
					<aside className="student-settings-account-card" aria-label={t('Rezumat cont')}>
						<div className="student-settings-account-top">
							<div className="student-settings-avatar" aria-hidden>
								{user.avatar ? (
									<img src={toImageUrl(user.avatar) || user.avatar} alt="" />
								) : (
									initials
								)}
							</div>
							<div className="student-settings-account-copy">
								<h2>{user.name || t('Utilizator')}</h2>
								<p>{user.email}</p>
							</div>
						</div>
						<div className="student-settings-account-meta">
							<span className="student-settings-chip">
								<ShieldCheck size={16} weight="duotone" aria-hidden />
								{isStudent ? t('Utilizator') : (user?.role === 'admin' ? t('Administrator') : user?.role === 'instructor' ? t('Instructor') : t('Utilizator'))}
							</span>
							<span className="student-settings-chip">
								<EnvelopeSimple size={16} weight="duotone" aria-hidden />
								{t('Email activ')}
							</span>
						</div>
					</aside>

					<section
						className="student-settings-section student-settings-appearance-card"
						aria-labelledby="student-settings-language"
					>
						<div className="student-settings-section-header">
							<span className="student-settings-section-icon">
								<Translate size={18} weight="duotone" aria-hidden />
							</span>
							<div>
								<h2 id="student-settings-language" className="student-settings-section-title">
									{t('Limbă')}
								</h2>
								<p className="student-settings-section-hint">{t('Alege limba interfeței.')}</p>
							</div>
						</div>
						<div className="student-settings-theme">
							<LanguagePreferenceControl className="student-settings-theme-control" />
						</div>
					</section>

					<section
						className="student-settings-section"
						aria-labelledby="student-settings-appearance"
					>
						<div className="student-settings-section-header">
							<span className="student-settings-section-icon">
								<PaintBrush size={18} weight="duotone" aria-hidden />
							</span>
							<div>
								<h2 id="student-settings-appearance" className="student-settings-section-title">
									{t('Aspect')}
								</h2>
								<p className="student-settings-section-hint">{t('Alege modul luminos sau întunecat.')}</p>
							</div>
						</div>
						<div className="student-settings-theme">
							<ThemePreferenceControl className="student-settings-theme-control" />
						</div>
					</section>
					{user.actualRole === 'student' && <StudentFeedback />}
				</div>

				<section
					className="student-settings-section student-settings-section-main"
					aria-labelledby="student-settings-personal"
				>
				<div className="student-settings-section-header">
					<span className="student-settings-section-icon">
						<IdentificationBadge size={18} weight="duotone" aria-hidden />
					</span>
					<div>
						<h2 id="student-settings-personal" className="student-settings-section-title">
							{t('Date personale')}
						</h2>
					</div>
				</div>
				<form className="student-settings-form" onSubmit={handleSubmit} noValidate>
					<div className="student-settings-form-grid">
						<div className="student-settings-field">
							<label className="va-input-label" htmlFor="settings-name">
								{t('Nume')}
							</label>
							<input
								id="settings-name"
								className={`va-input${fieldErrors.name ? ' error' : ''}`}
								type="text"
								autoComplete="name"
								value={name}
								onChange={(ev) => setName(ev.target.value)}
								disabled={saving || isStudent}
								readOnly={isStudent}
								maxLength={255}
								aria-readonly={isStudent || undefined}
							/>
							{fieldErrors.name ? <p className="va-input-error">{fieldErrors.name}</p> : null}
						</div>
						<div className="student-settings-field">
							<label className="va-input-label" htmlFor="settings-email">
								Email
							</label>
							<input
								id="settings-email"
								className={`va-input${fieldErrors.email ? ' error' : ''}`}
								type="email"
								autoComplete="email"
								value={email}
								onChange={(ev) => setEmail(ev.target.value)}
								disabled={saving}
								maxLength={255}
							/>
							{fieldErrors.email ? <p className="va-input-error">{fieldErrors.email}</p> : null}
						</div>
					</div>
					<div className="student-settings-field">
						<label className="va-input-label" htmlFor="settings-bio">
							{t('Despre mine')} <span className="student-settings-label-note">{t('(opțional)')}</span>
						</label>
						<textarea
							id="settings-bio"
							className={`va-input student-settings-textarea${fieldErrors.bio ? ' error' : ''}`}
							rows={4}
							value={bio}
							onChange={(ev) => setBio(ev.target.value)}
							disabled={saving}
							maxLength={2000}
						/>
						{fieldErrors.bio ? <p className="va-input-error">{fieldErrors.bio}</p> : null}
					</div>
					<div className="student-settings-actions">
						<button type="submit" className="lms-btn-primary va-btn-save student-settings-save-btn" disabled={saving}>
							<FloppyDisk size={17} weight="duotone" aria-hidden />
							{saving ? t('Se salvează...') : t('Salvează')}
						</button>
					</div>
				</form>
				</section>
			</div>
		</div>
	);
};

export default StudentSettingsPage;
