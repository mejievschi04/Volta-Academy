import api, { ensureApiCsrfCookie, refreshApiCsrfCookie } from '../api.js';
import { logger } from '../utils/logger';
import { assertVoltEnabled } from '../utils/voltAvailability.js';
import { expandStatisticsReport } from '../utils/statisticsReport.js';

// Categories are no longer supported

export const coursesService = {
  getAll: async () => {
    const response = await api.get('/courses');
    // Normalize response: handle both array and { data: [] } shapes
    const raw = response?.data;
    const list = Array.isArray(raw?.data) ? raw.data : Array.isArray(raw) ? raw : [];
    if (!Array.isArray(list)) {
      logger.warn('coursesService.getAll: unexpected response shape', raw);
    }
    return list;
  },
  
  getById: async (id, params = {}) => {
    const response = await api.get(`/courses/${id}`, { params });
    return response.data?.data ?? response.data;
  },
  
  /**
   * @deprecated Preferă finishCourse. Alias pentru compatibilitate (autentificat).
   */
  complete: async (id) => {
    const response = await api.post(`/courses/${id}/finish`);
    return response.data;
  },

  /** Marchează cursul finalizat (după ultima lecție + teste obligatorii). Necesită autentificare. */
  finishCourse: async (id) => {
    const response = await api.post(`/courses/${id}/finish`);
    return response.data;
  },

  /** Cursuri publicate vizibile direct în catalog, fără mapă. */
  listStandalone: async () => {
    const response = await api.get('/courses/standalone');
    return response.data?.data ?? response.data ?? [];
  },
};

/** Mape de curs pentru studenți (foldere care grupează cursuri). */
export const courseMapsService = {
  getMaps: async () => {
    try {
      const response = await api.get('/course-maps');
      const data = response.data?.data ?? response.data;
      return Array.isArray(data) ? data : [];
    } catch (e) {
      logger.warn('courseMapsService.getMaps', e);
      return [];
    }
  },
  getMap: async (id) => {
    const response = await api.get(`/course-maps/${id}`);
    return response.data;
  },
};

export const lessonsService = {
  getById: async (id) => {
    const response = await api.get(`/lessons/${id}`);
    return response.data?.data ?? response.data;
  },
  
  complete: async (id) => {
    const response = await api.post(`/lessons/${id}/complete`);
    return response.data;
  },

  generateStudyTool: async (id, tool) => {
    assertVoltEnabled();
    const response = await api.post(`/lessons/${id}/study-tools`, { tool }, {
      timeout: parseInt(import.meta.env.VITE_AI_API_TIMEOUT || '120000', 10),
    });
    return response.data;
  },
};

export const notificationsService = {
  getUnreadCount: async () => {
    const response = await api.get('/notifications/unread-count');
    return response.data?.count ?? 0;
  },
  list: async (params = {}) => {
    const response = await api.get('/notifications', { params });
    return response.data?.data ?? [];
  },
  markRead: async (id) => {
    const response = await api.patch(`/notifications/${id}/read`);
    return response.data;
  },
  markAllRead: async () => {
    const response = await api.post('/notifications/mark-all-read');
    return response.data;
  },
};

/** Extrage ID numeric din notificări persistate (student: stored_12, admin: 12). */
export function parseStoredNotificationId(notifId) {
  const raw = String(notifId ?? '');
  if (/^\d+$/.test(raw)) return parseInt(raw, 10);
  const m = raw.match(/^stored_(\d+)$/);
  return m ? parseInt(m[1], 10) : null;
}

export const dashboardService = {
  getDashboard: async () => {
    // Legacy endpoint - keep for compatibility
    try {
      const response = await api.get('/dashboard');
      return response.data;
    } catch (error) {
      logger.error('Dashboard API error:', error);
      if (error.response) {
        throw new Error(error.response.data?.message || `Server error: ${error.response.status}`);
      } else if (error.request) {
        throw new Error('Nu s-a primit răspuns de la server. Verifică dacă backend-ul rulează.');
      } else {
        throw new Error(error.message || 'Eroare necunoscută');
      }
    }
  },
  
  /** Doar lecția de continuat; dashboard-ul complet e prea lent pentru bannerul din pagina de cursuri. */
  getStudentNextLesson: async () => {
    const response = await api.get('/student/next-lesson');
    return response.data?.next_lesson || null;
  },

  getStudentDashboard: async () => {
    try {
      const response = await api.get('/student/dashboard');
      return response.data;
    } catch (error) {
      logger.error('Student Dashboard API error:', error);
      if (error.response) {
        throw new Error(error.response.data?.message || `Server error: ${error.response.status}`);
      } else if (error.request) {
        throw new Error('Nu s-a primit răspuns de la server. Verifică dacă backend-ul rulează.');
      } else {
        throw new Error(error.message || 'Eroare necunoscută');
      }
    }
  },
  
};

/** Evenimente telemetrie (auth) — ore învățare, funnel teste etc. */
export const telemetryService = {
  track: async (eventName, payload = {}, modelType = null, modelId = null) => {
    try {
      await api.post('/telemetry/events', {
        event_name: eventName,
        payload: payload || {},
        model_type: modelType,
        model_id: modelId,
      }, { keepCache: true });
    } catch (e) {
      logger.debug('telemetry.track', e?.message || e);
    }
  },
};

export const courseProgressService = {
  getCourseProgress: async (courseId) => {
    const response = await api.get(`/courses/${courseId}/progress`);
    return response.data;
  },

  completeLesson: async (lessonId) => {
    const response = await api.post(`/lessons/${lessonId}/complete`);
    return response.data;
  },
  
  updateLessonProgress: async (lessonId, progressData, options = {}) => {
    // Update progress without marking as completed
    const response = await api.put(`/lessons/${lessonId}/progress`, progressData, options);
    return response.data;
  },
  
};

/** Notițe personale per lecție (JSON), sincronizate pe server pentru utilizatorul autentificat */
export const examService = {
  /** Examene legacy fără curs (published, vizibile pentru utilizatorul curent) */
  listStandaloneExams: async () => {
    const response = await api.get('/exams');
    return response.data?.data ?? response.data ?? [];
  },

  /**
   * @param {{ newAttempt?: boolean, kind?: 'test'|'exam' }} [options] — newAttempt: încercare nouă (seed întrebări = următoarea), nu reconstruirea ultimei încercări;
   * kind: testele și examenele au id-uri separate, deci un link care știe ce deschide o spune explicit
   */
  getExam: async (examId, courseId = null, options = {}) => {
    const params = courseId ? { course_id: courseId } : {};
    if (options.newAttempt) {
      params.new_attempt = 1;
    }
    // încercarea (și cronometrul) pornește pe server doar cu start=1; fără el vine ecranul de start
    if (options.start) {
      params.start = 1;
    }
    if (options.kind) {
      params.kind = options.kind;
    }
    const response = await api.get(`/exams/${examId}`, { params });
    return response.data;
  },

  submitExam: async (examId, answers, courseId = null, attemptMeta = null, kind = null) => {
    const payload = { answers };
    if (courseId) payload.course_id = courseId;
    if (attemptMeta && typeof attemptMeta === 'object') {
      Object.assign(payload, attemptMeta);
    }
    const response = await api.post(`/exams/${examId}/submit`, payload, { params: kind ? { kind } : {} });
    return response.data;
  },

  saveProgress: async (examId, answers, courseId = null, attemptId = null, kind = null, questionsVersion = null) => {
    const payload = { answers };
    if (courseId) payload.course_id = courseId;
    if (attemptId) payload.attempt_id = attemptId;
    if (questionsVersion) payload.questions_version = questionsVersion;
    // salvare automată în timpul examenului: nu golește cache-ul de citire
    const response = await api.post(`/exams/${examId}/progress`, payload, { params: kind ? { kind } : {}, keepCache: true });
    return response.data;
  },
};

