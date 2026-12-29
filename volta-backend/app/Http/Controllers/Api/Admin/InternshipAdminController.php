<?php

namespace App\Http\Controllers\Api\Admin;

use App\Http\Controllers\Controller;
use App\Models\Course;
use App\Support\CourseMapBuckets;
use App\Models\Exam;
use App\Models\CourseMap;
use App\Models\Internship;
use App\Models\InternshipGroup;
use App\Models\Team;
use App\Models\Test;
use App\Models\User;
use App\Services\InternshipService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Evidența stagiarilor: înlocuiește matricea din Excel. Contul rămâne cursant; stagiul se pune peste el.
 */
class InternshipAdminController extends Controller
{
    private const RELATIONS = [
        'user:id,name,email,status,last_login_at',
        'team:id,name',
        'finalTeam:id,name',
        'group:id,name,final_test_id,final_exam_id,final_team_id',
        'group.finalTest:id,title',
        'group.finalExam:id,title',
        'mentor:id,name',
    ];

    public function __construct(private InternshipService $internships)
    {
    }

    public function index(Request $request): JsonResponse
    {
        // lista e mereu la zi: cine a trecut între timp (sau înainte să existe încheierea automată) iese acum
        $this->internships->finishCompleted();

        $query = $this->filtered($request);

        // numărătorile pe statut țin cont de celelalte filtre, nu și de statutul ales
        $counts = (clone $query)->reorder()->toBase()
            ->selectRaw('status, COUNT(*) as aggregate')
            ->groupBy('status')
            ->pluck('aggregate', 'status')
            ->map(fn ($count) => (int) $count);

        $this->filterStatus($query, $request);

        return response()->json([
            'data' => $this->internships->rows($query->get()),
            'counts' => $counts,
        ]);
    }

    /** Stagiarii din listă, cu aceleași filtre, ca .xlsx cu coloanele matricei de evidență. */
    public function export(Request $request)
    {
        $query = $this->filtered($request);
        $this->filterStatus($query, $request);

        $path = tempnam(sys_get_temp_dir(), 'stagiari_');
        $this->internships->writeXlsx($this->internships->rows($query->get()), $path);

        return response()->download(
            $path,
            'Stagiari_'.now()->format('Y-m-d').'.xlsx',
            ['Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']
        )->deleteFileAfterSend(true);
    }

    /** Filtrele listei în afară de statut: grupă, magazin, post, căutare după nume, email sau telefon. */
    private function filtered(Request $request)
    {
        $query = Internship::query()->with(self::RELATIONS)->orderByDesc('id');

        $group = (string) $request->query('group_id', '');
        if ($group === 'none') {
            $query->whereNull('group_id');
        } elseif (ctype_digit($group)) {
            $query->where('group_id', (int) $group);
        }

        $team = (string) $request->query('team_id', '');
        if (ctype_digit($team)) {
            $query->where('team_id', (int) $team);
        }
        $position = (string) $request->query('position', '');
        if (isset(Internship::POSITIONS[$position])) {
            $query->where('position', $position);
        }
        $search = trim((string) $request->query('search', ''));
        if ($search !== '') {
            $digits = preg_replace('/\D+/', '', $search);
            $query->where(function ($q) use ($search, $digits) {
                $q->whereHas('user', fn ($users) => $users->whereDirectorySearch($search));
                if (strlen($digits) >= 3) {
                    $q->orWhereRaw("REPLACE(REPLACE(REPLACE(COALESCE(phone, ''), ' ', ''), '-', ''), '+', '') LIKE ?", ['%'.$digits.'%']);
                }
            });
        }

        return $query;
    }

    private function filterStatus($query, Request $request): void
    {
        $status = (string) $request->query('status', '');
        if ($status === 'open') {
            $query->whereIn('status', Internship::OPEN);
        } elseif (isset(Internship::STATUSES[$status])) {
            $query->where('status', $status);
        }
    }

