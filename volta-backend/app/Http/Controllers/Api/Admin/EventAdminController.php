<?php

namespace App\Http\Controllers\Api\Admin;

use App\Http\Controllers\Controller;
use App\Models\Event;
use App\Models\User;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use App\Support\SchemaCache;

class EventAdminController extends Controller
{
    public function index(Request $request)
    {
        $query = Event::with(['instructor:id,name,email', 'course:id,title']);
        if (auth()->user()->isInstructor()) {
            $query->where('instructor_id', auth()->id());
        }

        // Search
        if ($request->has('search') && $request->search) {
            $search = $request->search;
            $query->where(function($q) use ($search) {
                $q->whereContainsText('title', $search)
                  ->orWhereContainsText('description', $search)
                  ->orWhereContainsText('short_description', $search)
                  ->orWhereHas('instructor', function($q) use ($search) {
                      $q->whereContainsText('name', $search);
                  });
            });
        }

        // Status filter
        if ($request->filled('status') && $request->status !== 'all') {
            if (SchemaCache::hasColumn('events', 'status')) {
                $status = $request->status;
                $now = now();

                if ($status === 'future') {
                    $query->where(function ($q) use ($now) {
                        $q->whereIn('status', ['published', 'upcoming', 'live'])
                            ->orWhere(function ($dateScoped) use ($now) {
                                $dateScoped->whereNotIn('status', ['draft', 'completed', 'cancelled'])
                                    ->where('end_date', '>=', $now);
                            });
                    });
                } elseif ($status === 'completed') {
                    $query->where(function ($q) use ($now) {
                        $q->where('status', 'completed')
                            ->orWhere(function ($dateScoped) use ($now) {
                                $dateScoped->whereNotIn('status', ['draft', 'cancelled'])
                                    ->where('end_date', '<', $now);
                            });
                    });
                } else {
                    $query->where('status', $status);
                }
            }
        } elseif (SchemaCache::hasColumn('events', 'status')) {
            // Default admin list: no drafts (evenimentele noi se publică automat)
            $query->whereNotIn('status', ['draft']);
        }

        if ($request->date_filter === 'past') {
            $query->past(now());
        } elseif ($request->date_filter === 'active') {
            $query->active(now());
        }

        // Type filter
        if ($request->has('type') && $request->type !== 'all') {
            $query->where('type', $request->type);
        }

        // Access type filter
        if ($request->has('access_type') && $request->access_type !== 'all') {
            if (SchemaCache::hasColumn('events', 'access_type')) {
                $query->where('access_type', $request->access_type);
            }
        }

        // Instructor filter
        if ($request->has('instructor') && $request->instructor) {
            if (SchemaCache::hasColumn('events', 'instructor_id')) {
                $query->where('instructor_id', $request->instructor);
            }
        }

        // Date range filter
        if ($request->has('date_from')) {
            $query->where('start_date', '>=', $request->date_from);
        }
        if ($request->has('date_to')) {
            $query->where('start_date', '<=', $request->date_to);
        }

        // Sort
        $sortBy = $request->get('sort_by', 'start_date');
        $sortDirection = $request->get('sort_direction', 'asc');

        switch ($sortBy) {
            case 'registrations':
                $query->orderBy('registrations_count', $sortDirection);
                break;
            case 'attendance':
                $query->orderBy('attendance_count', $sortDirection);
                break;
            case 'title':
                $query->orderBy('title', $sortDirection);
                break;
            default:
                $query->orderBy($sortBy, $sortDirection);
        }

        $perPage = $request->get('per_page', 50);
        $events = $query->orderBy('id', $sortDirection)->paginate($perPage);

        // Add metrics to each event
        $events->getCollection()->transform(function($event) {
            return $this->addEventMetrics($event);
        });

        return response()->json($events);
    }