export const achievementsService = {
  getAchievements: async () => {
    const response = await api.get('/achievements');
    return response.data;
  },
};

export const studentActivityService = {
  getActivity: async (params = {}) => {
    const response = await api.get('/student/activity', { params });
    return response.data;
  },
};

export const profileService = {
  getProfile: async () => {
    const response = await api.get('/profile');
    return response.data;
  },

  updateProfile: async (payload) => {
    const response = await api.put('/profile', payload);
    return response.data;
  },

  uploadAvatar: async (file) => {
    const formData = new FormData();
    formData.append('avatar', file);
    const response = await api.post('/profile/avatar', formData);
    return response.data;
  },

  removeAvatar: async () => {
    const response = await api.delete('/profile/avatar');
    return response.data;
  },
};

export const eventsService = {
  getAll: async (filters = {}) => {
    const response = await api.get('/events', { params: filters });
    return response.data;
  },
  
  getById: async (id) => {
    const response = await api.get(`/events/${id}`);
    return response.data;
  },
  
  register: async (eventId) => {
    const response = await api.post(`/events/${eventId}/register`);
    return response.data;
  },
  
  cancelRegistration: async (eventId) => {
    const response = await api.post(`/events/${eventId}/cancel-registration`);
    return response.data;
  },

  askQuestion: async (eventId, body) => {
    const response = await api.post(`/events/${eventId}/questions`, { body });
    return response.data;
  },
};

export const examResultsService = {
  getAll: async (params = {}) => {
    const response = await api.get('/exam-results', { params });
    return response.data;
  },
  
  getById: async (id, type = null) => {
    try {
      const params = type ? { type } : {};
      const response = await api.get(`/exam-results/${id}`, { params });
      return response.data;
    } catch (err) {
      if (type && err?.response?.status === 404) {
        const response = await api.get(`/exam-results/${id}`);
        return response.data;
      }
      throw err;
    }
  },
};

export const libraryService = {
  listItems: async (params = {}) => {
    const response = await api.get('/library/items', { params });
    return response.data;
  },

  getItem: async (id) => {
    const response = await api.get(`/library/items/${id}`);
    return response.data;
  },

  uploadItem: async ({ file, title, description, cover }) => {
    await ensureApiCsrfCookie();
    const formData = new FormData();
    formData.append('file', file);
    if (title) formData.append('title', title);
    if (description) formData.append('description', description);
    if (cover instanceof Blob) {
      formData.append('cover', cover, 'cover.jpg');
    }
    const response = await api.post('/library/items', formData, {
      timeout: parseInt(import.meta.env.VITE_UPLOAD_TIMEOUT || "600000"),
    });
    return response.data;
  },

  // Imagine din editorul unui material scris; întoarce URL-ul de pus în conținut.
  uploadImage: async (file) => {
    const formData = new FormData();
    formData.append('file', file);
    const response = await api.post('/library/images', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return response.data?.url;
  },

  createTextItem: async ({ title, description, body, cover }) => {
    await ensureApiCsrfCookie();
    const formData = new FormData();
    formData.append('content_type', 'text');
    formData.append('title', title);
    if (description) formData.append('description', description);
    formData.append('body', body);
    if (cover instanceof Blob) {
      formData.append('cover', cover, cover.name || 'cover.jpg');
    }
    const response = await api.post('/library/items', formData, {
      timeout: parseInt(import.meta.env.VITE_UPLOAD_TIMEOUT || '600000'),
    });
    return response.data;
  },

  updateTextItem: async (id, { title, description, body, cover, removeCover = false }) => {
    await ensureApiCsrfCookie();
    const hasCoverChange = cover instanceof Blob || removeCover;

    if (hasCoverChange) {
      const formData = new FormData();
      formData.append('title', title);
      if (description) formData.append('description', description);
      formData.append('body', body);
      if (removeCover) formData.append('remove_cover', '1');
      if (cover instanceof Blob) {
        formData.append('cover', cover, cover.name || 'cover.jpg');
      }
      const response = await api.post(`/library/items/${id}`, formData, {
        timeout: parseInt(import.meta.env.VITE_UPLOAD_TIMEOUT || '600000'),
      });
      return response.data;
    }

    const response = await api.put(`/library/items/${id}`, {
      title,
      description: description || undefined,
      body,
    });
    return response.data;
  },

  deleteItem: async (id) => {
    const response = await api.delete(`/library/items/${id}`);
    return response.data;
  },

  /** Descarcă fișierul (blob); folosește numele din antet sau fallbackName. */
  downloadItemBlob: async (id, fallbackName = 'document') => {
    const response = await api.get(`/library/items/${id}/download`, {
      responseType: 'blob',
    });
    const payload = response.data;
    if (payload instanceof Blob && payload.type && payload.type.includes('application/json')) {
      const text = await payload.text();
      let message = 'Descărcarea a eșuat.';
      try {
        message = JSON.parse(text)?.message || message;
      } catch {
        /* păstrăm mesajul implicit */
      }
      throw new Error(message);
    }
    let name = fallbackName;
    const cd = response.headers['content-disposition'];
    if (cd && typeof cd === 'string') {
      const utf8 = /filename\*=UTF-8''([^;\s]+)/i.exec(cd);
      const plain = /filename="([^"]+)"/i.exec(cd);
      try {
        if (utf8?.[1]) name = decodeURIComponent(utf8[1]);
        else if (plain?.[1]) name = plain[1];
      } catch {
        /* păstrăm fallbackName */
      }
    }
    return { blob: response.data, filename: name };
  },
};

