<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Event;
use App\Models\EventQuestion;
use Carbon\Carbon;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use App\Support\SchemaCache;

class EventController extends Controller
{
    /**
     * List all published events (user-side)
     */
    public function index(Request $request)
    {
        $now = now();
        $isHistory = in_array($request->date_filter, ['past', 'completed'], true);
        $query = Event::with($this->publicRelations())
            ->whereNotIn('status', ['draft', 'cancelled']);

        if ($isHistory) {
            $query->past($now);
        } else {
            $query->active($now);
        }

        if (SchemaCache::hasTable('event_team')) {
            $query->with('teams:id,name');
        }
        // Echipa se filtrează în interogare, înainte de paginare: filtrată după, o pagină de 20 plină cu
        // evenimentele altor echipe ascundea evenimentele cursantului de pe paginile următoare.
        $this->applyAudienceScope($query, Auth::user());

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

        if ($request->date_filter === 'upcoming') {
            $query->where('start_date', '>', $now);
        } elseif ($request->date_filter === 'live') {
            $query->where('start_date', '<=', $now)->where('end_date', '>=', $now);
        }

        // Sort
        $sortBy = in_array($request->get('sort_by'), ['start_date', 'end_date', 'title', 'created_at'], true)
            ? $request->get('sort_by')
            : 'start_date';
        $sortDirection = strtolower((string) $request->get('sort_direction', $isHistory ? 'desc' : 'asc')) === 'desc'
            ? 'desc'
            : 'asc';

        $query->orderBy($sortBy, $sortDirection)->orderBy('id', $sortDirection);

        $perPage = min(max((int) $request->get('per_page', 20), 1), 100);
        $events = $query->paginate($perPage);

        $user = Auth::user();
        $userTeamIds = $user && method_exists($user, 'teams')
            ? $user->teams()->pluck('teams.id')->all()
            : [];

        $events->setCollection(
            $events->getCollection()
                ->filter(fn ($event) => $this->eventVisibleToUser($event, $user, $userTeamIds))
                ->values()
        );

        // Add user-specific data if authenticated
        if (Auth::check()) {
            $events->getCollection()->transform(function($event) {
                $event = $this->addUserEventData($event);
                $event = $this->hideRestrictedEventLinks($event);
                $event->is_upcoming = $event->is_upcoming;
                $event->is_live = $event->is_live;
                $event->is_completed = $event->is_completed;
                return $event;
            });
        } else {
            $events->getCollection()->transform(function($event) {
                $event = $this->hideRestrictedEventLinks($event);
                $event->is_upcoming = $event->is_upcoming;
                $event->is_live = $event->is_live;
                $event->is_completed = $event->is_completed;
                return $event;
            });
        }

        return response()->json($events);
    }

    /**
     * Show event details (user-side)
     */
    public function show($id)
    {
        $query = Event::with($this->publicRelations())
            ->whereIn('status', ['published', 'upcoming', 'live', 'completed']);
        $this->applyAudienceScope($query, Auth::user());
        $event = $query->findOrFail($id);

        // Return raw datetime values
        $event->start_date = $event->getRawOriginal('start_date') ?? $event->start_date;
        $event->end_date = $event->getRawOriginal('end_date') ?? $event->end_date;

        // Add user-specific data if authenticated
        if (Auth::check()) {
            $event = $this->addUserEventData($event);
        }

        $event = $this->hideRestrictedEventLinks($event);

        // Add public metrics
        $event->is_full = $event->is_full;
        $event->is_upcoming = $event->is_upcoming;
        $event->is_live = $event->is_live;
        $event->is_completed = $event->is_completed;
        $event->available_spots = $event->max_capacity 
            ? max(0, $event->max_capacity - $event->registrations_count)
            : null;

        return response()->json($event);
    }

    /**
     * Register user for event
     */
    public function register(Request $request, $id)
    {
        $user = Auth::user();

        if (! SchemaCache::hasTable('event_user')) {
            return response()->json(['message' => 'Înscrierea nu este disponibilă'], 400);
        }

        try {
            [$event, $enrolledCount] = DB::transaction(function () use ($id, $user) {
                $event = Event::where(function ($q) {
                    $q->where('status', 'published')->orWhere('status', 'upcoming');
                })->lockForUpdate()->findOrFail($id);

                // Aceleași reguli ca lista: doar evenimentele echipei lui și doar cele neterminate.
                if (SchemaCache::hasTable('event_team')) {
                    $event->load('teams:id');
                }
                $userTeamIds = $user->teams()->pluck('teams.id')->all();
                if (! $this->eventVisibleToUser($event, $user, $userTeamIds)) {
                    abort(404);
                }
                if ($event->is_completed) {
                    abort(400, 'Evenimentul s-a încheiat');
                }

                $block = $this->registrationBlockReason($event, $user);
                if ($block) {
                    abort(400, $block);
                }

                $this->storeRegistration($event, $user);
                $enrolled = 1 + $this->enrollSameDayEvents($event, $user, $userTeamIds);

                return [$event->fresh(), $enrolled];
            });
        } catch (\Symfony\Component\HttpKernel\Exception\HttpException $e) {
            return response()->json(['message' => $e->getMessage()], $e->getStatusCode());
        }

        return response()->json([
            'message' => $enrolledCount > 1
                ? 'Te-ai înscris la evenimentele din această zi'
                : 'Te-ai înscris cu succes la eveniment',
            'enrolled_count' => $enrolledCount,
            'event' => $this->addUserEventData($event),
        ]);
    }