    public function show($id)
    {
        $event = Event::with(['instructor', 'course', 'registeredUsers', 'attendedUsers'])
            ->findOrFail($id);
        $this->ensureCanManageEvent($event);

        // Return raw datetime values without timezone conversion
        $event->start_date = $event->getRawOriginal('start_date') ?? $event->start_date;
        $event->end_date = $event->getRawOriginal('end_date') ?? $event->end_date;

        // Add detailed metrics
        $event = $this->addEventMetrics($event);

        // Add registration details
        $event->registration_rate = $event->registration_rate;
        $event->attendance_rate = $event->attendance_rate;
        $event->is_full = $event->is_full;
        $event->is_upcoming = $event->is_upcoming;
        $event->is_live = $event->is_live;
        $event->is_completed = $event->is_completed;

        return response()->json($event);
    }

    public function store(Request $request)
    {
        $this->normalizeOptionalUrls($request);

        $validated = $request->validate([
            'title' => 'required|string|max:255',
            'description' => 'nullable|string',
            'short_description' => 'nullable|string',
            'type' => 'required|string|in:live_online,physical,webinar,workshop',
            'status' => 'sometimes|string|in:draft,published,upcoming,live,completed,cancelled',
            'start_date' => 'required|date',
            'end_date' => 'required|date|after_or_equal:start_date',
            'timezone' => 'nullable|string|max:50',
            'location' => 'nullable|string|max:255',
            'live_link' => 'nullable|url|max:500',
            'max_capacity' => 'nullable|integer|min:1',
            'instructor_id' => 'nullable|exists:users,id',
            'access_type' => 'nullable|string|in:free,course_included',
            'price' => 'nullable|numeric|min:0',
            'currency' => 'nullable|string|max:3',
            'course_id' => 'nullable|exists:courses,id|required_if:access_type,course_included',
            'replay_url' => 'nullable|url|max:500',
            'thumbnail' => 'nullable|string|max:500',
            'audience_type' => 'nullable|string|in:all,teams',
            'team_ids' => 'nullable|array',
            'team_ids.*' => 'integer',
        ]);

        // Parse datetime
        if (isset($validated['start_date'])) {
            $validated['start_date'] = $this->parseLocalDateTime($validated['start_date']);
        }
        if (isset($validated['end_date'])) {
            $validated['end_date'] = $this->parseLocalDateTime($validated['end_date']);
        }

        // Evenimentele create din admin sunt întotdeauna publicate (vizibile pentru elevi)
        $validated['status'] = 'published';

        if (!isset($validated['timezone'])) {
            $validated['timezone'] = 'Europe/Chisinau';
        }
        if (!isset($validated['currency'])) {
            $validated['currency'] = 'RON';
        }
        if (!isset($validated['access_type'])) {
            $validated['access_type'] = 'free';
        }
        // Ensure price is 0 for free events
        if ($validated['access_type'] === 'free') {
            $validated['price'] = 0;
        }

        if (auth()->user()->isInstructor()) {
            $validated['instructor_id'] = auth()->id();
        }

        $event = Event::create($this->extractEventAttributes($validated));
        $this->syncEventAudience($event, $validated);
        $event->refresh();
        $event->load(['instructor', 'course']);

        // Return raw datetime values
        $event->start_date = $event->getRawOriginal('start_date') ?? $event->start_date;
        $event->end_date = $event->getRawOriginal('end_date') ?? $event->end_date;

        return response()->json([
            'message' => 'Eveniment creat cu succes',
            'event' => $this->addEventMetrics($event),
        ], 201);
    }