    /** Ce se poate alege în formulare: grupe, magazine, programe, cursuri, teste, responsabili și listele fixe. */
    public function options(): JsonResponse
    {
        return response()->json([
            'statuses' => Internship::STATUSES,
            'positions' => Internship::POSITIONS,
            'sectors' => Internship::SECTORS,
            'groups' => InternshipGroup::query()->orderByDesc('id')->get(['id', 'name', 'final_team_id']),
            'teams' => Team::query()->orderBy('sort_order')->orderBy('name')->get(['id', 'name']),
            'courses' => Course::query()->where('status', 'published')->orderBy('title')->get(['id', 'title']),
            // la grupă se pot adăuga dintr-o dată toate cursurile unei mape
            'course_maps' => CourseMap::query()->whereNotIn('id', CourseMapBuckets::defaultMapIds())
                ->with('courses:id')->orderBy('order')->orderBy('name')->get(['id', 'name'])
                ->map(fn (CourseMap $map) => ['id' => $map->id, 'name' => $map->name, 'course_ids' => $map->courses->pluck('id')->values()]),
            // evaluarea finală a grupei: doar examene de sine stătătoare și publicate (pagina Examene a cursantului).
            // Testele rămân în cursurile lor.
            'exams' => Exam::query()->whereNull('course_id')->where('status', 'published')->orderBy('title')->get(['id', 'title']),
            'mentors' => User::query()->whereIn('role', ['admin', 'instructor'])
                ->where(fn ($q) => $q->where('status', 'active')->orWhereNull('status'))
                ->orderBy('name')->get(['id', 'name']),
        ]);
    }

    /** Cursanți care pot începe un stagiu: fără un stagiu deschis. */
    public function candidates(Request $request): JsonResponse
    {
        $search = trim((string) $request->query('search', ''));
        if ($search === '') {
            return response()->json([]);
        }

        $users = User::query()
            ->where('role', 'student')
            ->whereDoesntHave('internships', fn ($q) => $q->whereIn('status', Internship::OPEN))
            ->whereDirectorySearch($search)
            ->with('teams:id,name')
            ->orderBy('name')
            ->limit(20)
            ->get(['id', 'name', 'email', 'status']);

        return response()->json($users->map(fn (User $user) => [
            'id' => $user->id,
            'name' => $user->name,
            'email' => $user->email,
            'team_id' => $user->teams->first()?->id,
            // contul se reactivează când pornește stagiul (ex. suspendat la un stagiu vechi)
            'suspended' => $user->status === 'suspended',
        ]));
    }