export const guidesService = {
  listItems: async (params = {}) => {
    const response = await api.get('/guides/items', { params });
    return response.data;
  },

  createItem: async ({ title, description, url, cover }) => {
    await ensureApiCsrfCookie();
    const formData = new FormData();
    formData.append('title', title);
    if (description) formData.append('description', description);
    formData.append('url', url);
    if (cover instanceof Blob) {
      formData.append('cover', cover, cover.name || 'cover.jpg');
    }
    const response = await api.post('/guides/items', formData);
    return response.data;
  },

  updateItem: async (id, { title, description, url, cover, removeCover = false }) => {
    await ensureApiCsrfCookie();
    const formData = new FormData();
    formData.append('title', title);
    if (description) formData.append('description', description);
    formData.append('url', url);
    if (removeCover) formData.append('remove_cover', '1');
    if (cover instanceof Blob) {
      formData.append('cover', cover, cover.name || 'cover.jpg');
    }
    const response = await api.post(`/guides/items/${id}`, formData);
    return response.data;
  },

  deleteItem: async (id) => {
    const response = await api.delete(`/guides/items/${id}`);
    return response.data;
  },

  listDocuments: async () => {
    const response = await api.get('/guides/documents');
    return response.data;
  },

  uploadDocument: async (file) => {
    await ensureApiCsrfCookie();
    const formData = new FormData();
    formData.append('file', file, file.name || 'document.txt');
    const response = await api.post('/guides/documents', formData);
    return response.data;
  },

  deleteDocument: async (id) => {
    await ensureApiCsrfCookie();
    const response = await api.delete(`/guides/documents/${id}`);
    return response.data;
  },

  ask: async ({ question, history = [] }) => {
    await ensureApiCsrfCookie();
    const response = await api.post('/guides/ask', { question, history }, {
      timeout: parseInt(import.meta.env.VITE_AI_API_TIMEOUT || '120000', 10),
    });
    return response.data;
  },
};


export const authService = {
  login: async (email, password) => {
    await ensureApiCsrfCookie();
    const response = await api.post('/auth/login', { email, password });
    try { await refreshApiCsrfCookie(); } catch { /* sesiunea e deja deschisă */ }
    return response.data;
  },
  
  logout: async () => {
    await ensureApiCsrfCookie();
    const response = await api.post('/auth/logout');
    try { await refreshApiCsrfCookie(); } catch { /* sesiunea e închisă */ }
    return response.data;
  },
  
  me: async () => {
    try {
      const response = await api.get('/auth/me');
      return response.data;
    } catch (error) {
      // 401 is expected when user is not authenticated
      // Return null user data instead of throwing
      if (error.response?.status === 401) {
        return { user: null };
      }
      throw error;
    }
  },
  
  submitFeedback: async (rating, message) => {
    await api.post('/feedback', { rating, message });
  },

  changePassword: async (currentPassword, newPassword, newPasswordConfirmation) => {
    await ensureApiCsrfCookie();
    const response = await api.post('/auth/change-password', {
      current_password: currentPassword,
      new_password: newPassword,
      new_password_confirmation: newPasswordConfirmation,
    });
    return response.data;
  },

  getInvitation: async (token) => {
    const response = await api.get(`/auth/invitations/${encodeURIComponent(token)}`);
    return response.data;
  },

  acceptInvitation: async (token, payload) => {
    await ensureApiCsrfCookie();
    const response = await api.post(`/auth/invitations/${encodeURIComponent(token)}/accept`, payload);
    try { await refreshApiCsrfCookie(); } catch { /* contul e creat */ }
    return response.data;
  },
};

