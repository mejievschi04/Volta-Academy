import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContextShared.js';
import { notificationsService } from '../services/api';
import { setBadge, useBadges } from '../utils/badges';
import { setNotificationInboxOwner } from '../utils/notificationInboxStorage';

const LIST_LIMIT = 20;

/** Clopoțelul din bara de sus (admin și cursant): numărul vine de la server, lista se încarcă la deschidere. */
export function useNotificationInbox() {
	const { user } = useAuth();
	setNotificationInboxOwner(user?.id ?? null);

	const unread = useBadges().notifications;
	const [items, setItems] = useState([]);
	const [loading, setLoading] = useState(false);
	const [open, setOpen] = useState(false);

	const load = useCallback(async () => {
		try {
			setLoading(true);
			// Doar notificările salvate, fără dashboard-ul complet.
			const list = await notificationsService.list({ unread_only: 1, limit: LIST_LIMIT });
			const next = Array.isArray(list) ? list : [];
			setItems(next);
			if (next.length < LIST_LIMIT) setBadge('notifications', next.length);
		} catch (err) {
			console.error('Error loading notifications:', err);
			setItems([]);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		if (open) load();
	}, [open, load]);

	return { items, loading, open, setOpen, unread, load };
}
