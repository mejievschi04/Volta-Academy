<?php

namespace App\Services;

use App\Models\Course;
use App\Models\Internship;
use App\Models\InternshipGroup;
use App\Models\User;
use App\Support\SimpleXlsxWriter as X;
use Carbon\CarbonImmutable;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * Ce se vede despre un stagiu fără să fie completat de mână: câte cursuri din program sunt terminate,
 * nota la testul final și dacă stagiarul a intrat vreodată pe platformă.
 */
class InternshipService
{
    /**
     * @param  Collection<int, Internship>  $internships  cu user, team, group, mentor încărcate
     * @return list<array<string, mixed>>
     */
    public function rows(Collection $internships, ?CarbonImmutable $today = null): array
    {
        $today ??= CarbonImmutable::today();

        $programs = $this->programCourseIds($internships->pluck('group_id')->filter()->unique()->all());

        $userIds = $internships->pluck('user_id')->unique()->values();
        $completed = DB::table('course_user')
            ->whereIn('user_id', $userIds)
            ->whereNotNull('completed_at')
            ->get(['user_id', 'course_id'])
            ->groupBy('user_id')
            ->map(fn ($rows) => array_fill_keys($rows->pluck('course_id')->map(fn ($id) => (int) $id)->all(), true));

        $scores = $this->finalScores($internships);

        return $internships->map(function (Internship $internship) use ($programs, $completed, $scores, $today) {
            $group = $internship->group;
            $courseIds = $group ? ($programs[$group->id] ?? []) : [];
            $done = $completed[$internship->user_id] ?? [];
            $user = $internship->user;
            $due = $internship->due_at ? CarbonImmutable::parse($internship->due_at) : null;

            return [
                'id' => $internship->id,
                'user' => $user ? [
                    'id' => $user->id,
                    'name' => $user->name,
                    'email' => $user->email,
                    'status' => $user->status,
                    'never_logged_in' => $user->last_login_at === null,
                ] : null,
                'phone' => $internship->phone,
                'group' => $group ? ['id' => $group->id, 'name' => $group->name] : null,
                'team' => $internship->team ? ['id' => $internship->team->id, 'name' => $internship->team->name] : null,
                'final_team' => $internship->finalTeam ? ['id' => $internship->finalTeam->id, 'name' => $internship->finalTeam->name] : null,
                'position' => $internship->position,
                'sector' => $internship->sector,
                'status' => $internship->status,
                'final_test' => $this->finalLabel($group),
                'mentor' => $internship->mentor ? ['id' => $internship->mentor->id, 'name' => $internship->mentor->name] : null,
                'started_at' => $internship->started_at?->format('Y-m-d'),
                'due_at' => $internship->due_at?->format('Y-m-d'),
                'ended_at' => $internship->ended_at?->format('Y-m-d'),
                'notes' => $internship->notes,
                'progress' => $courseIds !== [] ? [
                    'completed' => count(array_filter($courseIds, fn ($id) => isset($done[$id]))),
                    'total' => count($courseIds),
                ] : null,
                'final_score' => $scores[$internship->id] ?? null,
                'overdue' => $internship->isOpen() && $due !== null && $due->lt($today),
            ];
        })->values()->all();
    }

    /**
     * Programul fiecărei grupe: cursurile ei publicate, în ordinea aleasă.
     *
     * @param  array<int>  $groupIds
     * @return array<int, list<int>>
     */
    public function programCourseIds(array $groupIds): array
    {
        $out = array_fill_keys(array_map('intval', $groupIds), []);
        if ($out === []) {
            return [];
        }

        $rows = DB::table('course_internship_group')
            ->join('courses', 'courses.id', '=', 'course_internship_group.course_id')
            ->whereIn('course_internship_group.internship_group_id', array_keys($out))
            ->where('courses.status', 'published')
            ->orderBy('course_internship_group.order')
            ->get(['course_internship_group.internship_group_id', 'course_internship_group.course_id']);
        foreach ($rows as $row) {
            $out[(int) $row->internship_group_id][] = (int) $row->course_id;
        }

        return $out;
    }

