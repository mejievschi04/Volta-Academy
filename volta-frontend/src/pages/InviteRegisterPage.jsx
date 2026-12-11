import '../styles/auth-modern.css';
import React, { useEffect, useState } from 'react';
import { useNavigate, Link, useParams } from 'react-router-dom';
import {
	ArrowRight,
	CircleNotch,
	EnvelopeSimple,
	Eye,
	EyeSlash,
	Lock,
	User,
	WarningCircle,
} from '@phosphor-icons/react';
import { authService } from '../services/api';

import { useAuth } from '../contexts/AuthContextShared.js';
import { useT } from '../contexts/LanguageContextShared.js';
import logoShort from '../assets/Volta Logo 2@300x 1.png';

const InviteRegisterPage = () => {
	const { token } = useParams();
	const [invitation, setInvitation] = useState(null);
	const [invitationError, setInvitationError] = useState('');
	const [loadingInvitation, setLoadingInvitation] = useState(true);
	const [email, setEmail] = useState('');
	const [name, setName] = useState('');
	const [password, setPassword] = useState('');
	const [passwordConfirmation, setPasswordConfirmation] = useState('');
	const [showPassword, setShowPassword] = useState(false);
	const [error, setError] = useState('');
	const [loading, setLoading] = useState(false);
	const { checkAuth } = useAuth();
	const t = useT();
	const navigate = useNavigate();

	useEffect(() => {
		const loadInvitation = async () => {
			try {
				setLoadingInvitation(true);
				const data = await authService.getInvitation(token);
				setInvitation(data);
				if (data?.name) {
					setName(data.name);
				}
			} catch (err) {
				setInvitationError(
					err.response?.data?.message || 'Linkul de invitație este invalid sau a expirat.'
				);
			} finally {
				setLoadingInvitation(false);
			}
		};

		if (token) {
			loadInvitation();
		} else {
			setInvitationError('Link de invitație invalid.');
			setLoadingInvitation(false);
		}
	}, [token]);

	const handleSubmit = async (e) => {
		e.preventDefault();
		setError('');

		if (password !== passwordConfirmation) {
			setError('Parolele nu coincid.');
			return;
		}

		setLoading(true);
		try {
			await authService.acceptInvitation(token, {
				name,
				email: invitation?.universal ? email : undefined,
				password,
				password_confirmation: passwordConfirmation,
			});
			await checkAuth();
			navigate('/courses');
		} catch (err) {
			setError(
				err.response?.data?.message
				|| err.response?.data?.errors?.password?.[0]
				|| err.response?.data?.errors?.name?.[0]
				|| 'Eroare la activarea contului'
			);
		} finally {
			setLoading(false);
		}
	};

	if (loadingInvitation) {
		return (
			<div className="modern-auth-container">
				<div className="modern-auth-content">
					<div className="lms-dashboard-loading">
						<div className="lms-spinner" />
					</div>
				</div>
			</div>
		);
	}

	if (invitationError || !invitation?.valid) {
		return (
			<div className="modern-auth-container">
				<div className="modern-auth-background">
					<div className="modern-auth-gradient" />
					<div className="modern-auth-pattern" />
				</div>
				<div className="modern-auth-content">
					<div className="modern-auth-card">
						<div className="modern-auth-header">
							<div className="modern-auth-logo">
								<img src={logoShort} alt="Volta Academy" className="modern-auth-logo-img" />
							</div>
							<h1 className="modern-auth-title">{t('Invitație invalidă')}</h1>
							<p className="modern-auth-subtitle">{t(invitationError)}</p>
						</div>
						<div className="modern-auth-footer">
							<Link to="/login" className="modern-auth-link">{t('Mergi la autentificare')}</Link>
						</div>
					</div>
				</div>
			</div>
		);
	}

	return (
		<div className="modern-auth-container">
			<div className="modern-auth-background">
				<div className="modern-auth-gradient" />
				<div className="modern-auth-pattern" />
			</div>

			<div className="modern-auth-content">
				<div className="modern-auth-card">
					<div className="modern-auth-header">
						<div className="modern-auth-logo">
							<img src={logoShort} alt="Volta Academy" className="modern-auth-logo-img" />
						</div>
						<h1 className="modern-auth-title">{invitation.universal ? t('Creează cont') : t('Activează-ți contul')}</h1>
						<p className="modern-auth-subtitle">
							{invitation.universal
								? t('Completează datele ca să intri pe Volta Academy.')
								: t('Ai fost invitat(ă) pe Volta Academy. Completează datele pentru a continua.')}
						</p>
					</div>

					<form onSubmit={handleSubmit} className="modern-auth-form">
						{error && (
							<div className="modern-auth-error">
								<WarningCircle size={20} weight="duotone" aria-hidden />
								<span>{t(error)}</span>
							</div>
						)}

						<div className="modern-form-group">
							<label htmlFor="email" className="modern-form-label">Email</label>
							<div className="modern-form-input-wrapper">
								<EnvelopeSimple className="modern-form-icon" size={20} weight="duotone" aria-hidden />
								<input
									type="email"
									id="email"
									className="modern-form-input"
									value={invitation.universal ? email : (invitation.email || '')}
									onChange={invitation.universal ? (event) => setEmail(event.target.value) : undefined}
									readOnly={!invitation.universal}
									disabled={!invitation.universal}
									required
									autoComplete="email"
									placeholder="exemplu@firma.ro"
								/>
							</div>
						</div>

						<div className="modern-form-group">
							<label htmlFor="name" className="modern-form-label">{t('Nume complet')}</label>
							<div className="modern-form-input-wrapper">
								<User className="modern-form-icon" size={20} weight="duotone" aria-hidden />
								<input
									type="text"
									id="name"
									className="modern-form-input"
									value={name}
									onChange={(e) => setName(e.target.value)}
									required
									placeholder="Ion Mejievski"
									autoComplete="name"
								/>
							</div>
						</div>

						<div className="modern-form-group">
							<label htmlFor="password" className="modern-form-label">{t('Parolă')}</label>
							<div className="modern-form-input-wrapper">
								<Lock className="modern-form-icon" size={20} weight="duotone" aria-hidden />
								<input
									type={showPassword ? 'text' : 'password'}
									id="password"
									className="modern-form-input"
									value={password}
									onChange={(e) => setPassword(e.target.value)}
									required
									minLength={8}
									placeholder="••••••••"
									autoComplete="new-password"
									style={{ paddingRight: '48px' }}
								/>
								<button
									type="button"
									onClick={() => setShowPassword(!showPassword)}
									className="modern-password-toggle"
									aria-label={showPassword ? t('Ascunde parola') : t('Arată parola')}
								>
									{showPassword ? (
										<EyeSlash size={20} weight="duotone" aria-hidden />
									) : (
										<Eye size={20} weight="duotone" aria-hidden />
									)}
								</button>
							</div>
							<small className="modern-form-hint">
								{t('Minim 8 caractere, o literă mare, o literă mică și o cifră')}
							</small>
						</div>

						<div className="modern-form-group">
							<label htmlFor="password_confirmation" className="modern-form-label">{t('Confirmă parola')}</label>
							<div className="modern-form-input-wrapper">
								<Lock className="modern-form-icon" size={20} weight="duotone" aria-hidden />
								<input
									type={showPassword ? 'text' : 'password'}
									id="password_confirmation"
									className="modern-form-input"
									value={passwordConfirmation}
									onChange={(e) => setPasswordConfirmation(e.target.value)}
									required
									minLength={8}
									placeholder="••••••••"
									autoComplete="new-password"
								/>
							</div>
						</div>

						<button type="submit" className="modern-auth-submit" disabled={loading}>
							{loading ? (
								<>
									<CircleNotch className="modern-auth-spinner" size={20} weight="bold" aria-hidden />
									<span>{t('Se activează contul...')}</span>
								</>
							) : (
								<>
									<span>{t('Activează contul')}</span>
									<ArrowRight size={20} weight="bold" aria-hidden />
								</>
							)}
						</button>
					</form>

					<div className="modern-auth-footer">
						<p className="modern-auth-footer-text">
							{t('Ai deja cont activ?')}{' '}
							<Link to="/login" className="modern-auth-link">{t('Autentifică-te')}</Link>
						</p>
					</div>
				</div>
			</div>
		</div>
	);
};

export default InviteRegisterPage;
