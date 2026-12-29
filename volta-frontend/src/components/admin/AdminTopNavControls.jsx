import React, { useState } from 'react';
import { useNotificationInbox } from '../../hooks/useNotificationInbox';
import { useAuth } from '../../contexts/AuthContextShared.js';
import AdminCalendarDrawer from './AdminCalendarDrawer';
import AdminGlobalSearch from './AdminGlobalSearch';
import NotificationsDrawer from '../common/NotificationsDrawer';
import { Bell, CalendarDots } from '@phosphor-icons/react';

const AdminTopNavControls = () => {
	const { user } = useAuth();
	const showEventsCalendar = user?.actualRole !== 'instructor';
	const [calendarOpen, setCalendarOpen] = useState(false);
	const { items, loading, open, setOpen, unread, load } = useNotificationInbox();

	return (
		<>
			<AdminGlobalSearch canSearchUsers={showEventsCalendar} canSearchEvents={showEventsCalendar} />

			<div className="admin-topnav-trailing-icons">
				{showEventsCalendar && (
					<>
						<button
							type="button"
							className="admin-topnav-calendar-btn"
							onClick={() => setCalendarOpen(true)}
							aria-label="Deschide calendarul de evenimente"
							title="Calendar evenimente"
						>
							<CalendarDots size={20} weight="duotone" aria-hidden />
						</button>
						<AdminCalendarDrawer open={calendarOpen} onClose={() => setCalendarOpen(false)} />
					</>
				)}
				<div className="admin-topnav-notifications">
					<button
						type="button"
						className="admin-topnav-notification-btn"
						onClick={() => setOpen(true)}
						aria-label="Deschide notificările"
						aria-expanded={open}
					>
						<Bell size={20} weight="duotone" aria-hidden />
						{unread > 0 && <span className="admin-topnav-notification-badge">{unread}</span>}
					</button>
					<NotificationsDrawer
						open={open}
						onClose={() => setOpen(false)}
						variant="admin"
						apiItems={items}
						loading={loading}
						onRefresh={load}
					/>
				</div>
			</div>
		</>
	);
};

export default AdminTopNavControls;