/** Descarcă un raport .xlsx; period = { year, month? } sau { date_from, date_to }. */
async function downloadPeriodReport(path, name, period) {
  const response = await api.get(path, { params: period, responseType: 'blob', timeout: 2 * 60_000 });
  const slug = period.date_from
    ? `${period.date_from}_${period.date_to}`
    : [period.year, period.month && String(period.month).padStart(2, '0')].filter(Boolean).join('-');
  const url = URL.createObjectURL(response.data);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${name}_${slug}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const adminService = {
  getFeedback: async (page) => {
    const response = await api.get('/admin/feedback', { params: { page } });
    return response.data;
  },

  // Dashboard
  getDashboard: async (params = {}) => {
    const response = await api.get('/admin/dashboard', { params });
    return response.data;
  },

  dismissDashboardAlert: async (alertId) => {
    const response = await api.post('/admin/alerts/dismiss', { alert_id: alertId });
    return response.data;
  },

  // Courses
  getCourses: async (params = {}) => {
    const response = await api.get('/admin/courses', { params });
    // Handle paginated response (Laravel returns {data: [...], current_page, etc.})
    // or plain array response
    const data = response.data;
    logger.debug('adminService.getCourses: Raw response:', data);
    logger.debug('adminService.getCourses: Is array?', Array.isArray(data));
    logger.debug('adminService.getCourses: Has data property?', data?.data);
    
    // Laravel paginator returns {data: [...], current_page, per_page, total, ...}
    if (Array.isArray(data)) {
      return data;
    }
    
    // If it's a paginated response, extract the data array
    if (data && data.data && Array.isArray(data.data)) {
      return data.data;
    }
    
    // Fallback: return empty array
    logger.warn('adminService.getCourses: Unexpected response format, returning empty array');
    return [];
  },

  reorderCoursesList: async (courseIds) => {
    const response = await api.post('/admin/courses/reorder', { course_ids: courseIds });
    return response.data;
  },

  getCourse: async (id) => {
    const response = await api.get(`/admin/courses/${id}`);
    return response.data;
  },
  
  createCourse: async (courseData) => {
    const isFormData = courseData instanceof FormData;
    const config = isFormData
      ? {} // axios setează automat Content-Type cu boundary pentru FormData
      : {
          headers: { 'Content-Type': 'application/json' },
        };
    const payload = isFormData
      ? courseData
      : (() => {
          const { modules, ...rest } = courseData;
          return rest;
        })();
    const response = await api.post('/admin/courses', payload, config);
    return response.data;
  },
  
  updateCourse: async (id, courseData) => {
    const isFormData = courseData instanceof FormData;
    const config = isFormData
      ? {}
      : {
          headers: { 'Content-Type': 'application/json' },
        };
    const method = isFormData ? 'post' : 'put';
    const response = await api[method](`/admin/courses/${id}`, courseData, config);
    return response.data;
  },
  
  deleteCourse: async (id) => {
    const response = await api.delete(`/admin/courses/${id}`);
    return response.data;
  },

  // Copie ciornă a cursului (module, lecții, teste atașate), fără cursanți și fără echipe.
  duplicateCourse: async (id) => {
    const response = await api.post(`/admin/courses/${id}/builder/clone`, { include_teams: false });
    return response.data;
  },

  // Modules
  getModule: async (id) => {
    const response = await api.get(`/admin/modules/${id}`);
    return response.data;
  },
  
  createModule: async (moduleData) => {
    const response = await api.post('/admin/modules', moduleData);
    return response.data;
  },
  
  updateModule: async (id, moduleData) => {
    const response = await api.put(`/admin/modules/${id}`, moduleData);
    return response.data;
  },
  
  deleteModule: async (id) => {
    const response = await api.delete(`/admin/modules/${id}`);
    return response.data;
  },

  // Lessons
  getLesson: async (id) => {
    const response = await api.get(`/admin/lessons/${id}`);
    return response.data;
  },
  
  createLesson: async (lessonData) => {
    const response = await api.post('/admin/lessons', lessonData);
    return response.data;
  },
  
  updateLesson: async (id, lessonData) => {
    const response = await api.put(`/admin/lessons/${id}`, lessonData);
    return response.data;
  },
  
  deleteLesson: async (id) => {
    const response = await api.delete(`/admin/lessons/${id}`);
    return response.data;
  },

  // Exams (Legacy - kept for backward compatibility)
  // ============================================
  // DEPRECATED: Exam Management (Legacy)
  // ============================================
  // These methods are kept for backward compatibility with existing exams.
  // For new development, use the Test Builder (getTests, createTest, etc.)
  // Migration path: Exams → Tests (standalone test builder)
  // ============================================
  
  /**
   * @deprecated Use getTests() instead. Kept for backward compatibility.
   */
  getExams: async (courseId = null) => {
    const params = courseId ? { course_id: courseId } : {};
    const response = await api.get('/admin/exams', { params });
    return response.data;
  },
  
  /**
   * @deprecated Use getTest() instead. Kept for backward compatibility.
   */
  getExam: async (id) => {
    const response = await api.get(`/admin/exams/${id}`);
    return response.data;
  },

  previewExam: async (id) => {
    const response = await api.get(`/admin/exams/${id}/preview`);
    return response.data;
  },

  getExamResults: async (id, params = {}, config = {}) => {
    const response = await api.get(`/admin/exams/${id}/results`, { params, ...config });
    return response.data;
  },

  getExamResultBreakdown: async (resultId) => {
    const response = await api.get(`/admin/exam-results/${resultId}/breakdown`);
    return response.data;
  },

  getExamStatisticsSummary: async (id, params = {}, config = {}) => {
    const response = await api.get(`/admin/exams/${id}/statistics`, { params, ...config });
    return response.data;
  },

  getExamQuestionAnalytics: async (id, params = {}, config = {}) => {
    const response = await api.get(`/admin/exams/${id}/question-analytics`, { params, ...config });
    return response.data;
  },
  
  /**
   * @deprecated Use createTest() instead. Kept for backward compatibility.
   */
  createExam: async (examData) => {
    const response = await api.post('/admin/exams', examData);
    return response.data;
  },
  
  /**
   * @deprecated Use updateTest() instead. Kept for backward compatibility.
   */
  updateExam: async (id, examData) => {
    const response = await api.put(`/admin/exams/${id}`, examData);
    return response.data;
  },

  patchExamStatus: async (id, status) => {
    const response = await api.patch(`/admin/exams/${id}/status`, { status });
    return response.data;
  },

  duplicateExam: async (id, payload = {}) => {
    const response = await api.post(`/admin/exams/${id}/duplicate`, payload);
    return response.data;
  },

  /**
   * @deprecated Use deleteTest() instead. Kept for backward compatibility.
   */
  deleteExam: async (id) => {
    const response = await api.delete(`/admin/exams/${id}`);
    return response.data;
  },

  // Tests (Standalone Test Builder)
  getTests: async (params = {}) => {
    const response = await api.get('/admin/tests', { params });
    const data = response.data;
    return Array.isArray(data) ? data : (data?.data || []);
  },
  
  getTest: async (id) => {
    const response = await api.get(`/admin/tests/${id}`);
    return response.data;
  },
  
  createTest: async (testData) => {
    const response = await api.post('/admin/tests', testData);
    return response.data;
  },
  
  updateTest: async (id, testData) => {
    const response = await api.put(`/admin/tests/${id}`, testData);
    return response.data;
  },
  
  deleteTest: async (id) => {
    const response = await api.delete(`/admin/tests/${id}`);
    return response.data;
  },

  publishTest: async (id) => {
    const response = await api.post(`/admin/tests/${id}/publish`);
    return response.data;
  },

  linkTestToCourse: async (testId, courseId, options = {}) => {
    const response = await api.post(`/admin/tests/${testId}/link-to-course`, {
      course_id: courseId,
      ...options,
    });
    return response.data;
  },

  // Questions
  getQuestions: async (testId) => {
    const response = await api.get(`/admin/tests/${testId}/questions`);
    return response.data;
  },

  createQuestion: async (testId, questionData) => {
    const response = await api.post(`/admin/tests/${testId}/questions`, questionData);
    return response.data;
  },

  listQuestions: async (params = {}) => {
    const response = await api.get('/admin/questions', { params });
    return response.data;
  },

  updateQuestion: async (questionId, questionData) => {
    const response = await api.put(`/admin/questions/${questionId}`, questionData);
    return response.data;
  },

  toggleQuestionStar: async (questionId) => {
    const response = await api.post(`/admin/questions/${questionId}/toggle-star`);
    return response.data;
  },

  deleteQuestion: async (questionId) => {
    const response = await api.delete(`/admin/questions/${questionId}`);
    return response.data;
  },

  // Course maps (folders to group courses)
  getCourseMaps: async (params = {}) => {
    const response = await api.get('/admin/course-maps', { params });
    const data = response.data;
    if (Array.isArray(data)) return data;
    if (data?.data && Array.isArray(data.data)) return data.data;
    return [];
  },

  getCourseMap: async (id) => {
    const response = await api.get(`/admin/course-maps/${id}`);
    return response.data;
  },

  createCourseMap: async (payload) => {
    const response = await api.post('/admin/course-maps', payload);
    return response.data;
  },

  updateCourseMap: async (id, payload) => {
    const response = await api.put(`/admin/course-maps/${id}`, payload);
    return response.data;
  },

  deleteCourseMap: async (id) => {
    await api.delete(`/admin/course-maps/${id}`);
  },

  attachCoursesToMap: async (mapId, courseIds) => {
    const response = await api.post(`/admin/course-maps/${mapId}/courses`, { course_ids: courseIds });
    return response.data;
  },

  detachCourseFromMap: async (mapId, courseId) => {
    await api.delete(`/admin/course-maps/${mapId}/courses/${courseId}`);
  },

  reorderCourseMapCourses: async (mapId, order) => {
    const response = await api.post(`/admin/course-maps/${mapId}/courses/reorder`, { order });
    return response.data;
  },

  reorderCourseMaps: async (mapIds) => {
    const response = await api.post('/admin/course-maps/reorder', { map_ids: mapIds });
    return response.data;
  },

  uploadCourseMapCover: async (mapId, file, focus) => {
    const formData = new FormData();
    formData.append('cover', file);
    if (focus) {
      formData.append('cover_focus', JSON.stringify(focus));
    }
    const response = await api.post(`/admin/course-maps/${mapId}/cover`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return response.data;
  },

  deleteCourseMapCover: async (mapId) => {
    const response = await api.delete(`/admin/course-maps/${mapId}/cover`);
    return response.data;
  },

  uploadExamCover: async (examId, file) => {
    const formData = new FormData();
    formData.append('cover', file);
    const response = await api.post(`/admin/exams/${examId}/cover`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return response.data;
  },

  deleteExamCover: async (examId) => {
    const response = await api.delete(`/admin/exams/${examId}/cover`);
    return response.data;
  },

  // Question Banks
  getQuestionCatalogMaps: async (params = {}) => {
    const response = await api.get('/admin/question-catalog/maps', { params });
    return Array.isArray(response.data?.data) ? response.data.data : [];
  },

  getQuestionCatalogMapTests: async (mapId, params = {}) => {
    const response = await api.get(`/admin/question-catalog/maps/${mapId}/tests`, { params });
    return response.data;
  },

  getQuestionBanks: async (params = {}) => {
    const response = await api.get('/admin/question-banks', { params });
    const data = response.data;
    return Array.isArray(data) ? data : (data?.data || []);
  },
  
  /** Detaliile folderului; întrebările doar cu `{ with_questions: 1 }` (builder-ul). */
  getQuestionBank: async (id, params = {}) => {
    const response = await api.get(`/admin/question-banks/${id}`, { params });
    return response.data;
  },
  
  createQuestionBank: async (bankData) => {
    const response = await api.post('/admin/question-banks', bankData);
    return response.data;
  },
  
  updateQuestionBank: async (id, bankData) => {
    const response = await api.put(`/admin/question-banks/${id}`, bankData);
    return response.data;
  },
  /** Șterge folderul (soft delete). 422 dacă e folosit de un test. */
  /** Biblioteca media: fișierele încărcate din builder (instructorii le văd doar pe ale lor). */
  getMediaAssets: async (params = {}) => {
    const response = await api.get('/admin/media', { params });
    return response.data;
  },
  /** 409 dacă fișierul e folosit într-o lecție (răspunsul conține `usages`). */
  deleteMediaAsset: async (id) => {
    const response = await api.delete(`/admin/media/${id}`);
    return response.data;
  },
  deleteQuestionBank: async (id) => {
    const response = await api.delete(`/admin/question-banks/${id}`);
    return response.data;
  },
  /** Mută întrebările selectate în alt folder. */
  moveQuestionsToBank: async (questionIds, targetBankId) => {
    const response = await api.post('/admin/questions/bulk-move', {
      question_ids: questionIds,
      target_bank_id: targetBankId,
    });
    return response.data;
  },
  
  getQuestionBankQuestions: async (bankId) => {
    const response = await api.get(`/admin/question-banks/${bankId}/questions`);
    return response.data;
  },

  /** O pagină de întrebări (căutare și tip pe server) + rezumatul folderului în `stats`. */
  getQuestionBankQuestionsPage: async (bankId, params = {}) => {
    const response = await api.get(`/admin/question-banks/${bankId}/questions`, { params: { page: 1, per_page: 50, ...params } });
    return response.data;
  },

  reorderQuestionBankQuestions: async (bankId, questionIds) => {
    const response = await api.post(`/admin/question-banks/${bankId}/questions/reorder`, {
      question_ids: questionIds,
    });
    return response.data;
  },

  addQuestionToBank: async (bankId, questionData) => {
    const response = await api.post(`/admin/question-banks/${bankId}/questions`, questionData);
    return response.data;
  },

  updateQuestionInBank: async (bankId, questionId, questionData) => {
    const response = await api.put(`/admin/question-banks/${bankId}/questions/${questionId}`, questionData);
    return response.data;
  },

  removeQuestionFromBank: async (bankId, questionId) => {
    const response = await api.delete(`/admin/question-banks/${bankId}/questions/${questionId}`);
    return response.data;
  },

  addQuestionsToBankBulk: async (bankId, questions = []) => {
    const response = await api.post(`/admin/question-banks/${bankId}/questions/bulk`, {
      questions,
    });
    return response.data;
  },

  previewQuestionsWithVolt: async (bankId, payload = {}) => {
    assertVoltEnabled();
    const response = await api.post(`/admin/question-banks/${bankId}/ai/preview`, payload, {
      timeout: parseInt(import.meta.env.VITE_AI_API_TIMEOUT || '120000', 10),
    });
    return response.data;
  },

  // Events
  getEvents: async (filters = {}) => {
    const response = await api.get('/admin/events', { params: filters });
    return response.data;
  },
  
  getEvent: async (id) => {
    const response = await api.get(`/admin/events/${id}`);
    return response.data;
  },

  /** Tabelul de evidență a prezenței la evenimente (.xlsx), pe an, lună sau perioadă. */
  downloadEventAttendanceReport: (period) => downloadPeriodReport('/admin/events/attendance-report', 'Prezenta_evenimente', period),

  /** Raportul pe instruire (.xlsx), pe an, lună sau perioadă: o foaie pe echipă, cursurile grupate pe luni. */
  downloadTrainingReport: (period) => downloadPeriodReport('/admin/reports/training', 'Raport_instruire', period),

  getEventQuestions: async (id) => {
    const response = await api.get(`/admin/events/${id}/questions`);
    return response.data;
  },
  
  createEvent: async (eventData) => {
    await ensureApiCsrfCookie();
    const response = await api.post('/admin/events', eventData);
    return response.data;
  },
  
  updateEvent: async (id, eventData) => {
    await ensureApiCsrfCookie();
    const response = await api.put(`/admin/events/${id}`, eventData);
    return response.data;
  },
  
  deleteEvent: async (id) => {
    await ensureApiCsrfCookie();
    const response = await api.delete(`/admin/events/${id}`);
    return response.data;
  },
  
  /** Cursanții neînscriși la eveniment, după nume sau email (pentru adăugarea manuală). */
  searchEventParticipantCandidates: async (eventId, search) => {
    const response = await api.get(`/admin/events/${eventId}/participants/candidates`, { params: { search } });
    return Array.isArray(response.data) ? response.data : [];
  },

  addEventParticipant: async (eventId, userId) => {
    await ensureApiCsrfCookie();
    const response = await api.post(`/admin/events/${eventId}/participants`, { user_id: userId });
    return response.data;
  },

  removeEventParticipant: async (eventId, userId) => {
    await ensureApiCsrfCookie();
    const response = await api.delete(`/admin/events/${eventId}/participants/${userId}`);
    return response.data;
  },

  setEventParticipantAttendance: async (eventId, userId, attended) => {
    await ensureApiCsrfCookie();
    const response = await api.put(`/admin/events/${eventId}/participants/${userId}/attendance`, {
      attended,
    });
    return response.data;
  },

  // Teams
  getTeams: async () => {
    const response = await api.get('/admin/teams');
    return response.data;
  },
  
  createTeam: async (teamData) => {
    const response = await api.post('/admin/teams', teamData);
    return response.data;
  },
  
  updateTeam: async (id, teamData) => {
    const response = await api.put(`/admin/teams/${id}`, teamData);
    return response.data;
  },
  
  deleteTeam: async (id) => {
    const response = await api.delete(`/admin/teams/${id}`);
    return response.data;
  },
  
  attachUsersToTeam: async (teamId, userIds) => {
    const response = await api.post(`/admin/teams/${teamId}/users`, { user_ids: userIds });
    return response.data;
  },
  
  attachCoursesToTeam: async (teamId, courseIds) => {
    const response = await api.post(`/admin/teams/${teamId}/courses`, { course_ids: courseIds });
    return response.data;
  },

  reorderTeams: async (teamIds) => {
    const response = await api.post('/admin/teams/reorder', { team_ids: teamIds });
    return response.data;
  },

  attachCoursesToTeamMember: async (teamId, userId, courseIds, options = {}) => {
    const response = await api.post(`/admin/teams/${teamId}/users/${userId}/courses/attach`, {
      course_ids: courseIds,
      ...options,
    });
    return response.data;
  },

  // Users
  getUsers: async (params = {}) => {
    const response = await api.get('/admin/users', { params });
    // Handle paginated response (Laravel returns {data: [...], current_page, etc.})
    // or plain array response
    const data = response.data;
    return Array.isArray(data) ? data : (data.data || []);
  },

  /** O pagină de utilizatori (căutare, filtre și sortare pe server) cu `total` și `last_page`. */
  // Stagiari: evidența stagiului peste contul de cursant
  getInternships: async (params = {}) => {
    const response = await api.get('/admin/internships', { params });
    return response.data;
  },

  /** Lista de stagiari, cu filtrele din pagină, ca .xlsx cu coloanele matricei de evidență. */
  downloadInternships: async (params = {}) => {
    const response = await api.get('/admin/internships/export', { params, responseType: 'blob', timeout: 2 * 60_000 });
    const url = URL.createObjectURL(response.data);
    const link = document.createElement('a');
    link.href = url;
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    link.download = `Stagiari_${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  getInternshipOptions: async () => {
    const response = await api.get('/admin/internships/options');
    return response.data;
  },

  getInternshipCandidates: async (search) => {
    const response = await api.get('/admin/internships/candidates', { params: { search } });
    return response.data;
  },

  getInternship: async (id) => {
    const response = await api.get(`/admin/internships/${id}`);
    return response.data;
  },

  createInternship: async (payload) => {
    await ensureApiCsrfCookie();
    const response = await api.post('/admin/internships', payload);
    return response.data;
  },

  updateInternship: async (id, payload) => {
    await ensureApiCsrfCookie();
    const response = await api.put(`/admin/internships/${id}`, payload);
    return response.data;
  },

  deleteInternship: async (id) => {
    await ensureApiCsrfCookie();
    const response = await api.delete(`/admin/internships/${id}`);
    return response.data;
  },

  // Grupe de stagiu: stagiarii grupați doar între ei, cu cursurile și testul final al grupei.
  /** `{ groups, ungrouped }`: grupele și câți stagiari în curs n-au încă grupă. */
  getInternshipGroups: async () => {
    const response = await api.get('/admin/internships/groups');
    return {
      groups: Array.isArray(response.data?.data) ? response.data.data : [],
      ungrouped: Number(response.data?.ungrouped || 0),
    };
  },

  createInternshipGroup: async (payload) => {
    await ensureApiCsrfCookie();
    const response = await api.post('/admin/internships/groups', payload);
    return response.data;
  },

  updateInternshipGroup: async (id, payload) => {
    await ensureApiCsrfCookie();
    const response = await api.put(`/admin/internships/groups/${id}`, payload);
    return response.data;
  },

  deleteInternshipGroup: async (id) => {
    await ensureApiCsrfCookie();
    const response = await api.delete(`/admin/internships/groups/${id}`);
    return response.data;
  },

  getUsersPage: async (params = {}) => {
    const response = await api.get('/admin/users', { params: { page: 1, per_page: 50, ...params } });
    return response.data;
  },
  
  getUser: async (id) => {
    const response = await api.get(`/admin/users/${id}`);
    return response.data;
  },

  markCourseCompleted: async (userId, courseId) => {
    const response = await api.post(`/admin/users/${userId}/courses/${courseId}/complete`);
    return response.data;
  },

  unmarkCourseCompleted: async (userId, courseId) => {
    const response = await api.delete(`/admin/users/${userId}/courses/${courseId}/complete`);
    return response.data;
  },

  grantTestExtraAttempt: async (userId, testId, courseId) => {
    const response = await api.post(`/admin/users/${userId}/tests/${testId}/extra-attempt`, {
      course_id: courseId || null,
    });
    return response.data;
  },
  
  createUser: async (userData) => {
    const response = await api.post('/admin/users', userData);
    return response.data;
  },
  
  updateUser: async (id, userData) => {
    const response = await api.put(`/admin/users/${id}`, userData);
    return response.data;
  },
  /** Suspendă contul (nu se mai poate autentifica). Motiv opțional. */
  suspendUser: async (id, reason = null) => {
    const response = await api.post(`/admin/users/${id}/suspend`, reason ? { reason } : {});
    return response.data;
  },
  activateUser: async (id) => {
    const response = await api.post(`/admin/users/${id}/activate`);
    return response.data;
  },
  /** Utilizatorul va trebui să-și schimbe parola la următoarea autentificare. */
  resetUserAccess: async (id) => {
    const response = await api.post(`/admin/users/${id}/reset-access`);
    return response.data;
  },
  
  deleteUser: async (id) => {
    const response = await api.delete(`/admin/users/${id}`);
    return response.data;
  },

  restoreUser: async (id) => {
    const response = await api.post(`/admin/users/${id}/restore`);
    return response.data;
  },

  forceDeleteUser: async (id) => {
    const response = await api.delete(`/admin/users/${id}/force`);
    return response.data;
  },

  sendExistingUserInvitation: async (id) => {
    const response = await api.post(`/admin/users/${id}/send-invitation`);
    return response.data;
  },

  approveUser: async (id) => {
    const response = await api.post(`/admin/users/${id}/approve`);
    return response.data;
  },

  rejectUser: async (id) => {
    const response = await api.post(`/admin/users/${id}/reject`);
    return response.data;
  },

  getUserInvitations: async () => {
    const response = await api.get('/admin/users/invitations');
    return response.data;
  },

  copyRegistrationLink: async () => {
    const response = await api.post('/admin/users/registration-link');
    return response.data;
  },

  sendUserInvitation: async (payload) => {
    const response = await api.post('/admin/users/invitations', payload);
    return response.data;
  },

  copyUserInvitationLink: async (id) => {
    const response = await api.post(`/admin/users/invitations/${id}/copy-link`);
    return response.data;
  },

  resendUserInvitation: async (id) => {
    const response = await api.post(`/admin/users/invitations/${id}/resend`);
    return response.data;
  },

  cancelUserInvitation: async (id) => {
    const response = await api.delete(`/admin/users/invitations/${id}`);
    return response.data;
  },

  removeCourse: async (userId, courseId) => {
    const response = await api.delete(`/admin/users/${userId}/courses/${courseId}`);
    return response.data;
  },

  // Team Members Management
  // Course Teams
  attachTeamsToCourse: async (courseId, teamIds) => {
    const response = await api.post(`/admin/courses/${courseId}/teams`, { team_ids: teamIds });
    return response.data;
  },

  getAssignableTeamsForCourse: async (courseId) => {
    const response = await api.get(`/admin/courses/${courseId}/assignable-teams`);
    return response.data;
  },

  getAssignableLearnersForCourse: async (courseId, params = {}) => {
    const response = await api.get(`/admin/courses/${courseId}/assignable-learners`, { params });
    return response.data;
  },

  attachLearnersToCourse: async (courseId, userIds, options = {}) => {
    const response = await api.post(`/admin/courses/${courseId}/learners`, {
      user_ids: userIds,
      ...options,
    });
    return response.data;
  },

  detachLearnerFromCourse: async (courseId, userId) => {
    const response = await api.delete(`/admin/courses/${courseId}/learners/${userId}`);
    return response.data;
  },

  // Categories are no longer supported

  // Activity Logs
  getActivityLogs: async (params = {}, { signal } = {}) => {
    const response = await api.get('/admin/activity-logs', {
      params,
      signal,
      timeout: parseInt(import.meta.env.VITE_ACTIVITY_LOGS_TIMEOUT || '30000', 10),
    });
    return response.data;
  },
  
  // Test Manual Review (Test model - standalone tests)
  getPendingTestReviews: async () => {
    const response = await api.get('/admin/tests/pending-reviews');
    return response.data;
  },

  getPendingTestReviewsCount: async () => {
    const response = await api.get('/admin/tests/pending-reviews/count');
    return Number(response.data?.count) || 0;
  },

  clearPendingTestReviews: async (olderThanDays = 30) => {
    const response = await api.post('/admin/tests/pending-reviews/clear', {
      older_than_days: olderThanDays,
    });
    return response.data;
  },

  submitTestManualReview: async (resultId, reviewScores, overallFeedback = '') => {
    const response = await api.post(`/admin/test-results/${resultId}/manual-review`, {
      manual_review_scores: reviewScores,
      overall_feedback: overallFeedback || undefined,
    });
    return response.data;
  },

  suggestTestManualReviewFeedback: async (resultId) => {
    const response = await api.post(`/admin/test-results/${resultId}/feedback-with-volt`);
    return response.data;
  },

  getTestResults: async (testId, params = {}, config = {}) => {
    const response = await api.get(`/admin/tests/${testId}/results`, { params, ...config });
    return response.data;
  },

  getTestStatisticsSummary: async (testId, params = {}, config = {}) => {
    const response = await api.get(`/admin/tests/${testId}/statistics`, { params, ...config });
    return response.data;
  },

  getTestQuestionAnalytics: async (testId, params = {}, config = {}) => {
    const response = await api.get(`/admin/tests/${testId}/question-analytics`, { params, ...config });
    return response.data;
  },

  getTestResultBreakdown: async (resultId) => {
    const response = await api.get(`/admin/test-results/${resultId}/breakdown`);
    return response.data;
  },

  updateTestResultScore: async (resultId, score, note = '') => {
    const response = await api.patch(`/admin/test-results/${resultId}/score`, {
      score,
      note: note || undefined,
    });
    return response.data;
  },

  getPendingExamReviews: async () => {
    const response = await api.get('/admin/exams/pending-reviews');
    return response.data;
  },

  getPendingExamReviewsCount: async () => {
    const response = await api.get('/admin/exams/pending-reviews/count');
    return Number(response.data?.count) || 0;
  },

  clearPendingExamReviews: async (olderThanDays = 30) => {
    const response = await api.post('/admin/exams/pending-reviews/clear', {
      older_than_days: olderThanDays,
    });
    return response.data;
  },

  submitExamManualReview: async (resultId, reviewScores, overallFeedback = '') => {
    const response = await api.post(`/admin/exam-results/${resultId}/manual-review`, {
      manual_review_scores: reviewScores,
      overall_feedback: overallFeedback || undefined,
    });
    return response.data;
  },

  updateExamResultScore: async (resultId, score, note = '') => {
    const response = await api.patch(`/admin/exam-results/${resultId}/score`, {
      score,
      note: note || undefined,
    });
    return response.data;
  },
  grantExamExtraAttempt: async (resultId) => {
    const response = await api.post(`/admin/exam-results/${resultId}/extra-attempt`);
    return response.data;
  },

  // Course Quick Actions
  // Course Bulk Actions
  getStatisticsCourseTestDetail: async (params = {}) => {
    const response = await api.get('/admin/statistics/course-test-detail', { params: { ...params, format: 'compact' } });
    return expandStatisticsReport(response.data);
  },

  generateStatisticsExportWithVolt: async (payload = {}) => {
    assertVoltEnabled();
    const response = await api.post('/admin/statistics/ai-export', payload, {
      timeout: parseInt(import.meta.env.VITE_AI_API_TIMEOUT || '120000', 10),
    });
    return response.data;
  },

  // Course Insights
  // Course Preview
  // ============================================================
  // Course Builder (Admin) - autosave + drag&drop orchestration
  // ============================================================
  getCourseBuilderStructure: async (courseId) => {
    const response = await api.get(`/admin/courses/${courseId}/builder/structure`, {
      params: { _t: Date.now() }, // evita cache-ul care poate returna ordinea veche
      timeout: parseInt(import.meta.env.VITE_BUILDER_API_TIMEOUT || '60000', 10),
    });
    return response.data;
  },

  patchCourseBuilderStructure: async (courseId, ops) => {
    const response = await api.patch(`/admin/courses/${courseId}/builder/structure`, { ops }, {
      timeout: parseInt(import.meta.env.VITE_BUILDER_API_TIMEOUT || '60000', 10),
    });
    return response.data;
  },

  builderCreateModule: async (courseId, moduleData) => {
    const response = await api.post(`/admin/courses/${courseId}/builder/modules`, moduleData);
    return response.data;
  },

  builderCreateLesson: async (courseId, lessonData) => {
    const response = await api.post(`/admin/courses/${courseId}/builder/lessons`, lessonData);
    return response.data;
  },

  builderUpdateLesson: async (courseId, lessonId, lessonData) => {
    const response = await api.put(`/admin/courses/${courseId}/builder/lessons/${lessonId}`, lessonData);
    return response.data;
  },

  /** Imagine din conținut fără curs (întrebări, lecții separate); se salvează ca fișier, nu base64. */
  uploadContentImage: async (file) => {
    const formData = new FormData();
    formData.append('file', file);
    const response = await api.post('/admin/content-images', formData);
    return response.data;
  },

  builderUploadContentFile: async (courseId, formData) => {
    const response = await api.post(`/admin/courses/${courseId}/builder/upload`, formData);
    return response.data;
  },

  builderValidateCourse: async (courseId) => {
    const response = await api.post(`/admin/courses/${courseId}/builder/validate`);
    return response.data;
  },

  builderQualityAuditCourse: async (courseId) => {
    const response = await api.post(`/admin/courses/${courseId}/builder/quality-audit`);
    return response.data;
  },

  builderPublishCourse: async (courseId, teamIds = [], options = {}) => {
    const response = await api.post(`/admin/courses/${courseId}/builder/publish`, {
      team_ids: teamIds,
      catalog_outside_map: Boolean(options.catalogOutsideMap),
      // la republicare: lecțiile noi bifate în fereastra de publicare (lipsă = toate cele noi)
      ...(Array.isArray(options.publishLessonIds) ? { publish_lesson_ids: options.publishLessonIds } : {}),
    });
    return response.data;
  },

  builderGetTests: async (courseId) => {
    const response = await api.get(`/admin/courses/${courseId}/builder/tests`);
    return response.data;
  },

  builderAttachTest: async (courseId, payload) => {
    const response = await api.post(`/admin/courses/${courseId}/builder/tests/attach`, payload);
    return response.data;
  },

  builderDetachTest: async (courseId, testId, payload = {}) => {
    const response = await api.post(`/admin/courses/${courseId}/builder/tests/${testId}/detach`, payload);
    return response.data;
  },

  // Module Management
  reorderModules: async (courseId, moduleIds) => {
    const response = await api.post(`/admin/courses/${courseId}/modules/reorder`, {
      module_ids: moduleIds,
    });
    return response.data;
  },

  // Settings
  getSettings: async () => {
    const response = await api.get('/admin/settings');
    return response.data;
  },
  updateSettings: async (settingsData) => {
    const response = await api.put('/admin/settings', settingsData);
    return response.data;
  },

  // Export & Backup
  /**
   * Exportul se generează în coadă pe server: pornește, verifică statusul la 2 s și întoarce fișierul (Blob).
   */
  exportData: async ({ pollMs = 2000, timeoutMs = 10 * 60_000 } = {}) => {
    const started = await api.post('/admin/export');
    const exportId = started.data?.id;
    const deadline = Date.now() + timeoutMs;
    let status = started.data?.status;
    while (status !== 'ready') {
      if (status === 'failed') throw new Error('Exportul nu a putut fi generat.');
      if (Date.now() > deadline) throw new Error('Exportul durează prea mult. Încearcă din nou mai târziu.');
      await new Promise((resolve) => setTimeout(resolve, pollMs));
      status = (await api.get(`/admin/export/${exportId}`)).data?.status;
    }
    const file = await api.get(`/admin/export/${exportId}/download`, { responseType: 'blob', timeout: 5 * 60_000 });
    return file.data;
  },
  
  // System
  clearCache: async () => {
    const response = await api.post('/admin/system/clear-cache');
    return response.data;
  },
  
  // Import Backup
  importBackup: async (file) => {
    const formData = new FormData();
    formData.append('backup_file', file);
    const response = await api.post('/admin/import', formData, { timeout: 5 * 60_000 });
    return response.data;
  },
};

export const messagesService = {
  getUnreadCount: async () => {
    try {
      const response = await api.get('/messages/unread-count');
      return response.data?.data?.unreadCount ?? response.data?.unreadCount ?? 0;
    } catch (error) {
      if (error.response?.status === 404) {
        return 0;
      }
      throw error;
    }
  },

  // Get all conversations for the current user
  getConversations: async (options = {}) => {
    try {
      const response = await api.get('/messages/conversations', {
        params: options,
      });
      return response.data?.data || response.data || [];
    } catch (error) {
      // If endpoint doesn't exist yet, return empty array (will use mock data)
      if (error.response?.status === 404) {
        return [];
      }
      throw error;
    }
  },

  // Get messages for a specific conversation
  getMessages: async (conversationId) => {
    try {
      const response = await api.get(`/messages/conversations/${conversationId}/messages`);
      return response.data?.data || response.data || [];
    } catch (error) {
      if (error.response?.status === 404) {
        return [];
      }
      throw error;
    }
  },

  // Send a message
  sendMessage: async (conversationId, content, format = 'text') => {
    const response = await api.post(`/messages/conversations/${conversationId}/messages`, {
      content,
      format,
    });
    return response.data?.data || response.data;
  },

  // Who saw a message the current user sent, and when
  getMessageReads: async (conversationId, messageId) => {
    const response = await api.get(`/messages/conversations/${conversationId}/messages/${messageId}/reads`);
    return response.data?.data || response.data;
  },

  // Edit a message the current user sent
  editMessage: async (conversationId, messageId, content, format = 'text') => {
    const response = await api.patch(`/messages/conversations/${conversationId}/messages/${messageId}`, {
      content,
      format,
    });
    return response.data?.data || response.data;
  },

  // Create a new conversation
  createConversation: async (payloadOrParticipantId) => {
    const payload = typeof payloadOrParticipantId === 'object'
      ? payloadOrParticipantId
      : { participant_id: payloadOrParticipantId };
    const response = await api.post('/messages/conversations', payload);
    return response.data?.data || response.data;
  },

  getAudience: async () => {
    const response = await api.get('/messages/audience');
    return response.data?.data || response.data;
  },

  // Get available users for new conversation
  getAvailableUsers: async (query = '') => {
    try {
      const response = await api.get('/messages/available-users', {
        params: { q: query },
      });
      return response.data?.data || response.data || [];
    } catch (error) {
      if (error.response?.status === 404) {
        return [];
      }
      throw error;
    }
  },

  // Search conversations
  searchConversations: async (query) => {
    try {
      const response = await api.get('/messages/conversations/search', {
        params: { q: query },
      });
      return response.data?.data || response.data || [];
    } catch (error) {
      if (error.response?.status === 404) {
        return [];
      }
      throw error;
    }
  },

  // Mark messages as read
  markAsRead: async (conversationId) => {
    try {
      const response = await api.post(`/messages/conversations/${conversationId}/read`);
      return response.data;
    } catch (error) {
      // Silently fail if endpoint doesn't exist
      if (error.response?.status === 404 || error.response?.status === 429) {
        return { success: true };
      }
      throw error;
    }
  },

  getParticipants: async (conversationId) => {
    const response = await api.get(`/messages/conversations/${conversationId}/participants`);
    return response.data;
  },

  addParticipants: async (conversationId, userIds, { teamIds = [], includeEveryone = false } = {}) => {
    const response = await api.post(`/messages/conversations/${conversationId}/participants`, {
      user_ids: userIds,
      team_ids: teamIds,
      include_everyone: includeEveryone,
    });
    return response.data;
  },

  removeParticipant: async (conversationId, userId) => {
    const response = await api.delete(`/messages/conversations/${conversationId}/participants/${userId}`);
    return response.data;
  },

  updateGroupConversation: async (conversationId, name) => {
    const response = await api.patch(`/messages/conversations/${conversationId}`, { name });
    return response.data;
  },

  leaveGroup: async (conversationId) => {
    const response = await api.post(`/messages/conversations/${conversationId}/leave`);
    return response.data;
  },

  deleteConversation: async (conversationId) => {
    const response = await api.delete(`/messages/conversations/${conversationId}`);
    return response.data;
  },

  setParticipantGroupRole: async (conversationId, userId, groupRole) => {
    const response = await api.patch(
      `/messages/conversations/${conversationId}/participants/${userId}`,
      { group_role: groupRole },
    );
    return response.data;
  },
};
