import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, Books, ChartBar, ChatCircle, Exam, MapTrifold, NotePencil, PencilSimple } from '@phosphor-icons/react';
import { useLocation } from 'react-router-dom';
import voltaLogo from '../../../assets/Volta Logo 2@300x 1.png';
import { openaiService } from '../../../services/openaiService';
import { adminService, guidesService } from '../../../services/api';

import { useToast } from '../../../contexts/ToastContextShared.js';
import { buildCourseCreationPromptFromBrief } from '../../../utils/voltAiPrompts';
import { conversationTargets, CREATE_ACTIONS, editActions } from '../../../utils/voltActions';
import { mapVoltTestQuestions, mergeTestEdit, testForPrompt } from '../../../utils/voltTestDraft';
import { notifyVoltContentChanged } from '../../../utils/voltContentRefresh';
import { applyVoltCoursePlan, VOLT_TEST_REFRESH_EVENT } from '../../../utils/voltCoursePlan';
import { describeVoltPageContext, getVoltPageContext } from '../../../utils/getVoltPageContext';
import {
	buildStructuredExcelRows,
	downloadStructuredExcel,
	statisticsExcelFilename,
} from '../../../utils/statisticsExcelExport';
import { isVoltEnabled, notifyVoltComingSoon } from '../../../utils/voltAvailability';
import { logger } from '../../../utils/logger';
import VoltCard from '../../ai/VoltCards';
import VoltComposer from '../../ai/VoltComposer';
import VoltMessage from '../../ai/VoltMessage';
import './AIChat.css';

const ICONS = { ask: ChatCircle, course: BookOpen, test: Exam, map: MapTrifold, report: ChartBar, guides: Books };

const DEFAULT_COURSE_SETTINGS = { level: 'incepator', modules: 2, lessons: 2 };

const extractJsonFromText = (text) => {
	if (!text || typeof text !== 'string') return null;

	const fencedMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
	const candidates = [fencedMatch?.[1], text.trim()].filter(Boolean);

	for (const candidate of candidates) {
		try {
			return JSON.parse(candidate);
		} catch {
			// Continue searching other candidates.
		}
	}

	const start = text.indexOf('{');
	const end = text.lastIndexOf('}');
	if (start !== -1 && end !== -1 && end > start) {
		try {
			return JSON.parse(text.slice(start, end + 1));
		} catch {
			return null;
		}
	}

	return null;
};

const getResponseTypeFromText = (text) => {
	const parsed = extractJsonFromText(text || '');
	return String(parsed?.response_type || parsed?.type || '').trim().toLowerCase();
};

const stripHtmlToText = (html) => {
	if (!html || typeof html !== 'string') {
		return '';
	}

	if (typeof document === 'undefined') {
		return html.replace(/<[^>]*>/g, ' ');
	}

	const wrapper = document.createElement('div');
	wrapper.innerHTML = html;
	return (wrapper.textContent || wrapper.innerText || '').replace(/\s+/g, ' ').trim();
};