    public function update(Request $request, $id)
    {
        $event = Event::findOrFail($id);
        $this->ensureCanManageEvent($event);

        $this->normalizeOptionalUrls($request);

        $validated = $request->validate([
            'title' => 'sometimes|required|string|max:255',
            'description' => 'nullable|string',
            'short_description' => 'nullable|string',
            'type' => 'sometimes|required|string|in:live_online,physical,webinar,workshop',
            'status' => 'sometimes|string|in:draft,published,upcoming,live,completed,cancelled',
            'start_date' => 'sometimes|required|date',
            'end_date' => 'sometimes|required|date|after_or_equal:start_date',
            'timezone' => 'nullable|string|max:50',
            'location' => 'nullable|string|max:255',
            'live_link' => 'nullable|url|max:500',
            'max_capacity' => 'nullable|integer|min:1',
            'instructor_id' => 'nullable|exists:users,id',
            'access_type' => 'sometimes|nullable|string|in:free,course_included',
            'price' => 'nullable|numeric|min:0',
            'currency' => 'nullable|string|max:3',
            'course_id' => 'nullable|exists:courses,id|required_if:access_type,course_included',
            'replay_url' => 'nullable|url|max:500',
            'thumbnail' => 'nullable|string|max:500',
            'audience_type' => 'nullable|string|in:all,teams',
            'team_ids' => 'nullable|array',
            'team_ids.*' => 'integer',
        ]);

        // Parse datetime
        if (isset($validated['start_date'])) {
            $validated['start_date'] = $this->parseLocalDateTime($validated['start_date']);
        }
        if (isset($validated['end_date'])) {
            $validated['end_date'] = $this->parseLocalDateTime($validated['end_date']);
        }

        // Set default values for update
        if (!isset($validated['access_type'])) {
            $validated['access_type'] = 'free';
        }
        // Ensure price is 0 for free events
        if ($validated['access_type'] === 'free') {
            $validated['price'] = 0;
        }

        if (auth()->user()->isInstructor()) {
            unset($validated['instructor_id']);
        }

        $event->update($this->extractEventAttributes($validated));
        $this->syncEventAudience($event, $validated);
        $event->refresh();
        $event->load(['instructor', 'course']);

        // Update KPI counts
        $event->updateKPIs();

        // Return raw datetime values
        $event->start_date = $event->getRawOriginal('start_date') ?? $event->start_date;
        $event->end_date = $event->getRawOriginal('end_date') ?? $event->end_date;

        return response()->json([
            'message' => 'Eveniment actualizat cu succes',
            'event' => $this->addEventMetrics($event),
        ]);
    }

    private function extractEventAttributes(array $validated): array
    {
        unset($validated['team_ids']);
        if (! SchemaCache::hasColumn('events', 'audience_type')) {
            unset($validated['audience_type']);
        } else {
            $validated['audience_type'] = ($validated['audience_type'] ?? 'all') === 'teams' ? 'teams' : 'all';
        }
        if (array_key_exists('description', $validated) && $validated['description'] === null) {
            $validated['description'] = '';
        }

        return $validated;
    }

    private function syncEventAudience(Event $event, array $validated): void
    {
        if (! SchemaCache::hasTable('event_team') || ! method_exists($event, 'teams')) {
            return;
        }
        $audience = $validated['audience_type'] ?? $event->audience_type ?? 'all';
        $teamIds = $audience === 'teams' ? array_values(array_unique(array_map('intval', $validated['team_ids'] ?? []))) : [];
        $event->teams()->sync($teamIds);
        if (SchemaCache::hasColumn('events', 'audience_type')) {
            $event->audience_type = $teamIds === [] ? 'all' : 'teams';
            $event->save();
        }
    }

    public function destroy($id)
    {
        $event = Event::findOrFail($id);
        $this->ensureCanManageEvent($event);
        $event->delete();

        return response()->json([
            'message' => 'Eveniment șters cu succes',
        ]);
    }