    /**
     * Cancel the authenticated user's own registration
     */
    public function cancelRegistration(Request $request, $id)
    {
        $user = Auth::user();

        if (! SchemaCache::hasTable('event_user')) {
            return response()->json(['message' => 'Înscrierea nu este disponibilă'], 400);
        }

        try {
            $event = DB::transaction(function () use ($id, $user) {
                $event = Event::lockForUpdate()->findOrFail($id);

                if ($event->status === 'cancelled' || $event->is_completed) {
                    abort(400, 'Nu poți anula înscrierea la acest eveniment');
                }

                $existing = DB::table('event_user')
                    ->where('event_id', $event->id)
                    ->where('user_id', $user->id)
                    ->where('registered', true)
                    ->first();

                if (! $existing) {
                    abort(400, 'Nu ești înscris la acest eveniment');
                }

                DB::table('event_user')
                    ->where('event_id', $event->id)
                    ->where('user_id', $user->id)
                    ->update([
                        'registered' => false,
                        'registered_at' => null,
                        'updated_at' => now(),
                    ]);

                $event->updateKPIs();

                return $event->fresh();
            });
        } catch (\Symfony\Component\HttpKernel\Exception\HttpException $e) {
            return response()->json(['message' => $e->getMessage()], $e->getStatusCode());
        }

        return response()->json([
            'message' => 'Înscriere anulată',
            'event' => $this->addUserEventData($event),
        ]);
    }

    /**
     * Elevul lasă o întrebare la tema evenimentului. Lista o vede doar administratorul.
     */
    public function ask(Request $request, $id)
    {
        $user = Auth::user();
        $event = Event::with('teams:id')
            ->whereIn('status', ['published', 'upcoming', 'live'])
            ->findOrFail($id);

        $teamIds = $user && method_exists($user, 'teams')
            ? $user->teams()->pluck('teams.id')->all()
            : [];
        if (! $this->eventVisibleToUser($event, $user, $teamIds)) {
            abort(404);
        }
        if ($event->is_completed) {
            abort(400, 'Evenimentul s-a încheiat');
        }

        $data = $request->validate([
            'body' => ['required', 'string', 'min:3', 'max:2000'],
        ]);

        $question = EventQuestion::create([
            'event_id' => $event->id,
            'user_id' => $user->id,
            'body' => trim($data['body']),
        ]);

        app(\App\Services\NotificationService::class)->notifyEventQuestion($user, $event, $question);

        return response()->json([
            'message' => 'Întrebarea a fost trimisă.',
            'id' => $question->id,
        ], 201);
    }

    /**
     * Celelalte evenimente deschise din aceeași zi calendaristică (ora locală salvată pe eveniment).
     * Un eveniment plin, încheiat sau din altă echipă rămâne neatinse.
     */
    private function enrollSameDayEvents(Event $event, $user, array $userTeamIds): int
    {
        $startRaw = (string) ($event->getRawOriginal('start_date') ?? $event->start_date);
        $day = substr($startRaw, 0, 10);
        if (! preg_match('/^\d{4}-\d{2}-\d{2}$/', $day)) {
            return 0;
        }
        $nextDay = Carbon::createFromFormat('Y-m-d', $day)->addDay()->format('Y-m-d');

        $others = Event::query()
            ->where(function ($q) {
                $q->where('status', 'published')->orWhere('status', 'upcoming');
            })
            ->where('id', '!=', $event->id)
            ->where('start_date', '>=', $day.' 00:00:00')
            ->where('start_date', '<', $nextDay.' 00:00:00')
            ->lockForUpdate()
            ->get();

        if (SchemaCache::hasTable('event_team')) {
            $others->load('teams:id');
        }

        $added = 0;
        foreach ($others as $other) {
            if (! $this->eventVisibleToUser($other, $user, $userTeamIds) || $other->is_completed) {
                continue;
            }
            if ($this->registrationBlockReason($other, $user)) {
                continue;
            }
            $this->storeRegistration($other, $user);
            $added++;
        }

        return $added;
    }

