import { decrementBadge, setBadge } from './badges';
import { notificationsService, parseStoredNotificationId, adminService } from '../services/api';

// Istoricul e ținut pe cont: înainte cheia era comună, iar pe un calculator folosit de mai mulți
// următorul utilizator vedea notificările citite de cel dinainte.
const SHARED_KEYS = ['va_notif_inbox_student', 'va_notif_inbox_admin', 'va_dismissed_student_notifications'];
let ownerId = null;

export function setNotificationInboxOwner(userId) {
	if (userId === ownerId) return;
	ownerId = userId;
	try {
		SHARED_KEYS.forEach((key) => localStorage.removeItem(key));
	} catch {
		// ignore
	}
}

const storageKey = (variant) => `va_notif_inbox_${variant}_${ownerId}`;

function parseState(raw) {
	try {
		const o = raw ? JSON.parse(raw) : {};
		const read = o.read && typeof o.read === 'object' ? o.read : {};
		const removed = Array.isArray(o.removedIds) ? o.removedIds.map(String) : [];
		return { read, removedIds: new Set(removed) };
	} catch {
		return { read: {}, removedIds: new Set() };
	}
}

function serializeState(state) {
	return JSON.stringify({
		read: state.read,
		removedIds: [...state.removedIds],
	});
}

function loadRaw(variant) {
	return parseState(localStorage.getItem(storageKey(variant)));
}

function saveRaw(variant, state) {
	try {
		localStorage.setItem(storageKey(variant), serializeState(state));
	} catch {
		// ignore
	}
}

/** Notificare salvată în DB (vs. calculate: next-lesson-, pending-exam-). */
export function isPersistedNotification(notif) {
	if (!notif) return false;
	if (notif.stored === true) return true;
	return parseStoredNotificationId(notif.id) != null;
}

export function snapshotForStorage(notif, variant) {
	const id = String(notif.id);
	const readAt = new Date().toISOString();
	if (variant === 'admin') {
		return {
			id,
			readAt,
			title: notif.title || '',
			subtitle: notif.description || notif.message || '',
			link:
				typeof notif.action_url === 'string' && notif.action_url.startsWith('/')
					? notif.action_url
					: null,
			type: notif.type || '',
			severity: notif.severity || 'info',
			created_at: notif.created_at || null,
		};
	}
	return {
		id,
		readAt,
		title: notif.title || '',
		subtitle: notif.message || '',
		link: notif.link && String(notif.link).startsWith('/') ? notif.link : null,
		type: notif.type || '',
		severity: notif.severity || 'info',
		created_at: notif.created_at || null,
	};
}

/** Intră în istoric doar după ce serverul a confirmat; altfel rămâne la Primite, ca pe celelalte dispozitive. */
export async function markNotificationRead(variant, notif) {
	const storedId = parseStoredNotificationId(notif.id);
	try {
		if (storedId != null) {
			await notificationsService.markRead(storedId);
			decrementBadge('notifications');
		} else if (variant === 'admin' && String(notif.id).startsWith('alert_')) {
			await adminService.dismissDashboardAlert(String(notif.id));
		}
	} catch (err) {
		console.warn('markNotificationRead failed:', err);
		return;
	}
	const state = loadRaw(variant);
	state.read[String(notif.id)] = snapshotForStorage(notif, variant);
	saveRaw(variant, state);
}

/** Marchează toate notificările din Primite ca citite. */
export async function markAllPrimiteAsRead(variant, apiList) {
	const primite = getPrimiteFromApi(apiList, variant);
	if (primite.length === 0) return;

	if (primite.some((n) => isPersistedNotification(n))) {
		try {
			await notificationsService.markAllRead();
			setBadge('notifications', 0);
		} catch (err) {
			console.warn('notificationsService.markAllRead failed:', err);
			return;
		}
	}

	const state = loadRaw(variant);
	for (const notif of primite) {
		state.read[String(notif.id)] = snapshotForStorage(notif, variant);
	}
	saveRaw(variant, state);
}

/** Șterge tot istoricul; ID-urile trec în removed ca să nu reapară în Primite. */
export function clearAllHistoric(variant) {
	const state = loadRaw(variant);
	for (const id of Object.keys(state.read)) {
		state.removedIds.add(String(id));
	}
	state.read = {};
	saveRaw(variant, state);
}

export function removeNotificationFromHistoric(variant, id) {
	const state = loadRaw(variant);
	const sid = String(id);
	delete state.read[sid];
	state.removedIds.add(sid);
	saveRaw(variant, state);
}

export function getPrimiteFromApi(apiList, variant) {
	const state = loadRaw(variant);
	const list = Array.isArray(apiList) ? apiList : [];
	return list.filter((n) => {
		// pentru notificările salvate decide serverul, deci lista și contorul arată același lucru
		if (isPersistedNotification(n)) return !n.read_at;
		const id = String(n.id);
		return !state.read[id] && !state.removedIds.has(id);
	});
}

export function getIstoricList(variant) {
	const state = loadRaw(variant);
	return Object.values(state.read)
		.filter((entry) => entry && entry.id)
		.sort((a, b) => new Date(b.readAt || 0) - new Date(a.readAt || 0));
}