    /**
     * Admin marchează / elimină prezența unui participant înscris.
     */
    public function updateParticipantAttendance(Request $request, $id, $userId)
    {
        $event = Event::findOrFail($id);
        $this->ensureCanManageEvent($event);

        $validated = $request->validate([
            'attended' => 'required|boolean',
        ]);

        if (! SchemaCache::hasTable('event_user')) {
            return response()->json(['message' => 'Înregistrările nu sunt disponibile'], 400);
        }

        $registration = DB::table('event_user')
            ->where('event_id', $event->id)
            ->where('user_id', $userId)
            ->where('registered', true)
            ->first();

        if (! $registration) {
            return response()->json(['message' => 'Utilizatorul nu este înscris la acest eveniment'], 404);
        }

        $attended = (bool) $validated['attended'];
        DB::table('event_user')
            ->where('event_id', $event->id)
            ->where('user_id', $userId)
            ->update([
                'attended' => $attended,
                'attended_at' => $attended ? now() : null,
                'updated_at' => now(),
            ]);

        $event->updateKPIs();
        $event->refresh();
        $event->load(['registeredUsers']);

        return response()->json([
            'message' => $attended ? 'Prezență marcată' : 'Prezență eliminată',
            'registrations_count' => $event->registrations_count,
            'attendance_count' => $event->attendance_count,
            'registered_users' => $event->registeredUsers,
        ]);
    }

    /**
     * Cursanții pe care adminul îi poate pune manual în listă (cei neînscriși încă).
     */
    public function participantCandidates(Request $request, $id)
    {
        $event = Event::findOrFail($id);
        $this->ensureCanManageEvent($event);

        $search = trim((string) $request->query('search', ''));
        if ($search === '') {
            return response()->json([]);
        }

        $registeredIds = DB::table('event_user')
            ->where('event_id', $event->id)
            ->where('registered', true)
            ->pluck('user_id');

        $users = User::query()
            ->where(fn ($q) => $q->where('role', 'student')->orWhereNull('role'))
            ->where(fn ($q) => $q->where('status', 'active')->orWhereNull('status'))
            ->whereNotIn('id', $registeredIds)
            ->whereDirectorySearch($search)
            ->orderBy('name')
            ->limit(20)
            ->get(['id', 'name', 'email']);

        return response()->json($users);
    }

    /**
     * Adminul pune un cursant în lista înscrișilor, fără ca acesta să se înscrie singur.
     * Merge și după eveniment (ca să i se poată marca prezența) și peste locurile maxime.
     */
    public function addParticipant(Request $request, $id)
    {
        $event = Event::findOrFail($id);
        $this->ensureCanManageEvent($event);

        $validated = $request->validate([
            'user_id' => 'required|integer|exists:users,id',
        ]);

        $user = User::findOrFail($validated['user_id']);
        if (($user->role ?? 'student') !== 'student') {
            return response()->json(['message' => 'Doar cursanții pot fi adăugați la eveniment'], 422);
        }

        $alreadyRegistered = DB::table('event_user')
            ->where('event_id', $event->id)
            ->where('user_id', $user->id)
            ->where('registered', true)
            ->exists();
        if ($alreadyRegistered) {
            return response()->json(['message' => 'Cursantul este deja în listă'], 422);
        }

        DB::table('event_user')->updateOrInsert(
            ['event_id' => $event->id, 'user_id' => $user->id],
            ['registered' => true, 'registered_at' => now(), 'updated_at' => now()]
        );

        return $this->participantsResponse($event, 'Cursant adăugat în listă');
    }

    /**
     * Adminul scoate un cursant din lista înscrișilor (ca anularea înscrierii făcută de cursant).
     */
    public function removeParticipant($id, $userId)
    {
        $event = Event::findOrFail($id);
        $this->ensureCanManageEvent($event);

        $updated = DB::table('event_user')
            ->where('event_id', $event->id)
            ->where('user_id', $userId)
            ->where('registered', true)
            ->update([
                'registered' => false,
                'registered_at' => null,
                'attended' => false,
                'attended_at' => null,
                'updated_at' => now(),
            ]);
        if (! $updated) {
            return response()->json(['message' => 'Utilizatorul nu este înscris la acest eveniment'], 404);
        }

        return $this->participantsResponse($event, 'Cursant scos din listă');
    }