    /** Motivul pentru care utilizatorul nu poate fi înscris, sau null dacă înscrierea e permisă. */
    private function registrationBlockReason(Event $event, $user): ?string
    {
        $existing = DB::table('event_user')
            ->where('event_id', $event->id)
            ->where('user_id', $user->id)
            ->first();
        if ($existing && $existing->registered) {
            return 'Ești deja înscris la acest eveniment';
        }

        if ($event->access_type === 'course_included') {
            if (! $event->course_id) {
                return 'Evenimentul nu este asociat cu un curs';
            }
            if (SchemaCache::hasTable('course_user') && ! $this->userIsEnrolledInCourse($user->id, $event->course_id)) {
                return 'Trebuie să fii înscris la cursul asociat pentru a participa la acest eveniment';
            }
        }

        $registeredCount = (int) DB::table('event_user')
            ->where('event_id', $event->id)
            ->where('registered', true)
            ->count();
        if ($event->max_capacity && $registeredCount >= (int) $event->max_capacity) {
            return 'Evenimentul este plin';
        }

        return null;
    }

    private function userIsEnrolledInCourse(int $userId, int $courseId): bool
    {
        return DB::table('course_user')
            ->where('course_id', $courseId)
            ->where('user_id', $userId)
            ->where(function ($q) {
                if (SchemaCache::hasColumn('course_user', 'enrolled')) {
                    $q->where('enrolled', true);
                } else {
                    $q->whereNotNull('course_id');
                }
            })
            ->exists();
    }

    private function storeRegistration(Event $event, $user): void
    {
        DB::table('event_user')->updateOrInsert(
            [
                'event_id' => $event->id,
                'user_id' => $user->id,
            ],
            [
                'registered' => true,
                'registered_at' => now(),
                'updated_at' => now(),
            ]
        );
        $event->updateKPIs();
    }

    /**
     * Add user-specific data to event
     */
    private function addUserEventData($event)
    {
        if (!Auth::check() || !SchemaCache::hasTable('event_user')) {
            $event->user_registered = false;
            $event->user_attended = false;
            $event->user_watched_replay = false;
            return $event;
        }

        $user = Auth::user();
        $userEvent = DB::table('event_user')
            ->where('event_id', $event->id)
            ->where('user_id', $user->id)
            ->first();

        $event->user_registered = $userEvent ? (bool)$userEvent->registered : false;
        $event->user_attended = $userEvent ? (bool)$userEvent->attended : false;
        $event->user_watched_replay = $userEvent ? (bool)$userEvent->watched_replay : false;
        $event->user_registered_at = $userEvent ? $userEvent->registered_at : null;
        $event->user_attended_at = $userEvent ? $userEvent->attended_at : null;
        $event->user_replay_watched_at = $userEvent ? $userEvent->replay_watched_at : null;

        return $event;
    }

    private function userCanSeeEventLinks($event): bool
    {
        $user = Auth::user();
        if (! $user) {
            return false;
        }
        if (method_exists($user, 'isAdmin') && $user->isAdmin()) {
            return true;
        }
        if ((int) ($event->instructor_id ?? 0) === (int) $user->id) {
            return true;
        }
        if (! SchemaCache::hasTable('event_user')) {
            return false;
        }

        return DB::table('event_user')
            ->where('event_id', $event->id)
            ->where('user_id', $user->id)
            ->where('registered', true)
            ->exists();
    }

    /** Evenimentele se văd și fără login: din profesor pleacă doar numele și poza, iar cursul doar dacă e publicat. */
    private function publicRelations(): array
    {
        return [
            'instructor:id,name,avatar',
            'course' => fn ($course) => $course->select('id', 'title')->where('status', 'published'),
        ];
    }

    private function hideRestrictedEventLinks($event)
    {
        if ($this->userCanSeeEventLinks($event)) {
            return $event;
        }

        $event->live_link = null;
        $event->replay_url = null;
        $event->makeHidden(['live_link', 'replay_url']);

        return $event;
    }

    /** Evenimentele „doar pentru echipe” rămân doar dacă utilizatorul e într-una din ele (adminul le vede pe toate). */
    private function applyAudienceScope($query, $user): void
    {
        if (! SchemaCache::hasColumn('events', 'audience_type')) {
            return;
        }
        if ($user && method_exists($user, 'isAdmin') && $user->isAdmin()) {
            return;
        }
        $teamIds = $user && SchemaCache::hasTable('event_team')
            ? $user->teams()->pluck('teams.id')->all()
            : [];
        $query->where(function ($q) use ($teamIds) {
            $q->whereNull('audience_type')->orWhere('audience_type', '!=', 'teams');
            if ($teamIds !== []) {
                $q->orWhereHas('teams', fn ($t) => $t->whereIn('teams.id', $teamIds));
            }
        });
    }

    private function eventVisibleToUser($event, $user, array $userTeamIds): bool
    {
        $audience = SchemaCache::hasColumn('events', 'audience_type')
            ? ($event->audience_type ?? 'all')
            : 'all';
        if ($audience !== 'teams') {
            return true;
        }
        if (! $user) {
            return false;
        }
        if (method_exists($user, 'isAdmin') && $user->isAdmin()) {
            return true;
        }
        $eventTeamIds = $event->relationLoaded('teams')
            ? $event->teams->pluck('id')->all()
            : [];

        return count(array_intersect($eventTeamIds, $userTeamIds)) > 0;
    }
}