const normalizeAttachmentText = (text) => {
	if (!text || typeof text !== 'string') {
		return '';
	}

	return text
		.replaceAll('\u0000', '')
		.replace(/\r\n/g, '\n')
		.replace(/\r/g, '\n')
		.replace(/[ \t]+\n/g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
};

const buildAttachmentNote = (documents) => {
	if (!Array.isArray(documents) || documents.length === 0) {
		return '';
	}

	const parts = documents
		.slice(0, 5)
		.map((doc, index) => {
			const label = doc?.name || doc?.file_name || `Document ${index + 1}`;
			const type = doc?.type || doc?.mime_type || 'document';
			const sizeKb = Number.isFinite(Number(doc?.size)) ? Math.max(1, Math.round(Number(doc?.size) / 1024)) : null;
			const content = normalizeAttachmentText(doc?.text || doc?.preview || '');
			if (!content) return '';
			const meta = [`tip: ${type}`];
			if (sizeKb) {
				meta.push(`dimensiune: ${sizeKb}KB`);
			}
			return [`[${label}] (${meta.join(', ')})`, content.slice(0, 4000)].join('\n');
		})
		.filter(Boolean);

	if (!parts.length) {
		return '';
	}

	return `\n\nDocumente atașate de administrator (folosește-le ca sursă principală; selectează informația utilă în funcție de temă, stil și dimensiunea documentelor):\n${parts.join('\n\n---\n\n')}`;
};

function looksLikeJson(text) {
	const trimmed = String(text || '').trimStart();
	return trimmed.startsWith('{') || trimmed.startsWith('```') || /"(modules|title|response_type|questions|operations)"\s*:/.test(trimmed);
}

function buildCourseBrief(text, settings) {
	const firstLine = text.split('\n')[0].trim();
	const topic = firstLine.length > 160 ? `${firstLine.slice(0, 160).trimEnd()}…` : firstLine;
	return {
		topic,
		course_title: '',
		description: text === topic ? '' : text,
		target_audience: '',
		level: settings.level,
		style: 'practic',
		modules_count: settings.modules,
		lessons_per_module: settings.lessons,
		lesson_size: 'detaliat',
		language: 'ro',
	};
}

/** Documentele conversației, cu textul citit din ele; serverul folosește câmpul `preview`. */
function documentPayload(documents) {
	if (!documents.length) return {};
	return { attachments: documents.map((doc) => ({ ...doc, preview: doc.text })) };
}

/** Mesajul pentru istoricul trimis lui Volt, cu ce se vede în card, ca să poată răspunde la întrebări despre el. */
function historyContent({ content, card }) {
	if (!card || card.state === 'replaced' || card.state === 'dismissed') return content;
	const detail = {
		test: () => testForPrompt(card),
		map: () => JSON.stringify({ name: card.name, description: card.description }),
		course: () => JSON.stringify({
			title: card.plan?.title,
			modules: (card.plan?.modules || []).map((module) => ({
				title: module.title,
				lessons: (module.lessons || []).map((lesson) => lesson.title),
			})),
		}),
		plan: () => card.plan.summary || '',
		report: () => JSON.stringify([card.headers, ...card.rows.slice(0, 20)]),
	}[card.type]();
	return `${content}\n\n${detail.slice(0, 4000)}`;
}

/** Serverul trimite uneori `{"error": "..."}` în corpul unui răspuns HTTP eșuat; arătăm doar acel text. */
function readableError(error) {
	const direct = error?.response?.data?.error || error?.response?.data?.message;
	if (direct) return direct;
	const message = String(error?.message || '');
	if (message.startsWith('HTTP error')) {
		const body = extractJsonFromText(message);
		return body?.error || body?.message || 'Volt nu a putut răspunde. Încearcă din nou.';
	}
	return message || 'A apărut o eroare. Încearcă din nou.';
}

const AICourseChat = ({ focusSignal = 0 }) => {
	const { showToast } = useToast();
	const location = useLocation();
	const pageContext = getVoltPageContext(location);
	const [messages, setMessages] = useState([]);
	const [input, setInput] = useState('');
	const [tool, setTool] = useState(null);
	const [courseSettings, setCourseSettings] = useState(DEFAULT_COURSE_SETTINGS);
	const [isGenerating, setIsGenerating] = useState(false);
	const [attachedDocuments, setAttachedDocuments] = useState([]);
	const [attachmentUploading, setAttachmentUploading] = useState(false);
	const [applyingIndex, setApplyingIndex] = useState(null);
	const [focusCount, setFocusCount] = useState(0);
	const threadRef = useRef(null);
	const followRef = useRef(true);
	const isHome = messages.length === 0;
	const isApplying = applyingIndex !== null;

	const targets = conversationTargets(messages);
	// cele care modifică ce e deschis sau ce ai creat stau primele: sunt cele mai probabile
	const actions = [...editActions(pageContext, targets), ...CREATE_ACTIONS];
	const action = actions.find((item) => item.id === tool) || null;

	const chooseAction = (id) => {
		setTool(id);
		setFocusCount((count) => count + 1);
	};

	const actionsRef = useRef(null);
	// fără acțiune aleasă caseta e blocată, deci focusul merge pe prima acțiune
	useEffect(() => {
		if (!focusSignal && !focusCount) return;
		if (!tool) actionsRef.current?.querySelector('button')?.focus();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [focusSignal, focusCount]);

	useEffect(() => {
		actionsRef.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	}, [tool]);

	useEffect(() => {
		const thread = threadRef.current;
		if (thread && followRef.current) thread.scrollTop = thread.scrollHeight;
	}, [messages]);

	const startNewConversation = () => {
		if (isGenerating || isApplying) return;
		setMessages([]);
		setInput('');
		setTool(null);
		setCourseSettings(DEFAULT_COURSE_SETTINGS);
		setAttachedDocuments([]);
		followRef.current = true;
		setFocusCount((count) => count + 1);
	};

	const readFiles = async (files) => {
		setAttachmentUploading(true);
		try {
			const processed = [];
			for (const file of files) {
				const lowerName = (file.name || '').toLowerCase();
				const mime = (file.type || '').toLowerCase();
				let text = '';
				let type = 'file';

				if (mime === 'application/pdf' || lowerName.endsWith('.pdf')) {
					type = 'pdf';
					const { extractPdfTextAsHtml } = await import('../../../utils/pdfTextExtractor');
					const html = await extractPdfTextAsHtml(file);
					text = stripHtmlToText(html);
				} else if (mime === 'text/plain' || lowerName.endsWith('.txt')) {
					type = 'txt';
					text = await file.text();
				} else {
					const extracted = await openaiService.extractDocumentContext(file);
					type = extracted?.type || type;
					text = extracted?.text || extracted?.preview || '';
				}

				const normalizedText = normalizeAttachmentText(text);
				processed.push({
					name: file.name,
					type,
					mime_type: file.type || null,
					size: file.size,
					text: normalizedText.slice(0, 12000),
					preview: normalizedText.slice(0, 800),
				});
			}

			setAttachedDocuments(prev => {
				const merged = [...prev];
				for (const item of processed) {
					const existingIndex = merged.findIndex(doc => doc.name === item.name);
					if (existingIndex >= 0) {
						merged[existingIndex] = item;
					} else {
						merged.push(item);
					}
				}
				return merged;
			});
		} catch (error) {
			console.error('Error reading attachment:', error);
			showToast('Nu am putut citi documentul. Încearcă un PDF/Word valid.', 'error');
		} finally {
			setAttachmentUploading(false);
		}
	};

	const replaceLastMessage = (patch) => {
		setMessages((prev) => [...prev.slice(0, -1), { role: 'assistant', ...patch }]);
	};
	const finishAssistantMessage = (content, extra = {}) => replaceLastMessage({ content, ...extra });
	const showStatus = (content) => replaceLastMessage({ content, status: true });

	const patchCard = (index, patch) => {
		setMessages((prev) => prev.map((message, i) => (i === index ? { ...message, card: { ...message.card, ...patch } } : message)));
	};

	/** Adaugă cererea în conversație și golește caseta. Întoarce istoricul și documentele pentru server. */
	const openTurn = (content, display, status, { useFiles = true } = {}) => {
		const files = useFiles ? attachedDocuments : [];
		const history = messages.map((message) => ({ role: message.role, content: historyContent(message) }));
		const documents = [...messages.flatMap((message) => message.files || []), ...files]
			.filter((doc, index, all) => all.findLastIndex((other) => other.name === doc.name) === index)
			.slice(-5);
		followRef.current = true;
		setMessages((prev) => [
			...prev,
			{ role: 'user', content, display, files },
			{ role: 'assistant', content: status, status: true },
		]);
		setInput('');
		if (useFiles) setAttachedDocuments([]);
		setIsGenerating(true);
		return { history, documents };
	};

	const saveTest = async (card) => {
		const payload = { title: card.title, description: card.description || '', questions: card.questions };
		if (card.id) {
			await adminService.updateTest(card.id, payload);
			window.dispatchEvent(new CustomEvent(VOLT_TEST_REFRESH_EVENT, { detail: { testId: Number(card.id) } }));
			return {};
		}
		const response = await adminService.createTest({ ...payload, type: 'final', status: 'draft' });
		return { id: (response?.test || response)?.id ?? null, created: true };
	};

	const saveMap = async (card) => {
		const payload = { name: card.name, description: card.description };
		const response = card.id
			? await adminService.updateCourseMap(card.id, payload)
			: await adminService.createCourseMap(payload);
		const id = card.id || response?.id || response?.data?.id || null;
		let attachFailed = false;
		if (card.course_ids.length && id) {
			try {
				await adminService.attachCoursesToMap(id, card.course_ids);
			} catch (error) {
				console.warn('Map saved but courses were not attached', error);
				attachFailed = true;
			}
		}
		return { id, attachFailed, ...(card.id ? {} : { created: true }) };
	};

	/** Salvează o ciornă din conversație. Rămâi în chat: cardul arată că e salvată și o poți modifica în continuare. */
	const applyCard = async (index) => {
		const { card } = messages[index];
		if (isApplying || isGenerating || card.state !== 'pending') return;
		setApplyingIndex(index);
		try {
			let patch = {};
			if (card.type === 'test') patch = await saveTest(card);
			else if (card.type === 'map') patch = await saveMap(card);
			else await applyVoltCoursePlan(card.id, card.plan);
			patchCard(index, { state: 'saved', ...patch });
			notifyVoltContentChanged();
		} catch (error) {
			console.error('Volt save error:', error);
			showToast(readableError(error), 'error');
		} finally {
			setApplyingIndex(null);
		}
	};

	const runAnswer = async (prompt) => {
		const { history, documents } = openTurn(prompt, prompt, 'Volt se gândește');
		let streamed = '';
		await openaiService.streamCourseGeneration(
			prompt,
			history,
			null,
			(chunk) => {
				if (!chunk) return;
				streamed += chunk;
				finishAssistantMessage(streamed);
			},
			null,
			{ type: 'tutor', mode: 'admin_tutor', ...documentPayload(documents) }
		);
		if (!streamed.trim()) {
			finishAssistantMessage('Nu am putut genera un răspuns. Încearcă să reformulezi.');
		}
	};

	const runTest = async (prompt, target = null) => {
		const { history, documents } = openTurn(prompt, prompt, target ? 'Citesc testul' : 'Scriu întrebările');
		// O ciornă nesalvată se modifică de aici; un test salvat se recitește, ca să nu pierdem schimbări făcute în builder.
		const pending = target?.card?.state === 'pending' ? target.card : null;
		const loaded = target && !pending ? await adminService.getTest(target.id) : null;
		const current = pending || (loaded ? { ...loaded, questions: loaded.questions || [] } : null);
		if (loaded?.question_source === 'bank') {
			finishAssistantMessage(`Testul „${loaded.title}” își ia întrebările dintr-o bancă de întrebări, deci nu le pot schimba de aici. Pot să fac un test nou.`);
			return;
		}
		if (loaded?.status === 'published' && loaded.courses?.length > 0) {
			finishAssistantMessage(`Testul „${loaded.title}” e publicat și legat de un curs, deci întrebările lui nu se mai pot schimba. Pot să fac un test nou.`);
			return;
		}
		const testPrompt = current
			? `${prompt}\n\nModifici testul de mai jos. Răspunde cu JSON-ul testului (title, description, questions) și câmpul "mode". Dacă cererea doar adaugă întrebări, "mode" este "add" și "questions" conține numai întrebările noi. Altfel "mode" este "replace" și "questions" conține lista completă, cu "id" păstrat la întrebările existente.\n\nTestul actual:\n${testForPrompt(current)}`
			: prompt;
		let streamed = '';
		await openaiService.streamTestGeneration(
			testPrompt,
			history,
			target ? null : targets.course?.id ?? pageContext.courseId,
			(chunk) => {
				if (!chunk) return;
				streamed += chunk;
				if (!looksLikeJson(streamed)) finishAssistantMessage(streamed);
				else showStatus('Scriu întrebările');
			},
			null,
			documentPayload(documents)
		);
		const parsed = extractJsonFromText(streamed);
		const merged = current ? mergeTestEdit(current.questions, parsed) : null;
		const questions = merged ? merged.questions : mapVoltTestQuestions(parsed?.questions);
		const title = String(parsed?.title || current?.title || '').trim();
		if (!parsed || !title || questions.length === 0) {
			finishAssistantMessage(
				streamed.trim() && !looksLikeJson(streamed)
					? streamed.trim()
					: 'Nu am putut pregăti un test valid. Adaugă mai multe detalii.'
			);
			return;
		}
		if (pending) patchCard(target.index, { state: 'replaced' });
		finishAssistantMessage(
			current
				? 'Am pregătit modificările. Verifică testul și salvează-l dacă e în regulă.'
				: 'Am pregătit testul. Apasă pe o întrebare ca să vezi răspunsurile, apoi salvează-l.',
			{
				card: {
					type: 'test',
					state: 'pending',
					id: pending ? pending.id : target?.id ?? null,
					title,
					description: parsed.description ?? current?.description ?? '',
					questions,
					previousCount: pending ? pending.previousCount : loaded?.questions.length,
					removed: (pending?.removed || 0) + (merged?.removed || 0),
				},
			}
		);
		return true;
	};

	const runMap = async (prompt, target = null) => {
		const { history, documents } = openTurn(prompt, prompt, 'Pregătesc mapa');
		const pending = target?.card?.state === 'pending' ? target.card : null;
		const current = pending || (target ? await adminService.getCourseMap(target.id) : null);
		const mapPrompt = `${prompt}\n\n${current
			? `Modifici mapa existentă: ${JSON.stringify({ name: current.name, description: current.description || '' })}. Păstrează ce nu se cere schimbat. `
			: ''}Dacă cererea este o mapă de cursuri, răspunde doar JSON valid: {"response_type":"map","name":"...","description":"...","course_ids":[]}. Folosește ID-uri de curs doar dacă le știi din context.`;
		let streamed = '';
		await openaiService.streamCourseGeneration(
			mapPrompt,
			history,
			null,
			(chunk) => {
				if (!chunk) return;
				streamed += chunk;
				if (!looksLikeJson(streamed)) finishAssistantMessage(streamed);
				else showStatus('Pregătesc mapa');
			},
			null,
			{ type: 'tutor', mode: 'admin_tutor', ...documentPayload(documents) }
		);
		const parsed = extractJsonFromText(streamed);
		const name = String(parsed?.name || parsed?.title || (parsed && current?.name) || '').trim();
		if (!name) {
			finishAssistantMessage(
				streamed.trim() && !looksLikeJson(streamed) ? streamed.trim() : 'Spune-mi numele mapei ca să o pregătesc.'
			);
			return;
		}
		if (pending) patchCard(target.index, { state: 'replaced' });
		const courseIds = Array.isArray(parsed.course_ids) ? parsed.course_ids : [];
		finishAssistantMessage(
			current ? 'Am pregătit modificările mapei. Salvează-le dacă sunt în regulă.' : 'Am pregătit mapa. Salveaz-o dacă e în regulă.',
			{
				card: {
					type: 'map',
					state: 'pending',
					id: pending ? pending.id : target?.id ?? null,
					name,
					description: parsed.description || current?.description || null,
					course_ids: [...new Set([...(pending?.course_ids || []), ...courseIds])],
				},
			}
		);
		return true;
	};

	const runCourse = async (prompt, { editId = null, brief = null } = {}) => {
		const editing = editId !== null;
		const content = `${buildCourseCreationPromptFromBrief(brief, prompt).trim()}${buildAttachmentNote(attachedDocuments)}`;
		const { history, documents } = openTurn(content, prompt, editing ? 'Analizez structura curentă' : 'Generez cursul');
		let raw = '';
		let createdId = null;
		let responseType = '';
		let clarification = '';
		const slowTimer = window.setTimeout(() => {
			if (!raw) showStatus(editing ? 'Încă lucrez la modificări' : 'Încă lucrez la curs');
		}, 12000);

		try {
			logger.log(editing ? 'Starting builder diff stream...' : 'Starting course generation stream...');
			const result = await openaiService.streamCourseGeneration(
				content,
				history,
				editId,
				(chunk) => {
					if (!chunk) return;
					raw += chunk;
					if (!looksLikeJson(raw)) {
						finishAssistantMessage(raw);
						return;
					}
					const step = raw.length < 900 ? 0 : raw.length < 1900 ? 1 : 2;
					showStatus((editing
						? ['Analizez structura curentă', 'Construiesc modificările', 'Finalizez modificările']
						: ['Construiesc structura cursului', 'Generez modulele și lecțiile', 'Finalizez cursul'])[step]);
				},
				(data) => {
					if (data?.response_type) responseType = String(data.response_type).trim().toLowerCase();
					const question = data?.clarification_question || data?.question || data?.message;
					if (question) clarification = String(question).trim();
					if (data?.course_id) createdId = data.course_id;
				},
				{
					mode: editing ? 'builder_diff' : 'guided_creation:full',
					courseId: editId,
					initialCourseId: editId,
					attachments: documents,
					guided_brief: brief,
				}
			);
			if (!raw && result?.content) raw = result.content;
		} finally {
			window.clearTimeout(slowTimer);
		}

		const parsed = extractJsonFromText(raw);
		responseType = responseType || getResponseTypeFromText(raw);
		const plainText = raw.trim() && !looksLikeJson(raw) ? raw.trim() : '';

		if (editing) {
			if (responseType === 'clarification' && clarification) {
				finishAssistantMessage(clarification);
				return;
			}
			const hasOperations = Array.isArray(parsed?.operations) && parsed.operations.length > 0;
			if (hasOperations) {
				finishAssistantMessage(parsed.clarification_question || 'Am pregătit modificările. Verifică-le înainte să le aplici.', {
					card: { type: 'plan', state: 'pending', id: editId, plan: parsed },
				});
				return true;
			}
			finishAssistantMessage(
				parsed?.clarification_question
				|| parsed?.summary
				|| plainText
				|| 'Nu am putut pregăti modificările. Reformulează cererea sau dă mai multe detalii.'
			);
			return;
		}

		clarification = clarification || String(
			parsed?.clarification_question || parsed?.question || parsed?.message || ''
		).trim();
		if (createdId) {
			finishAssistantMessage('Cursul e gata, ca ciornă. Apasă pe o lecție ca să o citești, apoi spune-mi ce schimbăm.', {
				card: { type: 'course', state: 'saved', id: createdId, plan: parsed },
			});
			notifyVoltContentChanged();
			return true;
		}
		if (clarification) {
			finishAssistantMessage(clarification);
			return;
		}
		if (responseType === 'clarification') {
			finishAssistantMessage('Am nevoie de o singură clarificare ca să continui cu cursul.');
			return;
		}
		if (responseType === 'course') {
			finishAssistantMessage('Nu am putut valida cursul complet. Te rog să reformulezi cererea sau să adaugi mai multe detalii.');
			return;
		}
		finishAssistantMessage(
			plainText
			|| parsed?.description
			|| parsed?.short_description
			|| 'Volt a generat un răspuns incomplet. Încearcă un curs mai mic (2 module x 2 lecții) sau încearcă din nou după câteva secunde.'
		);
	};

	const downloadReport = (card) => downloadStructuredExcel(card.filename, card.title, card.sheet);

	const runReport = async (prompt) => {
		openTurn(`Export Excel: ${prompt}`, prompt, 'Pregătesc raportul');
		const exportData = await adminService.generateStatisticsExportWithVolt({ prompt });
		const title = exportData.title || 'Export Volt';
		const headers = exportData.headers || [];
		const rows = exportData.rows || [];
		const card = {
			type: 'report',
			title,
			headers,
			rows,
			filename: statisticsExcelFilename(exportData.filename_slug || exportData.dataset || 'volt-export'),
			sheet: buildStructuredExcelRows({
				sheetLabel: title,
				periodFrom: exportData.filters_applied?.date_from || '',
				periodTo: exportData.filters_applied?.date_to || '',
				kpiEntries: exportData.kpis?.length ? exportData.kpis : null,
				extraMeta: [
					['Tip raport', exportData.dataset_label || exportData.dataset || '—'],
					['Cerere', prompt],
					['Rezumat Volt', exportData.summary || ''],
				],
				tableHeaders: headers,
				tableRows: rows,
			}),
		};
		await downloadReport(card);
		finishAssistantMessage(
			`${exportData.summary ? `${exportData.summary}\n\n` : ''}Am descărcat fișierul Excel. Rânduri în raport: ${exportData.row_count ?? rows.length}.`,
			{ card }
		);
	};

	/** Răspuns doar din documentele încărcate în Ghiduri; unealta rămâne aleasă, ca să poți întreba mai departe. */
	const runGuides = async (prompt) => {
		const { history } = openTurn(prompt, prompt, 'Caut în ghiduri', { useFiles: false });
		const result = await guidesService.ask({
			question: prompt.slice(0, 2000),
			history: history
				.filter((message) => message.content.trim())
				.slice(-8)
				.map((message) => ({ ...message, content: message.content.slice(0, 4000) })),
		});
		const sources = result?.grounded && Array.isArray(result.sources) ? result.sources : [];
		finishAssistantMessage(String(result?.answer || '').trim() || 'Nu am putut obține un răspuns. Încearcă din nou.', { sources });
	};

	const submit = async () => {
		const text = input.trim();
		if (!action) return;
		if (!isVoltEnabled()) {
			notifyVoltComingSoon(showToast);
			return;
		}
		// După ce Volt creează ceva, următorul mesaj îl modifică pe acela; acțiunea se vede și se poate schimba.
		const continueWith = (kind, made) => {
			if (made) setTool(`edit_${kind}:chat`);
		};
		try {
			if (action.id === 'ask') await runAnswer(text);
			else if (action.id === 'report') await runReport(text);
			else if (action.id === 'guides') await runGuides(text);
			else if (action.id === 'course') {
				const prompt = text ? `Creează un curs: ${text}` : 'Creează un curs din documentele atașate';
				continueWith('course', await runCourse(prompt, { brief: buildCourseBrief(text || attachedDocuments[0]?.name || '', courseSettings) }));
			} else if (action.id === 'test') continueWith('test', await runTest(`Creează un test nou: ${text}`));
			else if (action.id === 'map') continueWith('map', await runMap(`Creează o mapă de cursuri: ${text}`));
			else if (action.kind === 'test') await runTest(text, action.target);
			else if (action.kind === 'map') await runMap(text, action.target);
			else if (action.kind === 'course') await runCourse(text, { editId: action.target.id });
		} catch (error) {
			console.error('Volt error:', error);
			finishAssistantMessage(readableError(error));
		} finally {
			setIsGenerating(false);
		}
	};

	const text = input.trim();
	const hasRequest = action?.id === 'course'
		? Boolean(text) || attachedDocuments.length > 0
		: text.length >= (action?.id === 'ask' || action?.id === 'guides' ? 1 : 3);
	const canSend = Boolean(action) && hasRequest && !isGenerating && !attachmentUploading;

	return (
		<div className={`volt-chat ${isHome ? 'is-home' : 'is-thread'}`}>
			<header className="volt-chat-bar">
				<strong>Volt</strong>
				{!isHome && (
					<button
						type="button"
						className="volt-new-chat"
						onClick={startNewConversation}
						disabled={isGenerating || isApplying}
					>
						<NotePencil size={18} aria-hidden="true" />
						Conversație nouă
					</button>
				)}
			</header>

			{isHome ? (
				<div className="volt-greeting">
					<h2>
						<img src={voltaLogo} alt="" />
						Cu ce te ajut?
					</h2>
					{pageContext.page !== 'other' && <p>{describeVoltPageContext(pageContext)}</p>}
				</div>
			) : (
				<div
					className="volt-thread"
					ref={threadRef}
					role="log"
					aria-label="Conversația cu Volt"
					aria-busy={isGenerating}
					tabIndex={0}
					onScroll={(event) => {
						const { scrollHeight, scrollTop, clientHeight } = event.currentTarget;
						followRef.current = scrollHeight - scrollTop - clientHeight < 60;
					}}
				>
					<div className="volt-thread-inner">
						{messages.map((message, index) => (
							<React.Fragment key={index}>
								<VoltMessage message={message} streaming={isGenerating && index === messages.length - 1} />
								{message.card && (
									<VoltCard
										card={message.card}
										busy={applyingIndex === index}
										onApply={() => applyCard(index)}
										onDismiss={() => patchCard(index, { state: 'dismissed' })}
										onDownload={() => downloadReport(message.card).catch(() => showToast('Nu am putut descărca fișierul.', 'error'))}
									/>
								)}
							</React.Fragment>
						))}
					</div>
				</div>
			)}

			<div className="volt-actions" ref={actionsRef} role="group" aria-label="Ce face Volt">
				{actions.map((item) => {
					const Icon = ICONS[item.id] || PencilSimple;
					return (
						<button
							key={item.id}
							type="button"
							aria-pressed={item.id === tool}
							// „primary” în clasă scapă de fundalul pus de tema deschisă tuturor butoanelor
							className={item.id === tool ? 'is-primary' : undefined}
							disabled={isGenerating}
							onClick={() => chooseAction(item.id)}
						>
							<Icon size={18} aria-hidden="true" />
							{item.label}
						</button>
					);
				})}
			</div>

			<VoltComposer
				value={input}
				onChange={setInput}
				onSubmit={submit}
				canSend={canSend}
				busy={isGenerating}
				placeholder={action?.placeholder || 'Alege mai întâi o acțiune de mai sus'}
				locked={!action}
				showCourseSettings={action?.id === 'course'}
				courseSettings={courseSettings}
				onCourseSettingChange={(field, value) => setCourseSettings((prev) => ({ ...prev, [field]: value }))}
				canAttach={action?.id !== 'guides' && action?.id !== 'report'}
				documents={attachedDocuments}
				uploading={attachmentUploading}
				onFiles={readFiles}
				onRemoveDocument={(name) => setAttachedDocuments((prev) => prev.filter((doc) => doc.name !== name))}
				focusSignal={focusSignal + focusCount}
			/>

			{!isHome && (
				<footer className="volt-footnote">Volt poate greși. Verifică informațiile importante.</footer>
			)}
		</div>
	);
};

export default AICourseChat;
