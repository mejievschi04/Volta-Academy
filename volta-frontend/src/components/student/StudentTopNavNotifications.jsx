import React from 'react';
import { useNotificationInbox } from '../../hooks/useNotificationInbox';
import NotificationsDrawer from '../common/NotificationsDrawer';
import { Bell } from '@phosphor-icons/react';
import { useT } from '../../contexts/LanguageContextShared.js';

const StudentTopNavNotifications = () => {
	const t = useT();
	const { items, loading, open, setOpen, unread, load } = useNotificationInbox();

	return (
		<div className="va-topnav-notifications admin-topnav-notifications">
			<button
				type="button"
				className="admin-topnav-notification-btn"
				onClick={() => setOpen(true)}
				aria-label={t('Deschide notificările')}
				aria-expanded={open}
			>
				<Bell size={20} weight="duotone" aria-hidden />
				{unread > 0 && <span className="admin-topnav-notification-badge">{unread}</span>}
			</button>
			<NotificationsDrawer
				open={open}
				onClose={() => setOpen(false)}
				variant="student"
				apiItems={items}
				loading={loading}
				onRefresh={load}
			/>
		</div>
	);
};

export default StudentTopNavNotifications;
