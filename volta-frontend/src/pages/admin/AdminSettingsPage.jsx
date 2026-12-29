import React, { useState, useEffect } from 'react';
import { adminService } from '../../services/api';

import { useToast } from '../../contexts/ToastContextShared.js';

import { useAuth } from '../../contexts/AuthContextShared.js';
import ConfirmModal from '../../components/common/ConfirmModal';
import ThemePreferenceControl from '../../components/ThemePreferenceControl';
import AdminFeedbackPanel from '../../components/admin/AdminFeedbackPanel';
import { DownloadSimple, FloppyDisk, GearSix, Star, Trash, UploadSimple, Wrench } from '@phosphor-icons/react';

// Valoarea salvată câștigă mereu; cea implicită se folosește doar dacă setarea nu există încă.
const readToggle = (setting, fallback) => {
	const value = setting?.value;
	if (value === undefined || value === null) return fallback;
	return value === true || value === 1 || value === '1' || value === 'true';
};

const formatBackupDate = (value) => {
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? 'dată necunoscută' : date.toLocaleString('ro-RO', { dateStyle: 'medium', timeStyle: 'short' });
};

const AdminSettingsPage = () => {
	const { canMutateInAdminArea, user } = useAuth();
	const canViewFeedback = user?.actualRole === 'admin';
	const readOnly = !canMutateInAdminArea;
	const { success, error: showError, info: showInfo } = useToast();
	const [backupStatus, setBackupStatus] = useState({ lastAt: null, lastErrorAt: null });
	const [exporting, setExporting] = useState(false);
	const [settings, setSettings] = useState({
		maintenance_mode: false,
		email_notifications: true,
		backup_enabled: false, // ca pe server: fără setare salvată, backupul nu rulează
		backup_frequency: 'daily',
	});
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [activeTab, setActiveTab] = useState('general');
	const [confirmAction, setConfirmAction] = useState(null); // 'clearCache' | { type: 'importBackup', file }
	const [confirmLoading, setConfirmLoading] = useState(false);


	useEffect(() => {
		fetchSettings();
	}, []);

	const fetchSettings = async () => {
		try {
			setLoading(true);
			const data = await adminService.getSettings();
			setSettings(prev => ({
				...prev,
				maintenance_mode: readToggle(data.maintenance_mode, prev.maintenance_mode),
				email_notifications: readToggle(data.email_notifications, prev.email_notifications),
				backup_enabled: readToggle(data.backup_enabled, prev.backup_enabled),
				backup_frequency: data.backup_frequency?.value || prev.backup_frequency,
			}));
			setBackupStatus({ lastAt: data.backup_last_at?.value || null, lastErrorAt: data.backup_last_error_at?.value || null });
		} catch (err) {
			console.error('Error fetching settings:', err);
		} finally {
			setLoading(false);
		}
	};

	const handleSave = async () => {
		try {
			setSaving(true);
			await adminService.updateSettings(settings);
			success('Setările au fost salvate cu succes');
		} catch (err) {
			console.error('Error saving settings:', err);
			showError('Eroare la salvarea setărilor');
		} finally {
			setSaving(false);
		}
	};


	const handleInputChange = (key, value) => {
		if (readOnly) return;
		setSettings(prev => ({
			...prev,
			[key]: value,
		}));
	};

	const handleToggle = (key) => {
		if (readOnly) return;
		setSettings(prev => ({
			...prev,
			[key]: !prev[key],
		}));
	};

	const handleExportData = async () => {
		if (exporting) return;
		setExporting(true);
		try {
			showInfo('Exportul se pregătește pe server. Descărcarea pornește automat.');
			const blob = await adminService.exportData();
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = `volta-backup-${new Date().toISOString().split('T')[0]}.json`;
			document.body.appendChild(a);
			a.click();
			document.body.removeChild(a);
			URL.revokeObjectURL(url);
			success('Datele au fost exportate cu succes');
		} catch (err) {
			console.error('Error exporting data:', err);
			showError('Eroare la exportarea datelor');
		} finally {
			setExporting(false);
		}
	};

	const handleClearCacheClick = () => {
		setConfirmAction('clearCache');
	};

	const handleConfirmClearCache = async () => {
		setConfirmLoading(true);
		try {
			await adminService.clearCache();
			setConfirmAction(null);
			success('Cache-ul a fost șters cu succes');
		} catch (err) {
			console.error('Error clearing cache:', err);
			showError('Eroare la ștergerea cache-ului');
		} finally {
			setConfirmLoading(false);
		}
	};

	const handleImportBackupSelect = (event) => {
		const file = event.target.files[0];
		if (!file) return;
		if (!file.name.endsWith('.json')) {
			showError('Fișierul trebuie să fie de tip JSON');
			event.target.value = '';
			return;
		}
		setConfirmAction({ type: 'importBackup', file });
		event.target.value = '';
	};

	const handleConfirmImportBackup = async () => {
		if (!confirmAction?.file) return;
		const file = confirmAction.file;
		setConfirmLoading(true);
		try {
			const result = await adminService.importBackup(file);
			setConfirmAction(null);
			success(`${result.message} Fișierul e din ${formatBackupDate(result.imported_date)}.`, 9000);
			fetchSettings();
		} catch (err) {
			console.error('Error importing backup:', err);
			showError(err.response?.data?.message || 'Eroare la importarea backup-ului');
		} finally {
			setConfirmLoading(false);
		}
	};

	if (loading) {
		return (
			<div className="admin-container">
				<div className="lms-dashboard-loading">
					<div className="lms-spinner"></div>
					<p>Se încarcă setările...</p>
				</div>
			</div>
		);
	}

	return (
		<div className="admin-container">
			<div className="admin-page-header">
				<div>
					<h1 className="admin-page-title">Setări</h1>
					<p className="admin-page-subtitle">
						Gestionează configurațiile aplicației
					</p>
					{readOnly && (
						<p className="admin-page-subtitle" style={{ marginTop: 'var(--space-2)', color: 'var(--text-secondary)' }}>
							Vizualizare doar în citire (rol analist).
						</p>
					)}
				</div>
			</div>

			<div className="admin-settings-content">
				{/* Tabs */}
				<div className="admin-settings-tabs">
					<button
						className={`admin-settings-tab ${activeTab === 'general' ? 'active' : ''}`}
						onClick={() => setActiveTab('general')}
					>
						<GearSix size={17} aria-hidden /> General
					</button>
					<button
						className={`admin-settings-tab ${activeTab === 'system' ? 'active' : ''}`}
						onClick={() => setActiveTab('system')}
					>
						<Wrench size={17} aria-hidden /> Sistem
					</button>
					<button
						className={`admin-settings-tab ${activeTab === 'backup' ? 'active' : ''}`}
						onClick={() => setActiveTab('backup')}
					>
						<FloppyDisk size={17} aria-hidden /> Backup
					</button>
					{canViewFeedback && (
						<button
							type="button"
							className={`admin-settings-tab ${activeTab === 'feedback' ? 'active' : ''}`}
							onClick={() => setActiveTab('feedback')}
						>
							<Star size={17} aria-hidden /> Feedback
						</button>
					)}
				</div>

				{canViewFeedback && activeTab === 'feedback' && <AdminFeedbackPanel />}

				{/* General Settings */}
				{activeTab === 'general' && (
					<div className="admin-settings-section">
						<div className="admin-settings-section-header">
							<h2 className="admin-settings-section-title">
								<span className="admin-settings-section-icon"><GearSix size={22} weight="duotone" aria-hidden /></span>
								<span>Setări Generale</span>
							</h2>
							<p className="admin-settings-section-description">
								Configurează setările generale ale platformei
							</p>
						</div>

						<div className="admin-settings-form">
							<ThemePreferenceControl className="admin-settings-theme-preference" />

							<div className="admin-settings-toggle-group">
								<div className="admin-settings-toggle">
									<div className="admin-settings-toggle-info">
										<label className="admin-settings-toggle-label">
											Notificări Email
										</label>
										<p className="admin-settings-toggle-description">
											Trimite notificări email către utilizatori
										</p>
									</div>
									<button
										type="button"
										className={`admin-settings-toggle-switch ${settings.email_notifications ? 'active' : ''}`}
										onClick={() => handleToggle('email_notifications')}
										role="switch"
										aria-checked={Boolean(settings.email_notifications)}
										aria-label="Notificări email"
										disabled={readOnly}
										aria-disabled={readOnly}
									>
										<div className="admin-settings-toggle-slider" />
									</button>
								</div>
							</div>
						</div>
					</div>
				)}


				{/* System Settings */}
				{activeTab === 'system' && (
					<div className="admin-settings-section">
						<div className="admin-settings-section-header">
							<h2 className="admin-settings-section-title">
								<span className="admin-settings-section-icon"><Wrench size={22} weight="duotone" aria-hidden /></span>
								<span>Setări Sistem</span>
							</h2>
							<p className="admin-settings-section-description">
								Configurează setările de sistem și mentenanță
							</p>
						</div>

						<div className="admin-settings-form">
							<div className="admin-settings-toggle">
								<div className="admin-settings-toggle-info">
									<label className="admin-settings-toggle-label">
										Mod Mentenanță
									</label>
									<p className="admin-settings-toggle-description">
										Activează modul de mentenanță pentru a restricționa accesul utilizatorilor
									</p>
								</div>
								<button
									type="button"
									className={`admin-settings-toggle-switch ${settings.maintenance_mode ? 'active' : ''}`}
									onClick={() => handleToggle('maintenance_mode')}
										role="switch"
										aria-checked={Boolean(settings.maintenance_mode)}
										aria-label="Mod mentenanță"
									disabled={readOnly}
									aria-disabled={readOnly}
								>
									<div className="admin-settings-toggle-slider" />
								</button>
							</div>

							{!readOnly && (
							<div className="admin-settings-actions-grid">
								<button
									className="admin-settings-action-btn"
									onClick={handleClearCacheClick}
								>
									<span className="admin-settings-action-icon"><Trash size={24} weight="duotone" aria-hidden /></span>
									<div className="admin-settings-action-content">
										<div className="admin-settings-action-title">Șterge Cache</div>
										<div className="admin-settings-action-description">
											Elimină toate datele din cache
										</div>
									</div>
								</button>
							</div>
							)}
						</div>
					</div>
				)}

				{/* Backup Settings */}
				{activeTab === 'backup' && (
					<div className="admin-settings-section">
						<div className="admin-settings-section-header">
							<h2 className="admin-settings-section-title">
								<span className="admin-settings-section-icon"><FloppyDisk size={22} weight="duotone" aria-hidden /></span>
								<span>Backup și export</span>
							</h2>
							<p className="admin-settings-section-description">
								Gestionează backup-urile și exportă datele platformei
							</p>
						</div>

						<div className="admin-settings-form">
							<div className="admin-settings-toggle">
								<div className="admin-settings-toggle-info">
									<label className="admin-settings-toggle-label">
										Backup Automat
									</label>
									<p className="admin-settings-toggle-description">
										Activează backup-uri automate pentru datele platformei
									</p>
								</div>
								<button
									type="button"
									className={`admin-settings-toggle-switch ${settings.backup_enabled ? 'active' : ''}`}
									onClick={() => handleToggle('backup_enabled')}
										role="switch"
										aria-checked={Boolean(settings.backup_enabled)}
										aria-label="Backup automat"
									disabled={readOnly}
									aria-disabled={readOnly}
								>
									<div className="admin-settings-toggle-slider" />
								</button>
							</div>

							<p className="admin-settings-toggle-description" role="status">
								Ultimul backup automat: <strong>{backupStatus.lastAt ? formatBackupDate(backupStatus.lastAt) : 'niciunul încă'}</strong>.
								{backupStatus.lastErrorAt ? (
									<> <strong className="admin-settings-backup-error">Ultima încercare a eșuat ({formatBackupDate(backupStatus.lastErrorAt)}).</strong></>
								) : null}
							</p>

							{settings.backup_enabled && (
								<div className="admin-settings-form-group">
									<label className="admin-settings-label">Frecvență Backup</label>
									<select
										className="admin-settings-select"
										value={settings.backup_frequency}
										onChange={(e) => handleInputChange('backup_frequency', e.target.value)}
										disabled={readOnly}
									>
										<option value="daily">Zilnic</option>
										<option value="weekly">Săptămânal</option>
										<option value="monthly">Lunar</option>
									</select>
								</div>
							)}

							{!readOnly && (
							<div className="admin-settings-actions-grid">
								<button
									className="admin-settings-action-btn"
									onClick={handleExportData}
									disabled={exporting}
									aria-busy={exporting}
								>
									<span className="admin-settings-action-icon"><DownloadSimple size={24} weight="duotone" aria-hidden /></span>
									<div className="admin-settings-action-content">
										<div className="admin-settings-action-title">Exportă Date</div>
										<div className="admin-settings-action-description">
											Conturi, echipe, cursuri, teste, examene, evenimente și setări. Fără rezultate, mesaje și fișiere
										</div>
									</div>
								</button>
								
								<label className="admin-settings-action-btn" style={{ cursor: 'pointer' }}>
									<input
										type="file"
										accept=".json"
										onChange={handleImportBackupSelect}
										disabled={saving}
										style={{ display: 'none' }}
									/>
									<span className="admin-settings-action-icon"><UploadSimple size={24} weight="duotone" aria-hidden /></span>
									<div className="admin-settings-action-content">
										<div className="admin-settings-action-title">Importă Backup</div>
										<div className="admin-settings-action-description">
											Adaugă ce lipsește și suprascrie ce există, dintr-un fișier exportat aici
										</div>
									</div>
								</label>
							</div>
							)}
						</div>
					</div>
				)}

				{/* Save Button */}
				{!readOnly && activeTab !== 'feedback' && (
				<div className="admin-settings-actions">
					<button
						className="lms-btn-primary"
						onClick={handleSave}
						disabled={saving}
						style={{ 
							display: 'flex', 
							alignItems: 'center', 
							gap: 'var(--space-2)',
							opacity: saving ? 0.7 : 1,
							cursor: saving ? 'not-allowed' : 'pointer'
						}}
					>
						{saving ? (
							<>
								<div className="lms-spinner" style={{ width: '16px', height: '16px', borderWidth: '2px' }}></div>
								<span>Se salvează...</span>
							</>
						) : (
							<>
								<FloppyDisk size={18} weight="bold" aria-hidden />
								<span>Salvează Setările</span>
							</>
						)}
					</button>
				</div>
				)}
			</div>

			<ConfirmModal
				open={confirmAction === 'clearCache' || confirmAction?.type === 'importBackup'}
				onClose={() => setConfirmAction(null)}
				onConfirm={confirmAction === 'clearCache' ? handleConfirmClearCache : handleConfirmImportBackup}
				title={confirmAction === 'clearCache' ? 'Șterge cache' : 'Importare backup'}
				message={confirmAction === 'clearCache'
					? 'Sigur dorești să ștergi cache-ul? Această acțiune nu poate fi anulată.'
					: 'Conținutul din fișier suprascrie ce există acum cu același id. Conturile care lipsesc se recreează cu parola implicită volta2026. Continui?'}
				confirmLabel={confirmAction === 'clearCache' ? 'Șterge cache' : 'Importă'}
				cancelLabel="Anulare"
				variant="danger"
				loading={confirmLoading}
			/>
		</div>
	);
};

export default AdminSettingsPage;