    /**
     * Stagiul se încheie singur („Finisat”) când stagiarul a terminat toate cursurile grupei
     * și a trecut testul final, dacă grupa are unul. Din acel moment e angajat obișnuit.
     *
     * @param  iterable<int>|null  $userIds  null = toți stagiarii în curs (verificarea periodică)
     * @return int câte stagii s-au încheiat
     */
    public function finishCompleted(?iterable $userIds = null): int
    {
        if (! \App\Support\SchemaCache::hasTable('internship_groups')) {
            return 0;
        }

        $open = Internship::query()
            ->whereIn('status', Internship::OPEN)
            ->whereNotNull('group_id')
            ->when($userIds !== null, fn ($q) => $q->whereIn('user_id', collect($userIds)->map(fn ($id) => (int) $id)->all()))
            ->with('group:id,final_test_id,final_exam_id,final_team_id')
            ->get();
        if ($open->isEmpty()) {
            return 0;
        }

        $programs = $this->programCourseIds($open->pluck('group_id')->unique()->all());
        $completed = DB::table('course_user')
            ->whereIn('user_id', $open->pluck('user_id')->unique())
            ->whereNotNull('completed_at')
            ->get(['user_id', 'course_id'])
            ->groupBy('user_id')
            ->map(fn ($rows) => $rows->pluck('course_id')->map(fn ($id) => (int) $id)->all());
        $attempts = $this->finalAttempts($open);

        $finished = 0;
        foreach ($open as $internship) {
            $courses = $programs[$internship->group_id] ?? [];
            $hasFinal = (bool) ($internship->group?->final_test_id || $internship->group?->final_exam_id);
            if ($courses === [] && ! $hasFinal) {
                continue; // grupa fără program: nu are ce trece
            }
            if (array_diff($courses, $completed[$internship->user_id] ?? []) !== []) {
                continue;
            }
            if ($hasFinal && ! collect($attempts[$internship->id] ?? [])->contains('passed', true)) {
                continue;
            }

            $note = $hasFinal
                ? 'Încheiat automat: a terminat cursurile grupei și a trecut evaluarea finală.'
                : 'Încheiat automat: a terminat cursurile grupei.';
            DB::transaction(function () use ($internship, $note) {
                $from = $internship->status;
                $internship->update(['status' => 'finished', 'ended_at' => now()->toDateString()]);
                $internship->statusChanges()->create([
                    'from_status' => $from,
                    'to_status' => 'finished',
                    'note' => $note,
                    'changed_by' => null,
                ]);
            });
            $this->joinFinalTeam($internship);
            app(NotificationService::class)->notifyInternshipFinished($internship);
            $finished++;
        }

        return $finished;
    }

    /**
     * Stagiul s-a încheiat cu „Finisat” (automat sau de admin): cursantul intră în echipa de final a grupei
     * și primește cursurile acelei echipe. Cursurile și progresul din stagiu rămân.
     */
    public function joinFinalTeam(Internship $internship): void
    {
        // echipa aleasă pentru stagiar are întâietate față de cea a grupei
        $teamId = $internship->final_team_id ?: $internship->group?->final_team_id;
        $user = $internship->user;
        if (! $teamId || $internship->status !== 'finished' || ! $user || $user->role !== 'student') {
            return;
        }
        // magazinul din evidență arată unde a ajuns, dacă nu era completat
        if (! $internship->team_id) {
            $internship->update(['team_id' => $teamId]);
        }
        $assignment = app(UserAssignedCoursesService::class);
        if (! $user->teams()->where('teams.id', $teamId)->exists()) {
            $user->teams()->attach($teamId);
            foreach (\App\Models\Team::find($teamId)?->courses()->get() ?? [] as $course) {
                $assignment->enrollStudentsInCourse($course, [$user->id], UserAssignedCoursesService::SOURCE_TEAM);
            }
        }

        // trece în echipa nouă: iese din celelalte, ca la scoaterea din echipă (pleacă doar cursurile
        // primite numai de la ele; cele date direct sau de grupa de stagiu rămân)
        $leftTeams = $user->teams()->where('teams.id', '!=', $teamId)->get();
        if ($leftTeams->isNotEmpty()) {
            $user->teams()->detach($leftTeams->pluck('id')->all());
            $user->unsetRelation('teams');
            foreach ($leftTeams as $team) {
                $assignment->revokeTeamOnlyEnrollmentsForUser($user, $team);
            }
        }
    }