    public function show($id): JsonResponse
    {
        $internship = Internship::with(self::RELATIONS)->findOrFail($id);
        $history = $internship->statusChanges()->with('author:id,name')->get()->map(fn ($change) => [
            'id' => $change->id,
            'from_status' => $change->from_status,
            'to_status' => $change->to_status,
            'note' => $change->note,
            'author' => $change->author?->name,
            'created_at' => $change->created_at?->toIso8601String(),
        ]);
        $previous = Internship::query()
            ->where('user_id', $internship->user_id)
            ->where('id', '!=', $internship->id)
            ->with(self::RELATIONS)
            ->orderByDesc('id')
            ->get();

        return response()->json([
            'internship' => $this->internships->rows(collect([$internship]))[0],
            'history' => $history,
            'other_internships' => $this->internships->rows($previous),
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $this->validated($request, true);
        $user = User::findOrFail($data['user_id']);
        if ($user->role !== 'student') {
            return response()->json(['message' => 'Doar un cursant poate fi stagiar.'], 422);
        }
        if ($user->internships()->whereIn('status', Internship::OPEN)->exists()) {
            return response()->json(['message' => 'Cursantul are deja un stagiu în curs.'], 422);
        }

        // un stagiu nou are nevoie de cont activ, altfel stagiarul nu poate intra să-l facă
        // (ex. contul suspendat când s-a încheiat un stagiu vechi)
        if ($user->status === 'suspended') {
            $user->forceFill(['status' => 'active', 'suspended_reason' => null, 'suspended_until' => null])->save();
        }

        // magazinul necompletat se ia din echipa cursantului, dacă are una
        if (empty($data['team_id'])) {
            $data['team_id'] = $user->teams()->orderBy('teams.id')->value('teams.id');
        }

        // termenul necompletat se ia din grupă
        $group = InternshipGroup::find($data['group_id']);
        if (empty($data['due_at']) && $group?->due_at) {
            $data['due_at'] = $group->due_at->format('Y-m-d');
        }

        $internship = DB::transaction(function () use ($data, $request) {
            $internship = Internship::create([
                ...$data,
                'status' => $data['status'] ?? 'active',
                'started_at' => $data['started_at'] ?? now()->toDateString(),
                'created_by' => $request->user()->id,
            ]);
            $this->settleEndDate($internship);
            $internship->statusChanges()->create([
                'from_status' => null,
                'to_status' => $internship->status,
                'note' => $request->input('status_note'),
                'changed_by' => $request->user()->id,
            ]);

            return $internship;
        });

        $assigned = $this->internships->syncMember($internship, null, false);
        $this->internships->finishCompleted([$internship->user_id]);
        $internship->refresh();

        return response()->json([
            'internship' => $this->internships->rows(collect([$internship->load(self::RELATIONS)]))[0],
            'assigned_courses' => $assigned,
        ], 201);
    }

    public function update(Request $request, $id): JsonResponse
    {
        $internship = Internship::findOrFail($id);
        $data = $this->validated($request, false);
        $from = $internship->status;
        $groupBefore = $internship->group_id ? (int) $internship->group_id : null;

        if (($data['status'] ?? $from) !== $from && in_array($data['status'], Internship::OPEN, true)
            && Internship::query()->where('user_id', $internship->user_id)->where('id', '!=', $internship->id)
                ->whereIn('status', Internship::OPEN)->exists()) {
            return response()->json(['message' => 'Cursantul are deja alt stagiu în curs.'], 422);
        }

        DB::transaction(function () use ($internship, $data, $from, $request) {
            $internship->fill($data);
            $this->settleEndDate($internship);
            $internship->save();
            if ($internship->status !== $from) {
                $internship->statusChanges()->create([
                    'from_status' => $from,
                    'to_status' => $internship->status,
                    'note' => $request->input('status_note'),
                    'changed_by' => $request->user()->id,
                ]);
            }
        });

        // programul grupei se atribuie când stagiul (re)pornește sau trece în altă grupă
        $assigned = $this->internships->syncMember($internship, $groupBefore, in_array($from, Internship::OPEN, true));
        if ($internship->isOpen()) {
            $this->internships->finishCompleted([$internship->user_id]);
            $internship->refresh();
        } elseif ($internship->status === 'finished' && $from !== 'finished') {
            // încheiat de admin: intră și el în echipa de final a grupei
            $this->internships->joinFinalTeam($internship->load('group', 'user'));
            app(\App\Services\NotificationService::class)->notifyInternshipFinished($internship, exceptUserId: (int) $request->user()->id);
        }

        if (! $internship->isOpen() && $request->boolean('suspend_account')) {
            $user = $internship->user;
            if ($user && $user->role === 'student' && $user->status !== 'suspended') {
                $user->status = 'suspended';
                $user->suspended_reason = 'Stagiu: '.Internship::STATUSES[$internship->status];
                $user->save();
                $user->tokens()->delete();
            }
        }

        return response()->json([
            'internship' => $this->internships->rows(collect([$internship->load(self::RELATIONS)]))[0],
            'assigned_courses' => $assigned,
        ]);
    }

    /** Șterge doar evidența stagiului; contul și cursurile atribuite rămân. */
    public function destroy($id): JsonResponse
    {
        Internship::findOrFail($id)->delete();

        return response()->json(['message' => 'Stagiul a fost șters.']);
    }

    /** @return array<string, mixed> */
    private function validated(Request $request, bool $creating): array
    {
        $rules = [
            'phone' => ['nullable', 'string', 'max:32', 'regex:/^[0-9+()\-\s]*$/'],
            'group_id' => [$creating ? 'required' : 'sometimes', 'nullable', 'integer', 'exists:internship_groups,id'],
            'team_id' => ['nullable', 'integer', 'exists:teams,id'],
            'final_team_id' => ['nullable', 'integer', 'exists:teams,id'],
            'position' => [$creating ? 'required' : 'sometimes', Rule::in(array_keys(Internship::POSITIONS))],
            'sector' => ['nullable', Rule::in(array_keys(Internship::SECTORS))],
            'status' => ['sometimes', Rule::in(array_keys(Internship::STATUSES))],
            'mentor_id' => ['nullable', 'integer', Rule::exists('users', 'id')->whereIn('role', ['admin', 'instructor'])],
            'started_at' => ['nullable', 'date'],
            'due_at' => ['nullable', 'date', 'after_or_equal:started_at'],
            'notes' => ['nullable', 'string', 'max:5000'],
            'status_note' => ['nullable', 'string', 'max:500'],
            'suspend_account' => ['sometimes', 'boolean'],
        ];
        if ($creating) {
            $rules['user_id'] = ['required', 'integer', 'exists:users,id'];
        }

        $data = $request->validate($rules, [
            'due_at.after_or_equal' => 'Termenul nu poate fi înainte de start.',
            'group_id.required' => 'Alege grupa de stagiu.',
            'phone.regex' => 'Telefonul poate conține doar cifre, spații, +, - și paranteze.',
        ]);
        unset($data['status_note'], $data['suspend_account']);

        return $data;
    }

    /** Un stagiu încheiat primește data de final; redeschis, o pierde. */
    private function settleEndDate(Internship $internship): void
    {
        if ($internship->isOpen()) {
            $internship->ended_at = null;
        } elseif (! $internship->ended_at) {
            $internship->ended_at = now()->toDateString();
        }
    }
}