    private function participantsResponse(Event $event, string $message)
    {
        $event->updateKPIs();
        $event->refresh();
        $event->load(['registeredUsers']);

        return response()->json([
            'message' => $message,
            'registrations_count' => $event->registrations_count,
            'attendance_count' => $event->attendance_count,
            'registered_users' => $event->registeredUsers,
        ]);
    }

    /**
     * Add metrics to event
     */
    private function addEventMetrics($event)
    {
        // Update KPI counts if needed
        if (SchemaCache::hasTable('event_user')) {
            $event->registrations_count = DB::table('event_user')
                ->where('event_id', $event->id)
                ->where('registered', true)
                ->count();

            $event->attendance_count = DB::table('event_user')
                ->where('event_id', $event->id)
                ->where('attended', true)
                ->count();

            $event->replay_views_count = DB::table('event_user')
                ->where('event_id', $event->id)
                ->where('watched_replay', true)
                ->count();

            // Save if model is dirty
            if ($event->isDirty(['registrations_count', 'attendance_count', 'replay_views_count'])) {
                $event->save();
            }
        }

        if (SchemaCache::hasTable('event_team') && method_exists($event, 'teams')) {
            $event->loadMissing('teams:id,name');
            $event->setAttribute('team_ids', $event->teams->pluck('id')->values()->all());
        }

        return $event;
    }

    /**
     * Parse datetime-local format (YYYY-MM-DDTHH:mm) as-is without timezone conversion
     */
    private function parseLocalDateTime($dateTimeString)
    {
        if (preg_match('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/', $dateTimeString)) {
            return str_replace('T', ' ', $dateTimeString) . ':00';
        }
        return $dateTimeString;
    }

    public function questions($id)
    {
        if (! auth()->user()->isAdmin()) {
            abort(403, 'Doar administratorul poate vedea întrebările.');
        }

        $event = Event::findOrFail($id);
        $rows = $event->questions()
            ->with('user:id,name,email')
            ->latest()
            ->get()
            ->map(fn ($question) => [
                'id' => $question->id,
                'body' => $question->body,
                'created_at' => $question->created_at,
                'user' => [
                    'id' => $question->user?->id,
                    'name' => $question->user?->name,
                    'email' => $question->user?->email,
                ],
            ]);

        return response()->json(['data' => $rows]);
    }

    private function normalizeOptionalUrls(Request $request): void
    {
        $clean = [];
        foreach (['live_link', 'replay_url', 'thumbnail'] as $key) {
            if ($request->has($key) && $request->input($key) === '') {
                $clean[$key] = null;
            }
        }
        if ($clean !== []) {
            $request->merge($clean);
        }
    }

    /**
     * Tabelul de evidență a prezenței (.xlsx): angajații pe echipe × evenimentele anului.
     * Doar admin / analist: raportul arată toți angajații.
     */
    public function attendanceReport(Request $request, \App\Services\EventAttendanceReportService $report)
    {
        $user = $request->user();
        if (! $user || ! ($user->isAdmin() || $user->isAnalyst())) {
            abort(403, 'Doar administratorii pot descărca raportul de prezență.');
        }

        $validated = $request->validate([
            'year' => 'nullable|integer|min:2000|max:2100',
        ]);
        $year = (int) ($validated['year'] ?? now()->year);

        $path = tempnam(sys_get_temp_dir(), 'prezenta_');
        $report->writeXlsx($year, $path);

        return response()->download(
            $path,
            "Prezenta_evenimente_{$year}.xlsx",
            ['Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']
        )->deleteFileAfterSend(true);
    }

    private function ensureCanManageEvent(Event $event): void
    {
        $user = auth()->user();
        if (! $user) {
            abort(401);
        }
        if ($user->isAdmin() || $user->isAnalyst()) {
            return;
        }
        if ($user->isInstructor() && (int) $event->instructor_id === (int) $user->id) {
            return;
        }
        abort(403, 'Nu poți gestiona acest eveniment.');
    }
}