    /** După un curs terminat sau un test promovat; o eroare aici nu oprește învățarea. */
    public function finishCompletedQuietly(int $userId): void
    {
        try {
            $this->finishCompleted([$userId]);
        } catch (\Throwable $e) {
            report($e);
        }
    }

    /**
     * Cea mai bună notă la testul final; „În verificare” dacă singura încercare așteaptă corectare.
     *
     * @return array<int, array{percentage: float|null, passed: bool, pending_review: bool}>
     */
    private function finalScores(Collection $internships): array
    {
        $scores = [];
        foreach ($this->finalAttempts($internships) as $internshipId => $rows) {
            $best = null;
            $passed = false;
            $pending = false;
            foreach ($rows as $r) {
                if ($r['pending']) {
                    $pending = true;

                    continue;
                }
                if ($r['percentage'] === null) {
                    continue;
                }
                $best = max($best ?? 0.0, $r['percentage']);
                $passed = $passed || $r['passed'];
            }
            if ($best === null && ! $pending) {
                continue;
            }
            $scores[$internshipId] = [
                'percentage' => $best === null ? null : round($best, 1),
                'passed' => $passed,
                'pending_review' => $best === null && $pending,
            ];
        }

        return $scores;
    }

    /**
     * Încercările încheiate la evaluarea finală a grupei (test sau examen), pe stagiu.
     *
     * @param  Collection<int, Internship>  $internships  cu group încărcat
     * @return array<int, list<array{percentage: float|null, passed: bool, pending: bool}>>
     */
    private function finalAttempts(Collection $internships): array
    {
        $userIds = $internships->pluck('user_id')->unique()->values();
        $testIds = $internships->map(fn (Internship $i) => $i->group?->final_test_id)->filter()->unique()->values();
        $examIds = $internships->map(fn (Internship $i) => $i->group?->final_exam_id)->filter()->unique()->values();

        $tests = $testIds->isEmpty() ? collect() : DB::table('test_results')
            ->whereIn('test_id', $testIds)->whereIn('user_id', $userIds)
            ->whereNotIn('status', ['in_progress', 'expired'])
            ->get(['user_id', 'test_id', 'percentage', 'passed', 'status'])
            ->groupBy(fn ($r) => $r->user_id.':'.$r->test_id);
        $exams = $examIds->isEmpty() ? collect() : DB::table('exam_results')
            ->whereIn('exam_id', $examIds)->whereIn('user_id', $userIds)
            ->whereNotNull('completed_at')
            ->get(['user_id', 'exam_id', 'percentage', 'passed', 'needs_manual_review'])
            ->groupBy(fn ($r) => $r->user_id.':'.$r->exam_id);

        $out = [];
        foreach ($internships as $internship) {
            $group = $internship->group;
            if ($group?->final_test_id) {
                $rows = ($tests->get($internship->user_id.':'.$group->final_test_id) ?? collect())->map(fn ($r) => [
                    'percentage' => $r->percentage === null ? null : (float) $r->percentage,
                    'passed' => (bool) $r->passed,
                    'pending' => $r->status === 'pending_review',
                ]);
            } elseif ($group?->final_exam_id) {
                $rows = ($exams->get($internship->user_id.':'.$group->final_exam_id) ?? collect())->map(fn ($r) => [
                    'percentage' => $r->percentage === null ? null : (float) $r->percentage,
                    'passed' => (bool) $r->passed && ! $r->needs_manual_review,
                    'pending' => (bool) $r->needs_manual_review,
                ]);
            } else {
                continue;
            }
            if ($rows->isNotEmpty()) {
                $out[$internship->id] = $rows->values()->all();
            }
        }

        return $out;
    }

