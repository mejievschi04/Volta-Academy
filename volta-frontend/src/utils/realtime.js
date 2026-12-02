import api from '../api.js';
import { logger } from './logger';

// --- Chat instant (Laravel Reverb prin WebSocket) ---------------------------------------------
// O singură conexiune per tab, pe canalul privat al utilizatorului. Serverul trimite doar semnale
// „s-a schimbat conversația X” ({ conversation_id, kind, message_id }); paginile își cer singure datele.
// Dacă timpul real nu e configurat sau conexiunea cade, isRealtimeLive() e false și paginile rămân pe polling.
// După o reconectare se trimite { kind: 'resync' }, ca să fie recuperat ce s-a pierdut între timp.

const listeners = new Set();
let currentUserId = null;
let echo = null;
let starting = null;
let connected = false;
let subscribed = false;
let hadConnection = false;

function emit(signal) {
	listeners.forEach((listener) => {
		try {
			listener(signal);
		} catch (err) {
			logger.error('Realtime listener', err);
		}
	});
}

function stop() {
	try {
		echo?.disconnect();
	} catch {
		// conexiunea era deja închisă
	}
	echo = null;
	starting = null;
	currentUserId = null;
	connected = false;
	subscribed = false;
	hadConnection = false;
}

async function connect(userId) {
	const response = await api.get('/messages/realtime');
	const config = response?.data?.data;
	if (!config?.enabled || currentUserId !== userId) return;

	const [{ default: Echo }, { default: Pusher }] = await Promise.all([
		import('laravel-echo'),
		import('pusher-js'),
	]);
	if (currentUserId !== userId) return;

	const secure = config.scheme ? config.scheme === 'https' : window.location.protocol === 'https:';
	const port = config.port || Number(window.location.port) || (secure ? 443 : 80);
	echo = new Echo({
		broadcaster: 'reverb',
		Pusher,
		key: config.key,
		wsHost: config.host || window.location.hostname,
		wsPort: port,
		wssPort: port,
		forceTLS: secure,
		enabledTransports: ['ws', 'wss'],
		disableStats: true,
		authorizer: (channel) => ({
			authorize: (socketId, callback) => {
				api.post('/broadcasting/auth', { socket_id: socketId, channel_name: channel.name }, { keepCache: true })
					.then((res) => callback(null, res.data))
					.catch((err) => callback(err, null));
			},
		}),
	});

	echo.connector.pusher.connection.bind('state_change', ({ current }) => {
		connected = current === 'connected';
		if (!connected) subscribed = false;
	});

	echo.private(`user.${userId}`)
		.subscribed(() => {
			subscribed = true;
			// reconectat după o întrerupere: semnalele din pauză s-au pierdut
			if (hadConnection) emit({ kind: 'resync' });
			hadConnection = true;
		})
		.error((err) => {
			subscribed = false;
			logger.debug('Realtime: canalul privat a fost refuzat', err);
		})
		.listen('.chat.changed', (payload) => emit(payload || {}));
}

/** true doar cât semnalele chiar ajung (conectat și abonat). */
export function isRealtimeLive() {
	return Boolean(echo) && connected && subscribed;
}

/**
 * Ascultă schimbările din conversațiile utilizatorului.
 * @param {number} userId
 * @param {(signal: { conversation_id?: number, kind: string, message_id?: number|null }) => void} handler
 * @returns {() => void} oprește ascultarea (conexiunea se închide după ultimul ascultător)
 */
export function onChatChanged(userId, handler) {
	if (!userId) return () => {};
	if (currentUserId !== userId) {
		stop();
		currentUserId = userId;
	}
	listeners.add(handler);
	if (!starting) {
		starting = connect(userId).catch((err) => {
			logger.debug('Realtime indisponibil, rămâne polling-ul', err);
		});
	}
	return () => {
		listeners.delete(handler);
		if (listeners.size === 0) stop();
	};
}
