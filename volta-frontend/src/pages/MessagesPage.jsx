import React, { useState, useEffect, useRef, useMemo } from 'react';
import EmptyState from '../components/ui/EmptyState';
import {
	ArrowLeft,
	ChatCircleText,
	Check,
	Checks,
	Clock,
	CircleNotch,
	PaperPlaneTilt,
	PencilSimple,
	UserMinus,
	UserPlus,
	UsersThree,
	Plus,
	Trash,
	WarningCircle,
	X,
} from '@phosphor-icons/react';

import { useAuth } from '../contexts/AuthContextShared.js';

import { useToast } from '../contexts/ToastContextShared.js';
import { messagesService } from '../services/api';
import { useRegisterPageRefresh } from '../contexts/PageRefreshContext';
import { logger } from '../utils/logger';
import { toImageUrl } from '../utils/imageUrl';
import ConfirmModal from '../components/common/ConfirmModal';
import Modal from '../components/common/Modal';
import ChatMessageEditor from '../components/messages/ChatMessageEditor';
import MessageBody from '../components/messages/MessageBody';
import { messagePlainText, messageToEditorHtml } from '../utils/messageFormatting';
import { formatSeenTime, receiptLabel, receiptSignature } from '../utils/messageReceipts';
import { isRealtimeLive, onChatChanged } from '../utils/realtime';

const MIN_GROUP_INVITEES = 2;

const SENDER_COLORS = 6;
/** Fiecare autor din grup primește mereu aceeași culoare pentru nume. */
function senderColorIndex(senderId) {
	const n = Number(senderId) || 0;
	return Math.abs(n * 7 + 3) % SENDER_COLORS;
}

function AudienceQuickAdd({
	audience,
	loading,
	disabled,
	everyoneActive = false,
	selectedTeamIds = [],
	onEveryone,
	onTeam,
}) {
	const teams = Array.isArray(audience?.teams) ? audience.teams : [];

	return (
		<div className="messages-audience">
			<div className="messages-group-participants-title">Adaugă rapid</div>
			{loading && !audience ? <p className="messages-picker-status">Se încarcă echipele…</p> : null}
			<div className="messages-audience-actions">
				<button
					type="button"
					className={`lms-btn-sm ${everyoneActive ? 'lms-btn-primary' : 'lms-btn-secondary'}`}
					disabled={disabled || !audience || Number(audience.everyone_count) < 1}
					onClick={onEveryone}
				>
					Toți{audience ? ` · ${audience.everyone_count}` : ''}
				</button>
				{teams.map((team) => {
					const active = selectedTeamIds.some((id) => String(id) === String(team.id));
					return (
						<button
							key={team.id}
							type="button"
							className={`lms-btn-sm ${active ? 'lms-btn-primary' : 'lms-btn-secondary'}`}
							disabled={disabled || everyoneActive || Number(team.members_count) < 1}
							onClick={() => onTeam(team)}
						>
							{team.name} · {team.members_count}
						</button>
					);
				})}
			</div>
			{!loading && audience && teams.length === 0 ? (
				<p className="messages-picker-status">Nu există echipe. Poți adăuga pe toți utilizatorii activi.</p>
			) : null}
		</div>
	);
}