    /** @return array{id: int, title: string, type: string}|null */
    private function finalLabel(?InternshipGroup $group): ?array
    {
        if ($group?->finalTest) {
            return ['id' => $group->finalTest->id, 'title' => $group->finalTest->title, 'type' => 'test'];
        }
        if ($group?->finalExam) {
            return ['id' => $group->finalExam->id, 'title' => $group->finalExam->title, 'type' => 'exam'];
        }

        return null;
    }

    /**
     * Lista ca .xlsx, cu coloanele matricei de evidență folosite până acum.
     * „Sector” din matrice amesteca postul și sectorul; aici sunt două coloane. Statutul nu intră (decizia utilizatorului).
     *
     * @param  list<array<string, mixed>>  $rows  din rows()
     */
    public function writeXlsx(array $rows, string $path): void
    {
        $headers = [
            ['Nume / Prenume', 28], ['Telefon', 14], ['Email', 30], ['Grupă', 22], ['Magazin', 14], ['Post', 13], ['Sector', 18],
            ['Cursuri finisate', 11], ['Cursuri în program', 11], ['DDL', 12], ['Test Final Stagiu', 13],
            ['Responsabil', 20], ['Start', 12], ['Încheiat', 12], ['Note', 40],
        ];
        $x = new X('Stagiari');
        foreach ($headers as $col => [$title, $width]) {
            $x->set(0, $col, $title, X::STYLE_HEADER)->columnWidth($col, $width);
        }
        $x->rowHeight(0, 30)->freeze(1, 1);

        $date = fn (?string $value, bool $overdue = false) => $value
            ? [X::dateSerial($value), $overdue ? X::STYLE_DATE_OVERDUE : X::STYLE_DATE]
            : [null, X::STYLE_CELL];

        foreach ($rows as $i => $row) {
            $r = $i + 1;
            $score = $row['final_score'];
            $test = match (true) {
                $score !== null && $score['pending_review'] => ['În verificare', X::STYLE_STATUS],
                $score !== null => [round($score['percentage'] / 100, 4), $score['passed'] ? X::STYLE_PERCENT_PASSED : X::STYLE_PERCENT],
                (bool) ($row['user']['never_logged_in'] ?? false) => ['neaccesat', X::STYLE_STATUS_MISSING],
                default => [null, X::STYLE_CELL],
            };
            $cells = [
                [$row['user']['name'] ?? 'Cont șters', X::STYLE_CELL],
                [$row['phone'], X::STYLE_CELL],
                [$row['user']['email'] ?? null, X::STYLE_CELL],
                [$row['group']['name'] ?? null, X::STYLE_CELL],
                [$row['team']['name'] ?? null, X::STYLE_CELL],
                [Internship::POSITIONS[$row['position']] ?? $row['position'], X::STYLE_CELL],
                [$row['sector'] ? (Internship::SECTORS[$row['sector']] ?? $row['sector']) : null, X::STYLE_CELL],
                [$row['progress']['completed'] ?? null, X::STYLE_STATUS],
                [$row['progress']['total'] ?? null, X::STYLE_STATUS],
                $date($row['due_at'], $row['overdue']),
                $test,
                [$row['mentor']['name'] ?? null, X::STYLE_CELL],
                $date($row['started_at']),
                $date($row['ended_at']),
                [$row['notes'], X::STYLE_CELL],
            ];
            foreach ($cells as $col => [$value, $style]) {
                $x->set($r, $col, $value, $style);
            }
        }
        $x->autoFilter(0, 0, max(1, count($rows)), count($headers) - 1);
        $x->save($path);
    }

    /**
     * Stagiarul a intrat într-o grupă, a schimbat grupa sau stagiul a (re)pornit: primește programul grupei noi,
     * iar din grupa veche pierde doar cursurile primite prin ea și neîncepute. Un stagiu încheiat își păstrează cursurile.
     *
     * @return int câte cursuri are programul grupei în care e acum
     */
    public function syncMember(Internship $internship, ?int $previousGroupId, bool $wasOpen): int
    {
        $user = $internship->user;
        if (! $user || $user->role !== 'student' || ! $internship->isOpen()) {
            return 0;
        }

        $groupId = $internship->group_id ? (int) $internship->group_id : null;
        $programs = $this->programCourseIds(array_filter([$groupId, $previousGroupId]));
        $current = $groupId ? ($programs[$groupId] ?? []) : [];

        if ($wasOpen && $previousGroupId && $previousGroupId !== $groupId) {
            $this->revokeUnstarted($user, array_diff($programs[$previousGroupId] ?? [], $current));
        }
        if ($groupId === null || ($wasOpen && $previousGroupId === $groupId)) {
            return 0;
        }

        $this->enroll($user->id, $current);

        return count($current);
    }

    /**
     * Programul grupei s-a schimbat: stagiarii ei în curs primesc cursurile noi și pierd cele scoase, dacă nu le-au început.
     *
     * @param  list<int>  $before  programCourseIds() al grupei înainte de schimbare
     */
    public function syncGroupProgram(InternshipGroup $group, array $before): void
    {
        $after = $this->programCourseIds([$group->id])[$group->id] ?? [];
        $removed = array_values(array_diff($before, $after));
        $members = $group->internships()->whereIn('status', Internship::OPEN)->with('user')->get();

        foreach ($members as $internship) {
            if (! $internship->user || $internship->user->role !== 'student') {
                continue;
            }
            $this->enroll($internship->user_id, $after);
            $this->revokeUnstarted($internship->user, $removed);
        }
    }

    /** @param  list<int>  $courseIds */
    private function enroll(int $userId, array $courseIds): void
    {
        $assignment = app(UserAssignedCoursesService::class);
        foreach (Course::query()->whereIn('id', $courseIds)->where('status', 'published')->get() as $course) {
            $assignment->enrollStudentsInCourse($course, [$userId], UserAssignedCoursesService::SOURCE_INTERNSHIP);
        }
    }

    /**
     * Scoate cursurile primite doar prin grupa de stagiu și neîncepute. Cele începute, terminate
     * sau atribuite altfel (direct, prin echipă) rămân.
     *
     * @param  iterable<int>  $courseIds
     */
    private function revokeUnstarted(User $user, iterable $courseIds): void
    {
        $ids = collect($courseIds)->map(fn ($id) => (int) $id)->values()->all();
        if ($ids === []) {
            return;
        }

        $deleted = DB::table('course_user')
            ->where('user_id', $user->id)
            ->whereIn('course_id', $ids)
            ->where('assignment_source', UserAssignedCoursesService::SOURCE_INTERNSHIP)
            ->whereNull('completed_at')
            ->whereNull('started_at')
            ->where(fn ($q) => $q->whereNull('progress_percentage')->orWhere('progress_percentage', 0))
            ->whereNotExists(fn ($q) => $q->select(DB::raw(1))->from('lesson_progress')
                ->join('lessons', 'lessons.id', '=', 'lesson_progress.lesson_id')
                ->join('modules', 'modules.id', '=', 'lessons.module_id')
                ->whereColumn('modules.course_id', 'course_user.course_id')
                ->where('lesson_progress.user_id', $user->id))
            ->delete();

        if ($deleted > 0) {
            app(UserAssignedCoursesService::class)->forgetUserCourseCaches($user);
        }
    }
}