const MessagesPage = () => {
	const { user } = useAuth();
	const { showToast } = useToast();
	const [conversations, setConversations] = useState([]);
	const [allConversations, setAllConversations] = useState([]); // Store all conversations for search
	const [selectedConversation, setSelectedConversation] = useState(null);
	const [messages, setMessages] = useState([]);
	const [composerEmpty, setComposerEmpty] = useState(true);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState(null);
	const [sending, setSending] = useState(false);
	const [editingMessageId, setEditingMessageId] = useState(null);
	const [editEmpty, setEditEmpty] = useState(false);
	const [savingEdit, setSavingEdit] = useState(false);
	const [infoMessage, setInfoMessage] = useState(null);
	const [infoReads, setInfoReads] = useState(null);
	const [infoLoading, setInfoLoading] = useState(false);
	const [infoError, setInfoError] = useState(null);
	const [searchQuery, setSearchQuery] = useState('');
	const [showNewConversationModal, setShowNewConversationModal] = useState(false);
	const [newConversationType, setNewConversationType] = useState('direct');
	const [newGroupName, setNewGroupName] = useState('');
	const [newConversationSearch, setNewConversationSearch] = useState('');
	const [availableUsers, setAvailableUsers] = useState([]);
	const [pickedUsers, setPickedUsers] = useState([]);
	const [pickedTeamIds, setPickedTeamIds] = useState([]);
	const [includeEveryone, setIncludeEveryone] = useState(false);
	const [audience, setAudience] = useState(null);
	const [audienceLoading, setAudienceLoading] = useState(false);
	const [showAddEveryoneConfirm, setShowAddEveryoneConfirm] = useState(false);
	const [loadingUsers, setLoadingUsers] = useState(false);
	const [creatingConversation, setCreatingConversation] = useState(false);
	const [showParticipantsModal, setShowParticipantsModal] = useState(false);
	const [groupParticipants, setGroupParticipants] = useState([]);
	const [participantsSearch, setParticipantsSearch] = useState('');
	const [participantsSearchResults, setParticipantsSearchResults] = useState([]);
	const [loadingParticipants, setLoadingParticipants] = useState(false);
	const [participantsLoadError, setParticipantsLoadError] = useState(null);
	const [showAddParticipants, setShowAddParticipants] = useState(false);
	const [showAllParticipants, setShowAllParticipants] = useState(false);
	const [participantsFilter, setParticipantsFilter] = useState('');
	const [participantToRemove, setParticipantToRemove] = useState(null);
	const [updatingParticipants, setUpdatingParticipants] = useState(false);
	const [groupRenameDraft, setGroupRenameDraft] = useState('');
	const [showLeaveGroupConfirm, setShowLeaveGroupConfirm] = useState(false);
	const [leavingGroup, setLeavingGroup] = useState(false);
	const [showDeleteConversationConfirm, setShowDeleteConversationConfirm] = useState(false);
	const [deletingConversation, setDeletingConversation] = useState(false);
	const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
	const messagesEndRef = useRef(null);
	const messagesContainerRef = useRef(null);
	const composerRef = useRef(null);
	const editEditorRef = useRef(null);
	const pollingIntervalRef = useRef(null);
	const conversationsPollingRef = useRef(null);
	const lastMessageIdRef = useRef(null);
	// valori curente pentru polling / revenirea în tab (closure-urile din efecte rămân altfel vechi)
	const messagesRef = useRef([]);
	const selectedConversationIdRef = useRef(null);
	const searchQueryRef = useRef('');
	// chat instant: verificarea imediată a conversației deschise și când s-a făcut ultima
	const checkNowRef = useRef(null);
	const lastMessagesCheckRef = useRef(0);
	const lastConversationsRefreshRef = useRef(0);
	// ciorne per conversație (ca pe Viber): textul început rămâne la conversația lui
	const draftsRef = useRef(new Map());
	const messagesPollBackoffUntilRef = useRef(0);
	const conversationsPollBackoffUntilRef = useRef(0);
	const shouldAutoScrollRef = useRef(true);
	const userSearchRequestRef = useRef(0);
	const canBulkAdd = user?.role === 'admin';

	// Detect mobile viewport
	useEffect(() => {
		const handleResize = () => {
			setIsMobile(window.innerWidth <= 768);
		};
		window.addEventListener('resize', handleResize);
		return () => window.removeEventListener('resize', handleResize);
	}, []);

	useEffect(() => {
		if (!canBulkAdd || (!showNewConversationModal && !showParticipantsModal)) return undefined;
		let cancelled = false;
		setAudienceLoading(true);
		messagesService.getAudience()
			.then((data) => {
				if (!cancelled) setAudience(data);
			})
			.catch((err) => {
				logger.error('Error loading message audience:', err);
				if (!cancelled) setAudience(null);
			})
			.finally(() => {
				if (!cancelled) setAudienceLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [canBulkAdd, showNewConversationModal, showParticipantsModal]);

	useEffect(() => {
		if (!isMobile || (!selectedConversation && !showNewConversationModal)) {
			document.documentElement.style.removeProperty('--messages-visible-height');
			document.documentElement.style.removeProperty('--messages-keyboard-inset');
			document.documentElement.style.removeProperty('--messages-viewport-top');
			return undefined;
		}

		const viewport = window.visualViewport;
		let lastInset = 0;
		const update = () => {
			const visible = Math.round(viewport?.height ?? window.innerHeight);
			const top = Math.round(viewport?.offsetTop ?? 0);
			const inset = Math.max(0, Math.round(window.innerHeight - visible - top));
			document.documentElement.style.setProperty('--messages-visible-height', `${visible}px`);
			document.documentElement.style.setProperty('--messages-viewport-top', `${top}px`);
			document.documentElement.style.setProperty('--messages-keyboard-inset', `${inset}px`);
			if (!showNewConversationModal && inset > lastInset + 48) {
				requestAnimationFrame(() => messagesEndRef.current?.scrollIntoView({ block: 'end' }));
			}
			lastInset = inset;
		};

		update();
		viewport?.addEventListener('resize', update);
		viewport?.addEventListener('scroll', update);
		window.addEventListener('resize', update);
		return () => {
			viewport?.removeEventListener('resize', update);
			viewport?.removeEventListener('scroll', update);
			window.removeEventListener('resize', update);
			document.documentElement.style.removeProperty('--messages-visible-height');
			document.documentElement.style.removeProperty('--messages-viewport-top');
			document.documentElement.style.removeProperty('--messages-keyboard-inset');
		};
	}, [isMobile, selectedConversation, showNewConversationModal]);

	useEffect(() => {
		fetchConversations();

		// Reîncarcă conversațiile când pagina devine activă
		const handleVisibilityChange = () => {
			if (!document.hidden) {
				// fără ecranul de încărcare: ar demonta chatul (se pierdea textul început)
				refreshConversationsSilently();
				// la revenirea în tab: reîncarcă și marchează citit ce e acum pe ecran
				if (selectedConversationIdRef.current) {
					fetchMessages(selectedConversationIdRef.current, true);
				}
			}
		};

		document.addEventListener('visibilitychange', handleVisibilityChange);

		return () => {
			document.removeEventListener('visibilitychange', handleVisibilityChange);
		};
	}, []);

	useEffect(() => {
		setEditingMessageId(null);
		if (selectedConversation?.id) {
			fetchMessages(selectedConversation.id);
		} else {
			setMessages([]);
			lastMessageIdRef.current = null;
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps -- fetch once per conversation id
	}, [selectedConversation?.id]);

	useEffect(() => {
		if (shouldAutoScrollRef.current) {
			scrollToBottom();
		}
	}, [messages]);

	useEffect(() => {
		messagesRef.current = messages;
	}, [messages]);

	useEffect(() => {
		selectedConversationIdRef.current = selectedConversation?.id ?? null;
		setComposerEmpty(!draftsRef.current.get(selectedConversation?.id));
	}, [selectedConversation?.id]);

	useEffect(() => {
		searchQueryRef.current = searchQuery;
	}, [searchQuery]);

	useEffect(() => {
		// La schimbarea conversației vrem să pornim din nou din partea de jos
		shouldAutoScrollRef.current = true;
	}, [selectedConversation?.id]);

	// Chat instant: la fiecare semnal se reîncarcă imediat conversația deschisă și lista
	useEffect(() => {
		if (!user?.id) return undefined;
		let listTimer = null;
		const off = onChatChanged(user.id, (signal) => {
			const openId = selectedConversationIdRef.current;
			if (openId && (signal.kind === 'resync' || signal.conversation_id === openId)) {
				checkNowRef.current?.();
			}
			// mai multe semnale apropiate (mesaj + citire) → o singură cerere pentru listă
			window.clearTimeout(listTimer);
			listTimer = window.setTimeout(() => {
				if (!document.hidden) refreshConversationsSilently();
			}, 250);
		});
		return () => {
			window.clearTimeout(listTimer);
			off();
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps -- refreshConversationsSilently folosește doar ref-uri și setteri
	}, [user?.id]);

	// Polling pentru mesaje noi în conversația activă (fără messages.length în deps — evită resetări repetate ale intervalului)
	useEffect(() => {
		if (!selectedConversation?.id || !user?.id) return;

		const conversationId = selectedConversation.id;

		// Funcție pentru a verifica mesaje noi
		const checkNewMessages = async () => {
			// Nu face polling dacă pagina nu este activă
			if (document.hidden) return;
			if (Date.now() < messagesPollBackoffUntilRef.current) return;

			try {
				const data = await messagesService.getMessages(conversationId);
				// între timp s-a deschis altă conversație: răspunsul ăsta nu mai e pentru ecran
				if (selectedConversationIdRef.current !== conversationId) return;
				if (!Array.isArray(data) || data.length === 0) return;

				// Mesaje noi = ID-uri pe care nu le avem încă (nu doar „ID mai mare decât ultimul”:
				// un mesaj primit cât trimiteai tu are ID mai mic decât al tău)
				const known = new Set(messagesRef.current.filter((m) => !m.pending).map((m) => m.id));
				const incoming = data.filter((m) => !known.has(m.id));
				const lastMessage = data[data.length - 1];

				if (incoming.length > 0) {
					setMessages((prev) => [
						...data,
						// păstrează mesajele mele încă în curs de trimitere
						...prev.filter((m) => m.pending && !data.some((d) => d.id === m.id)),
					]);
					lastMessageIdRef.current = lastMessage.id;

					// Conversația e deschisă și pagina vizibilă: mesajele primite acum sunt văzute
					if (incoming.some((m) => m.sender_id !== user.id)) {
						messagesService.markAsRead(conversationId)
							.then(() => applyConversationReadLocally(conversationId))
							.catch((readErr) => {
								if (readErr?.response?.status !== 429) logger.error('Error marking conversation read:', readErr);
							});
					}

					// Scroll la final doar dacă utilizatorul era deja aproape de bottom
					if (shouldAutoScrollRef.current) {
						setTimeout(() => scrollToBottom(), 100);
					}

					// Actualizează conversația cu ultimul mesaj
					setConversations(prev => prev.map(conv =>
						conv.id === conversationId
							? {
								...conv,
								lastMessage: {
									content: messagePlainText(lastMessage.content, lastMessage.format),
									created_at: lastMessage.created_at,
									sender_id: lastMessage.sender_id,
								},
								updated_at: lastMessage.created_at,
							}
							: conv
					));
				} else {
					// Fără mesaje noi: preia mesajele editate și cine a văzut între timp
					const freshById = new Map(data.map((m) => [m.id, m]));
					setMessages((prev) => {
						let changed = false;
						const next = prev.map((m) => {
							const fresh = freshById.get(m.id);
							if (!fresh) return m;
							const edited = (fresh.edited_at ?? null) !== (m.edited_at ?? null);
							const seen = receiptSignature(fresh.receipt) !== receiptSignature(m.receipt);
							if (!edited && !seen) return m;
							changed = true;
							return edited
								? { ...m, content: fresh.content, format: fresh.format, edited_at: fresh.edited_at, receipt: fresh.receipt }
								: { ...m, receipt: fresh.receipt };
						});
						return changed ? next : prev;
					});
				}
		} catch (err) {
			if (err?.response?.status === 429) {
				messagesPollBackoffUntilRef.current = Date.now() + 120000;
			}
			logger.error('Error polling messages:', err);
			}
		};

		// O singură verificare odată; semnalele venite între timp mai cer una la final.
		let running = false;
		let again = false;
		const checkNow = async () => {
			if (running) {
				again = true;
				return;
			}
			running = true;
			try {
				do {
					again = false;
					lastMessagesCheckRef.current = Date.now();
					await checkNewMessages();
				} while (again && selectedConversationIdRef.current === conversationId);
			} finally {
				running = false;
			}
		};
		checkNowRef.current = checkNow;

		// Polling 6s; cu chatul instant conectat doar o verificare de siguranță la 30s. Backoff la 429.
		pollingIntervalRef.current = setInterval(() => {
			if (isRealtimeLive() && Date.now() - lastMessagesCheckRef.current < 30000) return;
			checkNow();
		}, 6000);

		return () => {
			if (checkNowRef.current === checkNow) checkNowRef.current = null;
			if (pollingIntervalRef.current) {
				clearInterval(pollingIntervalRef.current);
			}
		};
	}, [selectedConversation?.id, user?.id]);

	// Polling pentru actualizarea conversațiilor (ultimul mesaj, contor necitite)
	useEffect(() => {
		if (!user) return;

		const updateConversations = async () => {
			// Nu face polling dacă pagina nu este activă
			if (document.hidden) return;
			if (Date.now() < conversationsPollBackoffUntilRef.current) return;
			if (isRealtimeLive() && Date.now() - lastConversationsRefreshRef.current < 60000) return;

			try {
				const data = await messagesService.getConversations();
				applyFreshConversations(data);
		} catch (err) {
			if (err?.response?.status === 429) {
				conversationsPollBackoffUntilRef.current = Date.now() + 120000;
				messagesPollBackoffUntilRef.current = Date.now() + 120000;
			}
			logger.error('Error polling conversations:', err);
			}
		};

		// Lista conversații (15s) + backoff la 429
		conversationsPollingRef.current = setInterval(updateConversations, 15000);

		return () => {
			if (conversationsPollingRef.current) {
				clearInterval(conversationsPollingRef.current);
			}
		};
	}, [user?.id, selectedConversation?.id]);

	const scrollToBottom = (behavior = 'smooth') => {
		messagesEndRef.current?.scrollIntoView({ behavior });
	};

	const handleMessagesScroll = () => {
		const container = messagesContainerRef.current;
		if (!container) return;
		const distanceFromBottom = container.scrollHeight - container.scrollTop - container.clientHeight;
		shouldAutoScrollRef.current = distanceFromBottom < 100;
	};

	/**
	 * Pune lista proaspătă de conversații fără să strice ce vede utilizatorul:
	 * păstrează rezultatele căutării, actualizează conversația deschisă (nume, participanți)
	 * și o închide doar dacă a dispărut. Folosește doar ref-uri și setteri, deci merge și din polling.
	 */
	const applyFreshConversations = (data) => {
		if (!Array.isArray(data)) return;
		lastConversationsRefreshRef.current = Date.now();
		const openId = selectedConversationIdRef.current;
		// conversația deschisă e citită pe loc de polling-ul de mesaje
		const fresh = data.map((c) => (c.id === openId ? { ...c, unreadCount: 0 } : c));
		const byId = new Map(fresh.map((c) => [c.id, c]));
		setAllConversations(fresh);
		if (searchQueryRef.current.trim()) {
			setConversations((prev) => prev.filter((c) => byId.has(c.id)).map((c) => byId.get(c.id)));
		} else {
			setConversations(fresh);
		}
		if (openId) {
			const open = byId.get(openId);
			setSelectedConversation((prev) => {
				if (!prev || prev.id !== openId) return prev;
				return open ? { ...prev, ...open } : null;
			});
		}
	};

	const refreshConversationsSilently = async () => {
		try {
			applyFreshConversations(await messagesService.getConversations());
		} catch (err) {
			logger.error('Error refreshing conversations:', err);
		}
	};

	const fetchConversations = async () => {
		try {
			setLoading(true);
			setLoadError(null);
			const data = await messagesService.getConversations();
			
			if (Array.isArray(data)) {
				setConversations(data);
				setAllConversations(data); // Store all conversations for search
				// Nu deschidem singuri prima conversație: ar fi marcată citită fără ca omul s-o fi văzut
			} else {
				setConversations([]);
				setAllConversations([]);
			}
		} catch (err) {
			const msg = err?.response?.data?.message || err?.message || 'Eroare la încărcarea conversațiilor';
			setLoadError(msg);
			showToast(msg, 'error');
			setConversations([]);
			setAllConversations([]);
		} finally {
			setLoading(false);
		}
	};

	useRegisterPageRefresh(async () => {
		try {
			const data = await messagesService.getConversations();
			if (!Array.isArray(data)) return;
			applyFreshConversations(data);
			const currentId = selectedConversationIdRef.current;
			if (!currentId || !data.some((conversation) => conversation.id === currentId)) return;
			await fetchMessages(currentId, true);
		} catch (err) {
			logger.error('Refresh messages', err);
		}
	});

	const fetchMessages = async (conversationId, silent = false) => {
		if (!conversationId) return;

		try {
			const data = await messagesService.getMessages(conversationId);
			if (selectedConversationIdRef.current !== null && selectedConversationIdRef.current !== conversationId) return;

			if (Array.isArray(data)) {
				setMessages(data);
				lastMessageIdRef.current = data.length > 0 ? data[data.length - 1].id : null;
			} else {
				setMessages([]);
				lastMessageIdRef.current = null;
			}

			try {
				await messagesService.markAsRead(conversationId);
				applyConversationReadLocally(conversationId);
			} catch (readErr) {
				if (readErr?.response?.status !== 429) {
					logger.error('Error marking conversation read:', readErr);
				}
			}
		} catch (err) {
			logger.error('Error fetching messages:', err);
			if (err?.response?.status === 429) {
				messagesPollBackoffUntilRef.current = Date.now() + 120000;
			}
			if (!silent && err?.response?.status !== 429) {
				showToast('Eroare la încărcarea mesajelor', 'error');
			}
			if (err?.response?.status !== 429) {
				setMessages([]);
				lastMessageIdRef.current = null;
			}
		}
	};

	const handleSendMessage = async (e) => {
		e?.preventDefault?.();
		if (sending || !selectedConversation) return;
		const payload = composerRef.current?.getPayload();
		if (!payload?.text) return;

		const tempId = Date.now();
		composerRef.current?.clear();
		setSending(true);

		// Optimistically add message to UI
		const optimisticMessage = {
			id: tempId,
			content: payload.content,
			format: payload.format,
			sender_id: user.id,
			created_at: new Date().toISOString(),
			pending: true,
		};
		
		setMessages(prev => [...prev, optimisticMessage]);
		
		// Update conversation last message
		setConversations(prev => prev.map(conv => 
			conv.id === selectedConversation.id
				? {
					...conv,
					lastMessage: {
						content: payload.text,
						created_at: new Date().toISOString(),
						sender_id: user.id
					},
					updated_at: new Date().toISOString()
				}
				: conv
		));

		try {
			const sentMessage = await messagesService.sendMessage(selectedConversation.id, payload.content, payload.format);
			
			// Replace optimistic message with real one from server
			if (sentMessage && sentMessage.id) {
				setMessages(prev => (
					prev.some((msg) => msg.id === sentMessage.id)
						? prev.filter((msg) => msg.id !== tempId) // polling-ul l-a adus deja
						: prev.map((msg) => (msg.id === tempId ? sentMessage : msg))
				));
				lastMessageIdRef.current = sentMessage.id;
			}
			
			// Actualizează conversațiile local fără refresh vizual
			// Nu apelăm fetchConversations() pentru a evita refresh-ul vizual
			// Conversațiile se actualizează deja prin optimistic update și polling
		} catch (err) {
			logger.error('Error sending message:', err);
			// Remove optimistic message on error
			setMessages(prev => prev.filter(msg => msg.id !== tempId));
			showToast('Eroare la trimiterea mesajului', 'error');
			composerRef.current?.setHtml(messageToEditorHtml(payload.content, payload.format)); // Restore message on error
		} finally {
			setSending(false);
		}
	};

	const startEditingMessage = (message) => {
		setEditingMessageId(message.id);
		setEditEmpty(false);
	};

	const cancelEditingMessage = () => {
		if (savingEdit) return;
		setEditingMessageId(null);
	};

	const handleSaveEditedMessage = async (message) => {
		if (savingEdit || !selectedConversation) return;
		const payload = editEditorRef.current?.getPayload();
		if (!payload?.text) return;
		if (payload.content === (message.content || '') && payload.format === (message.format || 'text')) {
			cancelEditingMessage();
			return;
		}

		const conversationId = selectedConversation.id;
		setSavingEdit(true);
		try {
			const updated = await messagesService.editMessage(conversationId, message.id, payload.content, payload.format);
			const content = updated?.content ?? payload.content;
			const format = updated?.format ?? payload.format;
			setMessages((prev) => prev.map((m) => (
				m.id === message.id
					? { ...m, content, format, edited_at: updated?.edited_at ?? m.edited_at ?? null }
					: m
			)));
			setConversations((prev) => prev.map((conv) => (
				conv.id === conversationId && conv.lastMessage && lastMessageIdRef.current === message.id
					? { ...conv, lastMessage: { ...conv.lastMessage, content: messagePlainText(content, format) } }
					: conv
			)));
			setEditingMessageId(null);
		} catch (err) {
			logger.error('Error editing message:', err);
			showToast(err?.response?.data?.message || 'Eroare la modificarea mesajului', 'error');
		} finally {
			setSavingEdit(false);
		}
	};

	const openMessageInfo = async (message) => {
		if (!selectedConversation || message.pending) return;
		setInfoMessage(message);
		setInfoReads(null);
		setInfoError(null);
		setInfoLoading(true);
		try {
			setInfoReads(await messagesService.getMessageReads(selectedConversation.id, message.id));
		} catch (err) {
			logger.error('Error loading message reads:', err);
			setInfoError(err?.response?.data?.message || 'Nu am putut încărca cine a văzut mesajul.');
		} finally {
			setInfoLoading(false);
		}
	};

	const closeMessageInfo = () => {
		setInfoMessage(null);
		setInfoReads(null);
		setInfoError(null);
	};

	const formatTime = (dateString) => {
		const date = new Date(dateString);
		const now = new Date();
		const diff = now - date;
		const minutes = Math.floor(diff / 60000);
		const hours = Math.floor(diff / 3600000);
		const days = Math.floor(diff / 86400000);

		if (minutes < 1) return 'Acum';
		if (minutes < 60) return `Acum ${minutes} min`;
		if (hours < 24) return `Acum ${hours}h`;
		if (days < 7) return `${days} zile`;
		return date.toLocaleDateString('ro-RO', { day: 'numeric', month: 'short' });
	};

	const getInitials = (name) => {
		return name
			.split(' ')
			.map(n => n[0])
			.join('')
			.toUpperCase()
			.substring(0, 2);
	};

	const getConversationTitle = (conversation) => {
		if (conversation?.is_group) {
			return conversation?.name || 'Grup fără nume';
		}
		return conversation?.participant?.name || 'Utilizator necunoscut';
	};

	const getConversationAvatarText = (conversation) => {
		if (conversation?.is_group) return 'GR';
		return getInitials(conversation?.participant?.name || 'U');
	};

	const getConversationSubtitle = (conversation) => {
		if (conversation?.is_group) {
			// participants vine fără mine; numărăm ca în Info grup, cu tot cu mine
			const others = Array.isArray(conversation?.participants) ? conversation.participants.length : 0;
			const count = others + 1;
			return count === 1 ? '1 participant' : `${count} participanți`;
		}
		return conversation?.participant?.role === 'admin' ? 'Administrator'
			: conversation?.participant?.role === 'instructor' ? 'Instructor'
			: 'Utilizator';
	};

	const getConversationMessages = (conversation) => {
		if (!conversation) return [];
		return [
			...(Array.isArray(conversation.messages) ? conversation.messages : []),
			...(Array.isArray(conversation.conversation_messages) ? conversation.conversation_messages : []),
			...(Array.isArray(conversation.conversationMessages) ? conversation.conversationMessages : []),
		];
	};

	const getMessageTimestamp = (message) => {
		if (!message) return 0;
		const candidates = [
			message.created_at,
			message.createdAt,
			message.sent_at,
			message.sentAt,
			message.updated_at,
			message.updatedAt,
		];

		for (const candidate of candidates) {
			if (!candidate) continue;
			const timestamp = new Date(candidate).getTime();
			if (Number.isFinite(timestamp)) return timestamp;
		}

		const fallbackId = Number(message.id);
		return Number.isFinite(fallbackId) ? fallbackId : 0;
	};

	const getConversationLastMessage = (conversation) => {
		const directCandidates = [
			conversation?.lastMessage,
			conversation?.last_message,
			conversation?.latest_message,
			conversation?.latestMessage,
		].filter(Boolean);
		const nestedMessages = getConversationMessages(conversation).filter(Boolean);
		const allCandidates = [...directCandidates, ...nestedMessages];
		if (!allCandidates.length) return null;
		return allCandidates.slice().sort((a, b) => getMessageTimestamp(a) - getMessageTimestamp(b)).at(-1) || null;
	};

	const getConversationPreviewText = (conversation) => {
		const lastMessage = getConversationLastMessage(conversation);
		return String(lastMessage?.content ?? lastMessage?.message ?? lastMessage?.text ?? '').trim();
	};

	const getConversationUnreadCount = (conversation) => {
		const directValues = [
			conversation?.unreadCount,
			conversation?.unread_count,
			conversation?.unread_messages_count,
			conversation?.unreadMessagesCount,
			conversation?.new_messages_count,
		];

		for (const value of directValues) {
			const count = Number(value);
			if (Number.isFinite(count)) return Math.max(0, count);
		}

		return getConversationMessages(conversation).reduce((total, message) => {
			const unreadFlag = message?.is_unread ?? message?.isUnread ?? message?.unread ?? false;
			return total + (unreadFlag ? 1 : 0);
		}, 0);
	};



	const applyConversationReadLocally = (conversationId) => {
		const id = String(conversationId);
		const alreadyClear = (conversation) =>
			!conversation
			|| String(conversation.id) !== id
			|| (
				Number(conversation.unreadCount ?? conversation.unread_count ?? 0) === 0
				&& Number(conversation.unread_messages_count ?? conversation.unreadMessagesCount ?? 0) === 0
			);
		const clearUnread = (conversation) => conversation && String(conversation.id) === id
			? {
				...conversation,
				unreadCount: 0,
				unread_count: 0,
				unread_messages_count: 0,
				unreadMessagesCount: 0,
			}
			: conversation;

		setConversations((prev) => prev.map((row) => (alreadyClear(row) ? row : clearUnread(row))));
		setAllConversations((prev) => prev.map((row) => (alreadyClear(row) ? row : clearUnread(row))));
		setSelectedConversation((prev) => (alreadyClear(prev) ? prev : clearUnread(prev)));
		window.dispatchEvent(new CustomEvent('volta:conversation-read', { detail: { conversationId: id } }));
	};


	const handleSearch = async (query) => {
		setSearchQuery(query);
		
		// If query is empty, restore all conversations without fetching
		if (!query.trim()) {
			setConversations(allConversations);
			return;
		}

		try {
			const results = await messagesService.searchConversations(query);
			if (Array.isArray(results) && results.length > 0) {
				setConversations(results);
			} else {
				// Filter local conversations if API doesn't return results
				const filtered = allConversations.filter(conv => 
				getConversationTitle(conv).toLowerCase().includes(query.toLowerCase()) ||
				getConversationPreviewText(conv).toLowerCase().includes(query.toLowerCase())
			);
				setConversations(filtered);
			}
		} catch (err) {
			logger.error('Error searching conversations:', err);
			// Fallback to local filtering
			const filtered = allConversations.filter(conv => 
				getConversationTitle(conv).toLowerCase().includes(query.toLowerCase()) ||
				getConversationPreviewText(conv).toLowerCase().includes(query.toLowerCase())
			);
			setConversations(filtered);
		}
	};

	const isNewGroup = newConversationType === 'group';
	const selectedTeamMembers = useMemo(() => {
		if (includeEveryone || !Array.isArray(audience?.teams)) return [];
		const selected = new Set(pickedTeamIds.map((id) => String(id)));
		const seen = new Set(pickedUsers.map((person) => String(person.id)));
		const members = [];
		audience.teams.forEach((team) => {
			if (!selected.has(String(team.id))) return;
			(team.members || []).forEach((member) => {
				const key = String(member.id);
				if (seen.has(key)) return;
				seen.add(key);
				members.push(member);
			});
		});
		return members;
	}, [audience, includeEveryone, pickedTeamIds, pickedUsers]);
	const inviteeCount = includeEveryone
		? Number(audience?.everyone_count || 0)
		: pickedUsers.length + selectedTeamMembers.length;
	const canCreateConversation = isNewGroup
		? inviteeCount >= MIN_GROUP_INVITEES
		: pickedUsers.length >= 1;

	const closeNewConversation = () => {
		userSearchRequestRef.current += 1;
		setShowNewConversationModal(false);
		setNewConversationType('direct');
		setNewGroupName('');
		setPickedUsers([]);
		setPickedTeamIds([]);
		setIncludeEveryone(false);
		setNewConversationSearch('');
		setAvailableUsers([]);
		setLoadingUsers(false);
	};

	const defaultGroupName = () => {
		const typed = newGroupName.trim();
		if (typed) return typed;
		if (includeEveryone) return 'Toți';
		if (pickedTeamIds.length === 1 && pickedUsers.length === 0) {
			const team = (audience?.teams || []).find((item) => String(item.id) === String(pickedTeamIds[0]));
			if (team?.name) return team.name;
		}
		return 'Grup nou';
	};

	const handleNewConversation = async (event) => {
		event.preventDefault();
		if (creatingConversation || !canCreateConversation) return;
		setCreatingConversation(true);
		try {
			const payload = isNewGroup
				? {
					type: 'group',
					name: defaultGroupName(),
					participant_ids: includeEveryone ? [] : pickedUsers.map(({ id }) => id),
					team_ids: includeEveryone ? [] : pickedTeamIds,
					include_everyone: includeEveryone,
				}
				: {
					type: 'direct',
					participant_id: pickedUsers[0].id,
				};
			const conversation = await messagesService.createConversation(payload);
			const addConversation = (previous) => [conversation, ...previous.filter(({ id }) => id !== conversation.id)];
			setConversations(addConversation);
			setAllConversations(addConversation);
			setSelectedConversation(conversation);
			closeNewConversation();
			showToast(isNewGroup ? 'Grup creat' : 'Conversație creată', 'success');
		} catch (err) {
			logger.error('Error creating conversation:', err);
			const errorMessage = err.response?.data?.message || err.message || 'Eroare la crearea conversației';
			showToast(errorMessage, 'error');
		} finally {
			setCreatingConversation(false);
		}
	};

	const handleSearchUsers = async (query) => {
		const request = ++userSearchRequestRef.current;
		setNewConversationSearch(query);
		setAvailableUsers([]);
		if (!query.trim()) {
			setLoadingUsers(false);
			return;
		}

		setLoadingUsers(true);
		try {
			const users = await messagesService.getAvailableUsers(query.trim());
			if (request === userSearchRequestRef.current) setAvailableUsers(users);
		} catch (err) {
			logger.error('Error searching users:', err);
		} finally {
			if (request === userSearchRequestRef.current) setLoadingUsers(false);
		}
	};

	const handleSelectUser = (person) => {
		if (isNewGroup) {
			setPickedUsers((prev) => (
				prev.some(({ id }) => String(id) === String(person.id))
					? prev.filter(({ id }) => String(id) !== String(person.id))
					: [...prev, person]
			));
		} else {
			setPickedUsers([person]);
			handleSearchUsers('');
		}
	};





	const loadGroupParticipants = async (conversationId) => {
		setLoadingParticipants(true);
		setParticipantsLoadError(null);
		try {
			const res = await messagesService.getParticipants(conversationId);
			setGroupParticipants(Array.isArray(res?.data) ? res.data : []);
		} catch (err) {
			logger.error('Error loading group participants:', err);
			setParticipantsLoadError(err?.response?.data?.message || 'Nu s-au putut încărca participanții.');
		} finally {
			setLoadingParticipants(false);
		}
	};

	const openParticipantsModal = () => {
		if (!selectedConversation?.is_group) return;
		setShowParticipantsModal(true);
		setGroupRenameDraft(selectedConversation.name || '');
		setParticipantsSearch('');
		setParticipantsSearchResults([]);
		setShowAddParticipants(false);
		setShowAllParticipants(false);
		setParticipantsFilter('');
		setGroupParticipants([]);
		loadGroupParticipants(selectedConversation.id);
	};

	const closeParticipantsModal = () => {
		setShowParticipantsModal(false);
		setParticipantToRemove(null);
	};

	const groupModalPermissions = useMemo(() => {
		const me = groupParticipants.find((p) => p.id === user?.id);
		const iAmOwner = Boolean(me?.is_owner || me?.group_role === 'owner');
		const iAmGroupAdmin = Boolean(me?.is_group_admin || me?.group_role === 'admin');
		const siteAdmin = user?.role === 'admin';
		return {
			canManageGroup: siteAdmin || iAmOwner || iAmGroupAdmin,
			canManageRoles: siteAdmin || iAmOwner,
			iAmOwner,
		};
	}, [groupParticipants, user?.id, user?.role]);

	// Tu primul, apoi proprietarul, adminii grupului și restul în ordine alfabetică
	const sortedGroupParticipants = useMemo(() => {
		const rank = (p) => {
			if (p.id === user?.id) return 0;
			if (p.is_owner || p.group_role === 'owner') return 1;
			if (p.is_group_admin || p.group_role === 'admin') return 2;
			return 3;
		};
		return [...groupParticipants].sort((a, b) => rank(a) - rank(b)
			|| String(a.name || '').localeCompare(String(b.name || ''), 'ro', { sensitivity: 'base' }));
	}, [groupParticipants, user?.id]);

	const PARTICIPANTS_PREVIEW = 5;
	const filteredGroupParticipants = useMemo(() => {
		const q = participantsFilter.trim().toLocaleLowerCase('ro');
		if (!q) return sortedGroupParticipants;
		return sortedGroupParticipants.filter((p) => `${p.name || ''} ${p.email || ''}`.toLocaleLowerCase('ro').includes(q));
	}, [sortedGroupParticipants, participantsFilter]);
	const visibleGroupParticipants = showAllParticipants || participantsFilter.trim()
		? filteredGroupParticipants
		: filteredGroupParticipants.slice(0, PARTICIPANTS_PREVIEW);

	const groupRoleLabel = (p) => {
		if (p.is_owner || p.group_role === 'owner') return 'Proprietar';
		if (p.is_group_admin || p.group_role === 'admin') return 'Admin grup';
		return 'Membru';
	};

	const handleSaveGroupName = async () => {
		if (!selectedConversation?.id) return;
		const name = groupRenameDraft.trim();
		if (!name) {
			showToast('Introdu un nume pentru grup.', 'error');
			return;
		}
		setUpdatingParticipants(true);
		try {
			const res = await messagesService.updateGroupConversation(selectedConversation.id, name);
			const newName = res?.data?.name ?? name;
			setConversations((prev) => prev.map((c) => (c.id === selectedConversation.id ? { ...c, name: newName } : c)));
			setSelectedConversation((prev) => (prev ? { ...prev, name: newName } : prev));
			setGroupRenameDraft(newName);
			showToast('Numele grupului a fost actualizat.', 'success');
		} catch (err) {
			logger.error('Error renaming group:', err);
			showToast(err?.response?.data?.message || 'Nu s-a putut redenumi grupul', 'error');
		} finally {
			setUpdatingParticipants(false);
		}
	};

	const handleLeaveGroup = async () => {
		if (!selectedConversation?.id) return;
		setLeavingGroup(true);
		try {
			await messagesService.leaveGroup(selectedConversation.id);
			const leftId = selectedConversation.id;
			setShowLeaveGroupConfirm(false);
			setShowParticipantsModal(false);
			setConversations((prev) => prev.filter((c) => c.id !== leftId));
			setAllConversations((prev) => prev.filter((c) => c.id !== leftId));
			setSelectedConversation((prev) => (prev?.id === leftId ? null : prev));
			showToast('Ai părăsit grupul.', 'success');
		} catch (err) {
			logger.error('Error leaving group:', err);
			showToast(err?.response?.data?.message || 'Nu ai putut părăsi grupul', 'error');
		} finally {
			setLeavingGroup(false);
		}
	};

	const handleDeleteConversation = async () => {
		if (!selectedConversation?.id) return;
		setDeletingConversation(true);
		try {
			const removedId = selectedConversation.id;
			await messagesService.deleteConversation(removedId);
			setShowDeleteConversationConfirm(false);
			setShowParticipantsModal(false);
			setConversations((prev) => prev.filter((c) => c.id !== removedId));
			setAllConversations((prev) => prev.filter((c) => c.id !== removedId));
			setSelectedConversation((prev) => (prev?.id === removedId ? null : prev));
			draftsRef.current.delete(removedId);
			showToast(selectedConversation?.is_group ? 'Grupul a fost șters.' : 'Conversația a fost ștearsă pentru tine.', 'success');
		} catch (err) {
			logger.error('Error deleting conversation:', err);
			showToast(err?.response?.data?.message || 'Nu s-a putut șterge conversația', 'error');
		} finally {
			setDeletingConversation(false);
		}
	};

	const handleSetParticipantRole = async (targetUserId, groupRole) => {
		if (!selectedConversation?.id) return;
		setUpdatingParticipants(true);
		try {
			const res = await messagesService.setParticipantGroupRole(selectedConversation.id, targetUserId, groupRole);
			const updatedParticipants = Array.isArray(res?.data) ? res.data : [];
			setGroupParticipants(updatedParticipants);
			setConversations((prev) => prev.map((conv) => (conv.id === selectedConversation.id ? {
				...conv,
				participants: updatedParticipants.filter((p) => p.id !== user.id),
			} : conv)));
			setSelectedConversation((prev) => (prev ? {
				...prev,
				participants: updatedParticipants.filter((p) => p.id !== user.id),
			} : prev));
			showToast('Rol actualizat.', 'success');
		} catch (err) {
			logger.error('Error updating participant role:', err);
			showToast(err?.response?.data?.message || 'Nu s-a putut actualiza rolul', 'error');
		} finally {
			setUpdatingParticipants(false);
		}
	};

	const handleParticipantsSearch = async (query) => {
		setParticipantsSearch(query);
		if (!query.trim()) {
			setParticipantsSearchResults([]);
			return;
		}
		try {
			const users = await messagesService.getAvailableUsers(query);
			const existingIds = new Set(groupParticipants.map((p) => p.id));
			const filtered = (Array.isArray(users) ? users : []).filter((u) => !existingIds.has(u.id));
			setParticipantsSearchResults(filtered);
		} catch (err) {
			logger.error('Error searching users for group:', err);
			setParticipantsSearchResults([]);
		}
	};

	const syncGroupParticipants = (updatedParticipants) => {
		setGroupParticipants(updatedParticipants);
		setConversations((prev) => prev.map((conv) => conv.id === selectedConversation.id ? {
			...conv,
			participants: updatedParticipants.filter((p) => p.id !== user.id),
		} : conv));
		setSelectedConversation((prev) => prev ? {
			...prev,
			participants: updatedParticipants.filter((p) => p.id !== user.id),
		} : prev);
	};

	const handleAddManyToGroup = async ({ userIds = [], teamIds = [], includeEveryone: addEveryone = false, emptyMessage }) => {
		if (!selectedConversation?.id) return;
		setUpdatingParticipants(true);
		try {
			const before = groupParticipants.length;
			const res = await messagesService.addParticipants(selectedConversation.id, userIds, {
				teamIds,
				includeEveryone: addEveryone,
			});
			const updatedParticipants = Array.isArray(res?.data) ? res.data : [];
			const addedIds = new Set(updatedParticipants.map((person) => person.id));
			syncGroupParticipants(updatedParticipants);
			setParticipantsSearchResults((prev) => prev.filter((person) => !addedIds.has(person.id)));
			const added = Math.max(0, updatedParticipants.length - before);
			showToast(
				added > 0
					? (added === 1 ? 'Participant adăugat' : `${added} persoane adăugate.`)
					: (emptyMessage || 'Nimeni nou de adăugat. Toți sunt deja în grup.'),
				'success',
			);
		} catch (err) {
			logger.error('Error adding participants:', err);
			showToast(err?.response?.data?.message || 'Nu s-au putut adăuga participanții', 'error');
		} finally {
			setUpdatingParticipants(false);
		}
	};

	const handleAddParticipantToGroup = (userId) => handleAddManyToGroup({ userIds: [userId] });

	const handleAddTeamToGroup = (team) => handleAddManyToGroup({
		teamIds: [team.id],
		emptyMessage: `Toți membrii din „${team.name}” sunt deja în grup.`,
	});

	const handleAddEveryoneToGroup = () => handleAddManyToGroup({
		includeEveryone: true,
		emptyMessage: 'Toți utilizatorii activi sunt deja în grup.',
	});

	const handleRemoveParticipantFromGroup = async (targetUserId) => {
		if (!selectedConversation?.id) return;
		setUpdatingParticipants(true);
		try {
			const res = await messagesService.removeParticipant(selectedConversation.id, targetUserId);
			const updatedParticipants = Array.isArray(res?.data) ? res.data : [];
			setGroupParticipants(updatedParticipants);
			setConversations((prev) => prev.map((conv) => conv.id === selectedConversation.id ? {
				...conv,
				participants: updatedParticipants.filter((p) => p.id !== user.id),
			} : conv));
			setSelectedConversation((prev) => prev ? {
				...prev,
				participants: updatedParticipants.filter((p) => p.id !== user.id),
			} : prev);
			setParticipantToRemove(null);
			showToast('Participant eliminat', 'success');
		} catch (err) {
			logger.error('Error removing participant:', err);
			showToast(err?.response?.data?.message || 'Nu s-a putut elimina participantul', 'error');
		} finally {
			setUpdatingParticipants(false);
		}
	};

	// Filter conversations based on search query
	const filteredConversations = searchQuery.trim()
		? conversations.filter(conv => {
			const title = getConversationTitle(conv).toLowerCase();
			const preview = getConversationPreviewText(conv).toLowerCase();
			return title.includes(searchQuery.toLowerCase()) || preview.includes(searchQuery.toLowerCase());
		})
		: conversations;

	if (loading && !loadError) {
		return (
			<div className="messages-page">
				<div className="lms-dashboard-loading">
					<div className="lms-spinner"></div>
					<p>Se încarcă mesageria...</p>
				</div>
			</div>
		);
	}

	if (loadError) {
		return (
			<div className="messages-page">
				<div className="messages-page-error">
					<div className="messages-page-error-icon" aria-hidden>
						<WarningCircle size={24} weight="duotone" />
					</div>
					<h2 className="messages-page-error-title">Nu s-au putut încărca conversațiile</h2>
					<p className="messages-page-error-message">{loadError}</p>
					<button
						type="button"
						className="lms-btn-primary"
						onClick={() => fetchConversations()}
						aria-label="Încearcă din nou"
					>
						Încearcă din nou
					</button>
				</div>
			</div>
		);
	}

	return (
		<div className={`messages-page${isMobile && selectedConversation ? ' messages-page--thread' : ''}`}>
			<div className="messages-container">
				{/* Conversations Sidebar - Hidden on mobile when conversation is selected */}
				<div className={`messages-sidebar ${isMobile && selectedConversation ? 'mobile-hidden' : ''}`}>
					<div className="messages-sidebar-header">
						<h2 className="messages-title">Mesagerie</h2>
						<button 
							className="messages-new-conversation-btn" 
							title="Conversație nouă"
							aria-label="Conversație nouă"
							onClick={() => setShowNewConversationModal(true)}
						>
							<Plus size={18} weight="bold" aria-hidden />
						</button>
					</div>

					<div className="messages-search">
						<input
							type="text"
							placeholder="Caută conversații..."
							aria-label="Caută conversații"
							className="messages-search-input"
							value={searchQuery}
							onChange={(e) => handleSearch(e.target.value)}
							onKeyDown={(e) => {
								if (e.key === 'Enter') {
									e.preventDefault();
									e.stopPropagation();
								}
							}}
						/>
					</div>

					<div className="messages-conversations-list">
						{filteredConversations.length === 0 && !loading ? (
							<EmptyState
								icon={<ChatCircleText size={30} weight="bold" />}
								title={searchQuery ? 'Nu s-au găsit conversații' : 'Nu există conversații'}
								text={searchQuery ? 'Încearcă alt nume.' : 'Apasă pe + ca să începi o conversație.'}
							/>
						) : (
							filteredConversations.map((conversation) => {
							const isActive = selectedConversation?.id === conversation.id;
							const unreadCount = getConversationUnreadCount(conversation);
							const openConversation = () => {
								applyConversationReadLocally(conversation.id);
								setSelectedConversation({
									...conversation,
									unreadCount: 0,
								});
							};
							return (
							<div
								key={conversation.id}
								className={`messages-conversation-item${isActive ? ' active' : ''}${unreadCount > 0 ? ' unread' : ''}`}
								role="button"
								tabIndex={0}
								aria-current={isActive ? 'true' : undefined}
								onClick={openConversation}
								onKeyDown={(event) => {
									if (event.key === 'Enter' || event.key === ' ') {
										event.preventDefault();
										openConversation();
									}
								}}
							>
								<div className="messages-conversation-avatar" aria-hidden="true">
									{!conversation.is_group && conversation.participant?.avatar ? (
										<img src={toImageUrl(conversation.participant.avatar) || conversation.participant.avatar} alt="" loading="lazy" decoding="async" />
									) : (
										<span>{getConversationAvatarText(conversation)}</span>
									)}
								</div>
								<div className="messages-conversation-content">
									<div className="messages-conversation-header">
										<span className="messages-conversation-name">
											{getConversationTitle(conversation)}
										</span>
										<span className="messages-conversation-time">
											{conversation.lastMessage?.created_at
												? formatTime(conversation.lastMessage.created_at)
												: conversation.updated_at
													? formatTime(conversation.updated_at)
													: 'Recentă'}
										</span>
									</div>
									<div className="messages-conversation-preview">
										<span className="messages-conversation-text">
											{conversation.lastMessage?.content || 'Fără mesaje'}
										</span>
										{unreadCount > 0 ? (
											<span className="messages-unread-badge">
												{unreadCount > 99 ? '99+' : unreadCount}
											</span>
										) : null}
									</div>
								</div>
							</div>
							);
						})
						)}
					</div>
				</div>

				{/* Messages Area - Hidden on mobile when no conversation is selected */}
				<div className={`messages-main ${isMobile && !selectedConversation ? 'mobile-hidden' : ''}`}>
					{selectedConversation ? (
						<>
							{/* Chat Header */}
							<div className="messages-chat-header">
								{isMobile && (
									<button 
										className="messages-chat-back-btn"
										onClick={() => setSelectedConversation(null)}
										title="Înapoi la conversații"
										aria-label="Înapoi la conversații"
									>
										<ArrowLeft size={24} weight="bold" aria-hidden />
									</button>
								)}
								<div
									className={`messages-chat-header-info${selectedConversation.is_group ? ' messages-chat-header-info--clickable' : ''}`}
									{...(selectedConversation.is_group ? {
										role: 'button',
										tabIndex: 0,
										title: 'Vezi participanții grupului',
										onClick: openParticipantsModal,
										onKeyDown: (e) => {
											if (e.key === 'Enter' || e.key === ' ') {
												e.preventDefault();
												openParticipantsModal();
											}
										},
									} : {})}
								>
									<div className="messages-chat-avatar">
										{!selectedConversation.is_group && selectedConversation.participant?.avatar ? (
											<img src={toImageUrl(selectedConversation.participant.avatar) || selectedConversation.participant.avatar} alt={getConversationTitle(selectedConversation)} loading="lazy" decoding="async" />
										) : (
											<span>{getConversationAvatarText(selectedConversation)}</span>
										)}
									</div>
									<div>
										<h3 className="messages-chat-name">{getConversationTitle(selectedConversation)}</h3>
										<p className="messages-chat-role">
											{getConversationSubtitle(selectedConversation)}
										</p>
									</div>
								</div>
								{selectedConversation.is_group && (
									<button
										type="button"
										className="messages-chat-actions-btn messages-chat-members-btn"
										title="Participanți"
										aria-label="Participanți grup"
										onClick={openParticipantsModal}
									>
										<UsersThree size={20} weight="bold" aria-hidden />
									</button>
								)}
								<button
									type="button"
									className="messages-chat-actions-btn va-btn-delete va-btn-danger"
									title={selectedConversation?.is_group ? 'Șterge grupul' : 'Șterge conversația'}
									aria-label={selectedConversation?.is_group ? 'Șterge grupul' : 'Șterge conversația'}
									onClick={() => setShowDeleteConversationConfirm(true)}
								>
									<Trash size={18} weight="bold" aria-hidden />
								</button>
							</div>

							{/* Messages List */}
							<div
								ref={messagesContainerRef}
								className="messages-chat-messages"
								onScroll={handleMessagesScroll}
							>
								{messages.length > 0 ? (
									messages.map((message, index) => {
										const isOwn = message.sender_id === user?.id;
										const isLastOwn = isOwn && !messages.slice(index + 1).some((m) => m.sender_id === user?.id);
										const receipt = message.receipt;
										const seenCount = receipt?.seen_count ?? 0;
										const seenByAll = seenCount > 0 && seenCount >= (receipt?.recipients_count ?? 1);
										const statusText = isOwn ? receiptLabel(receipt, Boolean(selectedConversation?.is_group)) : '';
										// În grupuri: numele autorului deasupra primului mesaj dintr-un șir (ca pe Viber)
										const showSenderColumn = !isOwn && Boolean(selectedConversation?.is_group);
										const startsRun = showSenderColumn && (index === 0 || messages[index - 1].sender_id !== message.sender_id);
										const senderName = message.sender_name || message.sender?.name || 'Utilizator';
										const isEditing = isOwn && editingMessageId === message.id;
										const canEdit = isOwn && !message.pending && !isEditing;
										return (
											<div
												key={message.id}
												className={`messages-message ${isOwn ? 'own' : 'other'}${isEditing ? ' editing' : ''}${startsRun ? ' starts-run' : ''}`}
											>
												{showSenderColumn && (
													startsRun ? (
														<span className={`messages-message-avatar messages-sender--${senderColorIndex(message.sender_id)}`} aria-hidden>
															{getInitials(senderName)}
														</span>
													) : (
														<span className="messages-message-avatar-spacer" aria-hidden />
													)
												)}
												{canEdit && (
													<button
														type="button"
														className="messages-message-edit-btn"
														onClick={() => startEditingMessage(message)}
														aria-label="Editează mesajul"
														title="Editează mesajul"
													>
														<PencilSimple size={18} weight="bold" aria-hidden />
													</button>
												)}
												<div className="messages-message-content">
													{startsRun && (
														<div className={`messages-message-sender messages-sender--${senderColorIndex(message.sender_id)}`}>
															{senderName}
														</div>
													)}
													{isEditing ? (
														<form
															className="messages-message-edit-form"
															onSubmit={(e) => {
																e.preventDefault();
																handleSaveEditedMessage(message);
															}}
														>
															<ChatMessageEditor
																ref={editEditorRef}
																className="messages-message-edit-editor"
																initialHtml={messageToEditorHtml(message.content, message.format)}
																ariaLabel="Modifică mesajul"
																disabled={savingEdit}
																autoFocus
																onSubmit={() => handleSaveEditedMessage(message)}
																onCancel={cancelEditingMessage}
																onEmptyChange={setEditEmpty}
															/>
															<div className="messages-message-edit-actions">
																<button
																	type="button"
																	className="lms-btn-secondary"
																	onClick={cancelEditingMessage}
																	disabled={savingEdit}
																>
																	Anulează
																</button>
																<button
																	type="submit"
																	className="lms-btn-primary"
																	disabled={editEmpty || savingEdit}
																>
																	{savingEdit ? 'Se salvează…' : 'Salvează'}
																</button>
															</div>
														</form>
													) : (
														<MessageBody content={message.content} format={message.format} />
													)}
													<span className="messages-message-time">
														{message.created_at 
															? formatTime(message.created_at)
															: 'Acum'}
														{message.edited_at && (
															<span
																className="messages-message-edited"
																title={`Editat ${new Date(message.edited_at).toLocaleString('ro-RO')}`}
															>
																{' · editat'}
															</span>
														)}
														{isOwn && (message.pending ? (
															<span className="messages-message-status is-pending" title="Se trimite…" aria-label="Se trimite">
																<Clock size={14} weight="bold" aria-hidden />
															</span>
														) : (
															<button
																type="button"
																className={`messages-message-status${seenCount > 0 ? ' is-seen' : ''}${seenByAll ? ' is-seen-all' : ''}`}
																onClick={() => openMessageInfo(message)}
																aria-label={`${statusText}. Vezi cine a văzut mesajul`}
																title={statusText}
															>
																{seenCount > 0
																	? <Checks size={15} weight="bold" aria-hidden />
																	: <Check size={15} weight="bold" aria-hidden />}
																{isLastOwn && <span className="messages-message-status-text">{statusText}</span>}
															</button>
														))}
													</span>
												</div>
											</div>
										);
									})
								) : (
									<div className="lms-empty-state" style={{ padding: 'var(--space-8)' }}>
										<div className="lms-empty-icon">
											<ChatCircleText size={28} weight="duotone" aria-hidden />
										</div>
										<div className="lms-empty-title">Nu există mesaje</div>
										<div className="lms-empty-description">Începe conversația trimitând primul mesaj</div>
									</div>
								)}
								<div ref={messagesEndRef} />
							</div>

							{/* Message Input */}
							<form className="messages-chat-input-form" onSubmit={handleSendMessage}>
								<ChatMessageEditor
									key={selectedConversation.id}
									ref={composerRef}
									className="messages-chat-composer"
									initialHtml={draftsRef.current.get(selectedConversation.id) || ''}
									placeholder="Scrie un mesaj..."
									ariaLabel="Scrie un mesaj"
									onSubmit={handleSendMessage}
									onEmptyChange={setComposerEmpty}
									onHtmlChange={(html) => {
										if (html) draftsRef.current.set(selectedConversation.id, html);
										else draftsRef.current.delete(selectedConversation.id);
									}}
								/>
								<button
									type="submit"
									className="messages-chat-send-btn"
									aria-label={sending ? 'Se trimite mesajul' : 'Trimite mesajul'}
									disabled={composerEmpty || sending}
								>
									{sending ? <CircleNotch size={16} weight="bold" aria-hidden /> : <PaperPlaneTilt size={16} weight="fill" aria-hidden />}
								</button>
							</form>
						</>
					) : (
						<div className="lms-empty-state">
							<div className="lms-empty-icon">
								<ChatCircleText size={28} weight="duotone" aria-hidden />
							</div>
							<div className="lms-empty-title">Selectează o conversație</div>
							<div className="lms-empty-description">Selectează o conversație din listă pentru a începe să trimiți mesaje</div>
						</div>
					)}
				</div>
			</div>

			<Modal
				isOpen={showNewConversationModal}
				onClose={() => !creatingConversation && closeNewConversation()}
				ariaLabelledby="messages-new-conversation-title"
				closeOnEscape
				className="messages-modal-overlay messages-new-conversation-overlay"
				contentClassName="messages-conversation-dialog"
				unstyledContent
			>
				<form className="messages-modal messages-new-conversation" onSubmit={handleNewConversation}>
					<div className="messages-modal-header">
						<h3 id="messages-new-conversation-title">Conversație nouă</h3>
						<button
							type="button"
							className="messages-modal-close va-close-btn"
							onClick={closeNewConversation}
							disabled={creatingConversation}
							aria-label="Închide"
						>
							<X size={18} weight="bold" aria-hidden />
						</button>
					</div>
					<div className="messages-modal-body">
						<div className="messages-conversation-modes" role="group" aria-label="Tip conversație">
							{[
								{ id: 'direct', label: 'Direct' },
								{ id: 'group', label: 'Grup' },
							].map(({ id, label }) => (
								<button
									key={id}
									type="button"
									className={newConversationType === id ? 'lms-btn-primary' : 'lms-btn-secondary'}
									aria-pressed={newConversationType === id}
									disabled={creatingConversation}
									onClick={() => {
										if (id === newConversationType) return;
										setNewConversationType(id);
										setPickedUsers([]);
										setPickedTeamIds([]);
										setIncludeEveryone(false);
										setNewGroupName('');
									}}
								>
									{label}
								</button>
							))}
						</div>
						{isNewGroup && (
							<input
								type="text"
								placeholder="Nume grup (opțional)"
								aria-label="Nume grup (opțional)"
								className="messages-modal-input messages-group-name-input"
								value={newGroupName}
								maxLength={120}
								disabled={creatingConversation}
								onChange={(e) => setNewGroupName(e.target.value)}
							/>
						)}
						{isNewGroup && canBulkAdd && (
							<AudienceQuickAdd
								audience={audience}
								loading={audienceLoading}
								disabled={creatingConversation}
								everyoneActive={includeEveryone}
								selectedTeamIds={pickedTeamIds}
								onEveryone={() => {
									setIncludeEveryone((current) => !current);
									setPickedTeamIds([]);
								}}
								onTeam={(team) => {
									setPickedTeamIds((current) => (
										current.some((id) => String(id) === String(team.id))
											? current.filter((id) => String(id) !== String(team.id))
											: [...current, team.id]
									));
								}}
							/>
						)}
						<input
							type="search"
							placeholder="Nume sau email"
							aria-label={isNewGroup ? 'Caută participanți după nume sau email' : 'Caută utilizator după nume sau email'}
							aria-describedby={isNewGroup ? 'messages-group-selection-status' : undefined}
							className="messages-modal-input"
							value={newConversationSearch}
							disabled={creatingConversation}
							onChange={(e) => handleSearchUsers(e.target.value)}
							data-modal-initial-focus
						/>
						{isNewGroup && (
							<p id="messages-group-selection-status" className="messages-picker-status" role="status">
								{includeEveryone
									? (inviteeCount < MIN_GROUP_INVITEES
										? 'Nu sunt destui utilizatori activi pentru un grup.'
										: `Grup cu toți utilizatorii activi (${inviteeCount}).`)
									: inviteeCount === 0
										? (canBulkAdd
											? 'Alege persoane, o echipă sau pe toți.'
											: 'Alege cel puțin două persoane pentru grup.')
										: inviteeCount < MIN_GROUP_INVITEES
											? 'Mai alege o persoană pentru a crea grupul.'
											: `${inviteeCount} persoane selectate.`}
							</p>
						)}
						{availableUsers.length > 0 && (
							<div className="messages-users-list" role="group" aria-label="Rezultatele căutării">
								{availableUsers.map((person) => {
									const selected = pickedUsers.some(({ id }) => String(id) === String(person.id));
									return (
										<button
											type="button"
											key={person.id}
											className={`messages-user-item${selected ? ' selected' : ''}`}
											aria-label={`${person.name}, ${person.email}`}
											aria-pressed={selected}
											disabled={creatingConversation}
											onClick={() => handleSelectUser(person)}
										>
											<span className="messages-user-avatar" aria-hidden="true">
												{person.avatar ? (
													<img src={toImageUrl(person.avatar) || person.avatar} alt="" loading="lazy" decoding="async" />
												) : getInitials(person.name)}
											</span>
											<span className="messages-user-info">
												<span className="messages-user-name">{person.name}</span>
												<span className="messages-user-email">{person.email}</span>
												{person.role && (
													<span className="messages-user-role">
														{person.role === 'admin' ? 'Administrator' :
															person.role === 'instructor' ? 'Instructor' : 'Utilizator'}
													</span>
												)}
											</span>
											{selected && (
												<span className="messages-user-check">
													<Check size={14} weight="bold" aria-hidden />
												</span>
											)}
										</button>
									);
								})}
							</div>
						)}
						{(loadingUsers || (newConversationSearch.trim() && availableUsers.length === 0)) && (
							<p className="messages-picker-status" role="status">
								{loadingUsers ? 'Se caută…' : 'Nu s-au găsit utilizatori.'}
							</p>
						)}
						{pickedUsers.length > 0 && (
							<div className="messages-picked-users" role="group" aria-label={isNewGroup ? 'Participanți selectați' : 'Utilizator selectat'}>
								{pickedUsers.map((person) => (
									<button
										type="button"
										key={person.id}
										className="messages-picked-user"
										disabled={creatingConversation}
										onClick={() => setPickedUsers((previous) => previous.filter(({ id }) => id !== person.id))}
										aria-label={`Elimină ${person.name}`}
									>
										<span>{person.name}</span>
										<X size={14} weight="bold" aria-hidden />
									</button>
								))}
							</div>
						)}
					</div>
					<div className="messages-modal-footer">
						<button type="button" className="lms-btn-secondary" onClick={closeNewConversation} disabled={creatingConversation}>
							Anulează
						</button>
						<button type="submit" className="lms-btn-primary" disabled={creatingConversation || !canCreateConversation}>
							{creatingConversation ? 'Se creează…' : 'Creează'}
						</button>
					</div>
				</form>
			</Modal>

			<Modal
				isOpen={showParticipantsModal && Boolean(selectedConversation?.is_group)}
				onClose={closeParticipantsModal}
				ariaLabelledby="messages-group-info-title"
				closeOnEscape
				className="messages-modal-overlay"
				contentClassName="messages-conversation-dialog"
				unstyledContent
			>
				<div className="messages-modal messages-group-info">
					<div className="messages-modal-header">
						<h3 id="messages-group-info-title">Info grup</h3>
						<button
							type="button"
							className="messages-modal-close va-close-btn"
							onClick={closeParticipantsModal}
							aria-label="Închide"
						>
							<X size={18} weight="bold" aria-hidden />
						</button>
					</div>
					<div className="messages-modal-body">
						{groupModalPermissions.canManageGroup && (
							<div className="messages-group-rename-block">
								<div className="messages-group-participants-title">Numele grupului</div>
								<div className="messages-group-rename-row">
									<input
										type="text"
										className="messages-modal-input"
										value={groupRenameDraft}
										onChange={(e) => setGroupRenameDraft(e.target.value)}
										maxLength={120}
										aria-label="Numele grupului"
									/>
									<button
										type="button"
										className="va-btn-save lms-btn-primary"
										disabled={updatingParticipants}
										onClick={handleSaveGroupName}
									>
										Salvează
									</button>
								</div>
							</div>
						)}

						<div className="messages-group-participants-section">
							<div className="messages-group-members-head">
								<div className="messages-group-participants-title messages-group-members-count">
									Participanți{groupParticipants.length ? ` (${groupParticipants.length})` : ''}
								</div>
							</div>

							{groupModalPermissions.canManageGroup && (
								<button
									type="button"
									className={`messages-group-add-toggle${showAddParticipants ? ' is-open' : ''}`}
									aria-expanded={showAddParticipants}
									onClick={() => {
										setShowAddParticipants((open) => !open);
										setParticipantsSearch('');
										setParticipantsSearchResults([]);
									}}
								>
									<span className="messages-group-add-icon"><UserPlus size={18} weight="bold" aria-hidden /></span>
									Adaugă participanți
								</button>
							)}

							{groupModalPermissions.canManageGroup && showAddParticipants && (
								<div className="messages-group-add-panel">
									<input
										type="search"
										placeholder="Caută după nume sau email…"
										className="messages-modal-input"
										value={participantsSearch}
										onChange={(e) => handleParticipantsSearch(e.target.value)}
										aria-label="Caută persoane de adăugat"
										autoFocus
									/>
									{participantsSearch.trim() && participantsSearchResults.length === 0 && (
										<div className="messages-group-participants-empty">Nicio persoană nouă găsită.</div>
									)}
									{participantsSearchResults.length > 0 && (
										<ul className="messages-group-member-list">
											{participantsSearchResults.map((p) => (
												<li key={p.id} className="messages-group-member">
													<span className="messages-user-avatar">
														{p.avatar ? <img src={toImageUrl(p.avatar) || p.avatar} alt="" loading="lazy" decoding="async" /> : <span>{getInitials(p.name || '?')}</span>}
													</span>
													<span className="messages-group-member-info">
														<span className="messages-group-member-name">{p.name}</span>
														<span className="messages-group-member-email">{p.email}</span>
													</span>
													<button
														type="button"
														className="lms-btn-primary lms-btn-sm messages-group-member-add"
														disabled={updatingParticipants}
														onClick={() => handleAddParticipantToGroup(p.id)}
														aria-label={`Adaugă pe ${p.name}`}
													>
														Adaugă
													</button>
												</li>
											))}
										</ul>
									)}
									{canBulkAdd && (
										<AudienceQuickAdd
											audience={audience}
											loading={audienceLoading}
											disabled={updatingParticipants}
											onEveryone={() => setShowAddEveryoneConfirm(true)}
											onTeam={handleAddTeamToGroup}
										/>
									)}
								</div>
							)}

							{groupParticipants.length > 8 && (showAllParticipants || participantsFilter) && (
								<input
									type="search"
									placeholder="Caută în grup…"
									className="messages-modal-input messages-group-filter"
									value={participantsFilter}
									onChange={(e) => setParticipantsFilter(e.target.value)}
									aria-label="Caută în participanții grupului"
								/>
							)}

							{loadingParticipants ? (
								<div className="messages-group-participants-empty" role="status">
									<CircleNotch size={16} weight="bold" className="messages-info-spinner" aria-hidden /> Se încarcă participanții…
								</div>
							) : participantsLoadError ? (
								<div className="messages-group-participants-empty messages-info-state--error" role="alert">
									{participantsLoadError}{' '}
									<button type="button" className="lms-btn-secondary lms-btn-sm" onClick={() => loadGroupParticipants(selectedConversation.id)}>
										Reîncearcă
									</button>
								</div>
							) : filteredGroupParticipants.length === 0 ? (
								<div className="messages-group-participants-empty">
									{participantsFilter.trim() ? 'Nimeni nu se potrivește căutării.' : 'Nu există participanți.'}
								</div>
							) : (
								<ul className="messages-group-member-list">
									{visibleGroupParticipants.map((p) => {
										const isMe = p.id === user?.id;
										const isOwnerRow = Boolean(p.is_owner || p.group_role === 'owner');
										const isAdminRow = Boolean(p.is_group_admin || p.group_role === 'admin');
										const showRemove = groupModalPermissions.canManageGroup && !isOwnerRow && !isMe;
										const showRoleActions = groupModalPermissions.canManageRoles && !isOwnerRow && !isMe;
										const grKey = p.group_role || (p.is_owner ? 'owner' : (isAdminRow ? 'admin' : 'member'));

										return (
											<li key={p.id} className="messages-group-member">
												<span className="messages-user-avatar">
													{p.avatar ? <img src={toImageUrl(p.avatar) || p.avatar} alt="" loading="lazy" decoding="async" /> : <span>{getInitials(p.name || '?')}</span>}
												</span>
												<span className="messages-group-member-info">
													<span className="messages-group-member-name">
														{isMe ? `${p.name} (tu)` : p.name}
													</span>
													<span className="messages-group-member-email">{p.email}</span>
													{showRoleActions && (
														<button
															type="button"
															className="messages-group-member-role-link"
															disabled={updatingParticipants}
															onClick={() => handleSetParticipantRole(p.id, isAdminRow ? 'member' : 'admin')}
														>
															{isAdminRow ? 'Fă membru' : 'Fă admin'}
														</button>
													)}
												</span>
												{grKey !== 'member' && (
													<span className={`messages-group-role-badge messages-group-role-badge--${grKey}`}>
														{groupRoleLabel(p)}
													</span>
												)}
												{showRemove && (
													<span className="messages-group-member-actions">
														{showRemove && (
															<button
																type="button"
																className="messages-group-member-remove"
																disabled={updatingParticipants}
																onClick={() => setParticipantToRemove(p)}
																aria-label={`Elimină pe ${p.name} din grup`}
																title="Elimină din grup"
															>
																<UserMinus size={18} weight="bold" aria-hidden />
															</button>
														)}
													</span>
												)}
											</li>
										);
									})}
								</ul>
							)}

							{!loadingParticipants && !participantsFilter.trim() && filteredGroupParticipants.length > PARTICIPANTS_PREVIEW && (
								<button
									type="button"
									className="messages-group-show-all"
									aria-expanded={showAllParticipants}
									onClick={() => {
										setShowAllParticipants((open) => !open);
										setParticipantsFilter('');
									}}
								>
									{showAllParticipants ? 'Arată mai puțin' : `Vezi toți (${filteredGroupParticipants.length})`}
								</button>
							)}
						</div>

						{!groupModalPermissions.iAmOwner && groupParticipants.length > 0 && (
							<div className="messages-group-leave-row">
								<button
									type="button"
									className="messages-group-leave-btn"
									disabled={updatingParticipants || leavingGroup}
									onClick={() => setShowLeaveGroupConfirm(true)}
								>
									Părăsește grupul
								</button>
							</div>
						)}
					</div>
				</div>
			</Modal>
			<ConfirmModal
				open={Boolean(participantToRemove)}
				onClose={() => !updatingParticipants && setParticipantToRemove(null)}
				onConfirm={() => participantToRemove && handleRemoveParticipantFromGroup(participantToRemove.id)}
				title="Elimini participantul?"
				message={participantToRemove ? `${participantToRemove.name} nu va mai vedea mesajele din grup.` : ''}
				confirmLabel="Elimină"
				cancelLabel="Anulare"
				variant="danger"
				loading={updatingParticipants}
			/>

			<ConfirmModal
				open={showAddEveryoneConfirm}
				onClose={() => !updatingParticipants && setShowAddEveryoneConfirm(false)}
				onConfirm={() => {
					setShowAddEveryoneConfirm(false);
					handleAddEveryoneToGroup();
				}}
				title="Adaugi pe toți în grup?"
				message="Se adaugă toți utilizatorii activi care lipsesc din grup."
				confirmLabel="Adaugă pe toți"
				cancelLabel="Anulare"
				variant="primary"
				loading={updatingParticipants}
			/>
			<Modal
				isOpen={Boolean(infoMessage)}
				onClose={closeMessageInfo}
				ariaLabelledby="messages-info-title"
				closeOnEscape
				className="messages-modal-overlay"
				contentClassName="messages-conversation-dialog"
				unstyledContent
			>
				{infoMessage && (
					<div className="messages-modal messages-info">
						<div className="messages-modal-header">
							<h3 id="messages-info-title">Info mesaj</h3>
							<button type="button" className="messages-modal-close va-close-btn" onClick={closeMessageInfo} aria-label="Închide">
								<X size={18} weight="bold" aria-hidden />
							</button>
						</div>
						<div className="messages-modal-body">
							<div className="messages-info-preview">
								<MessageBody content={infoMessage.content} format={infoMessage.format} />
								<span className="messages-info-sent">Trimis {formatSeenTime(infoMessage.created_at)}</span>
							</div>
							{infoLoading ? (
								<div className="messages-info-state" role="status">
									<CircleNotch size={18} weight="bold" className="messages-info-spinner" aria-hidden /> Se încarcă…
								</div>
							) : infoError ? (
								<div className="messages-info-state messages-info-state--error" role="alert">
									<WarningCircle size={18} weight="bold" aria-hidden /> {infoError}
									<button type="button" className="lms-btn-secondary" onClick={() => openMessageInfo(infoMessage)}>Reîncearcă</button>
								</div>
							) : infoReads && (
								<>
									<div className="messages-info-section">
										<div className="messages-info-title">
											<Checks size={16} weight="bold" aria-hidden className="messages-info-title-icon is-seen" />
											Văzut{infoReads.is_group ? ` de ${infoReads.seen.length}` : ''}
										</div>
										{infoReads.seen.length === 0 ? (
											<div className="messages-info-empty">Nimeni nu l-a văzut încă.</div>
										) : (
											<ul className="messages-info-list">
												{infoReads.seen.map((p) => (
													<li key={p.id} className="messages-info-person">
														<span className="messages-user-avatar">
															{p.avatar ? <img src={toImageUrl(p.avatar) || p.avatar} alt="" loading="lazy" decoding="async" /> : <span>{getInitials(p.name || '?')}</span>}
														</span>
														<span className="messages-info-name">{p.name}</span>
														<span className="messages-info-time">{p.seen_at ? formatSeenTime(p.seen_at) : ''}</span>
													</li>
												))}
											</ul>
										)}
									</div>
									{infoReads.not_seen.length > 0 && (
										<div className="messages-info-section">
											<div className="messages-info-title">
												<Check size={16} weight="bold" aria-hidden className="messages-info-title-icon" />
												Încă nu l-a{infoReads.not_seen.length > 1 ? 'u' : ''} văzut{infoReads.is_group ? ` (${infoReads.not_seen.length})` : ''}
											</div>
											<ul className="messages-info-list">
												{infoReads.not_seen.map((p) => (
													<li key={p.id} className="messages-info-person">
														<span className="messages-user-avatar">
															{p.avatar ? <img src={toImageUrl(p.avatar) || p.avatar} alt="" loading="lazy" decoding="async" /> : <span>{getInitials(p.name || '?')}</span>}
														</span>
														<span className="messages-info-name">{p.name}</span>
													</li>
												))}
											</ul>
										</div>
									)}
								</>
							)}
						</div>
					</div>
				)}
			</Modal>
			<ConfirmModal
				open={showLeaveGroupConfirm}
				onClose={() => !leavingGroup && setShowLeaveGroupConfirm(false)}
				onConfirm={handleLeaveGroup}
				title="Părăsești grupul?"
				message="Nu vei mai primi mesaje din această conversație. Poți fi adăugat din nou de un administrator al grupului."
				confirmLabel="Părăsește"
				cancelLabel="Anulare"
				variant="danger"
				loading={leavingGroup}
			/>
			<ConfirmModal
				open={showDeleteConversationConfirm}
				onClose={() => !deletingConversation && setShowDeleteConversationConfirm(false)}
				onConfirm={handleDeleteConversation}
				title={selectedConversation?.is_group ? 'Ștergi grupul?' : 'Ștergi conversația?'}
				message={
					selectedConversation?.is_group
						? 'Această acțiune va șterge definitiv grupul și toate mesajele din el.'
						: 'Conversația și mesajele dispar doar pentru tine. Cealaltă persoană le păstrează. Dacă îți scrie din nou, conversația reapare doar cu mesajele noi.'
				}
				confirmLabel={selectedConversation?.is_group ? 'Șterge grupul' : 'Șterge conversația'}
				cancelLabel="Anulare"
				variant="danger"
				loading={deletingConversation}
			/>
		</div>
	);
};

export default MessagesPage;
