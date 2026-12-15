<?php

namespace App\Services;

use App\Models\Course;
use App\Models\Internship;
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
     * @param  Collection<int, Internship>  $internships  cu user, team, courseMap, finalTest, mentor încărcate
     * @return list<array<string, mixed>>
     */
    public function rows(Collection $internships, ?CarbonImmutable $today = null): array
    {
        $today ??= CarbonImmutable::today();

        $mapIds = $internships->pluck('course_map_id')->filter()->unique()->values();
        // doar cursurile publicate din program contează, ca în restul statisticilor
        $coursesByMap = $mapIds->isEmpty() ? collect() : DB::table('course_map_course')
            ->join('courses', 'courses.id', '=', 'course_map_course.course_id')
            ->whereIn('course_map_course.course_map_id', $mapIds)
            ->where('courses.status', 'published')
            ->get(['course_map_course.course_map_id', 'course_map_course.course_id'])
            ->groupBy('course_map_id')
            ->map(fn ($rows) => $rows->pluck('course_id')->map(fn ($id) => (int) $id)->all());

        $userIds = $internships->pluck('user_id')->unique()->values();
        $completed = DB::table('course_user')
            ->whereIn('user_id', $userIds)
            ->whereNotNull('completed_at')
            ->get(['user_id', 'course_id'])
            ->groupBy('user_id')
            ->map(fn ($rows) => array_fill_keys($rows->pluck('course_id')->map(fn ($id) => (int) $id)->all(), true));

        $scores = $this->finalScores($internships);

        return $internships->map(function (Internship $internship) use ($coursesByMap, $completed, $scores, $today) {
            $courseIds = $internship->course_map_id ? ($coursesByMap[$internship->course_map_id] ?? []) : [];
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
                'team' => $internship->team ? ['id' => $internship->team->id, 'name' => $internship->team->name] : null,
                'position' => $internship->position,
                'sector' => $internship->sector,
                'status' => $internship->status,
                'course_map' => $internship->courseMap ? ['id' => $internship->courseMap->id, 'name' => $internship->courseMap->name] : null,
                'final_test' => $internship->finalTest ? ['id' => $internship->finalTest->id, 'title' => $internship->finalTest->title] : null,
                'mentor' => $internship->mentor ? ['id' => $internship->mentor->id, 'name' => $internship->mentor->name] : null,
                'started_at' => $internship->started_at?->format('Y-m-d'),
                'due_at' => $internship->due_at?->format('Y-m-d'),
                'ended_at' => $internship->ended_at?->format('Y-m-d'),
                'notes' => $internship->notes,
                'progress' => $internship->course_map_id ? [
                    'completed' => count(array_filter($courseIds, fn ($id) => isset($done[$id]))),
                    'total' => count($courseIds),
                ] : null,
                'final_score' => $scores[$internship->id] ?? null,
                'overdue' => $internship->isOpen() && $due !== null && $due->lt($today),
            ];
        })->values()->all();
    }

    /**
     * Cea mai bună notă la testul final; „În verificare” dacă singura încercare așteaptă corectare.
     *
     * @return array<int, array{percentage: float|null, passed: bool, pending_review: bool}>
     */
    private function finalScores(Collection $internships): array
    {
        $withTest = $internships->filter(fn (Internship $i) => $i->final_test_id);
        if ($withTest->isEmpty()) {
            return [];
        }

        $results = DB::table('test_results')
            ->whereIn('test_id', $withTest->pluck('final_test_id')->unique())
            ->whereIn('user_id', $withTest->pluck('user_id')->unique())
            ->get(['user_id', 'test_id', 'percentage', 'passed', 'status'])
            ->groupBy(fn ($r) => $r->user_id.':'.$r->test_id);

        $scores = [];
        foreach ($withTest as $internship) {
            $rows = $results->get($internship->user_id.':'.$internship->final_test_id);
            if (! $rows) {
                continue;
            }
            $best = null;
            $passed = false;
            $pending = false;
            foreach ($rows as $r) {
                if ($r->status === 'pending_review') {
                    $pending = true;
                }
                if (in_array($r->status, ['in_progress', 'pending_review', 'expired'], true) || $r->percentage === null) {
                    continue;
                }
                $best = max($best ?? 0.0, (float) $r->percentage);
                $passed = $passed || (bool) $r->passed;
            }
            if ($best === null && ! $pending) {
                continue;
            }
            $scores[$internship->id] = [
                'percentage' => $best === null ? null : round($best, 1),
                'passed' => $passed,
                'pending_review' => $best === null && $pending,
            ];
        }

        return $scores;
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
            ['Nume / Prenume', 28], ['Telefon', 14], ['Email', 30], ['Magazin', 14], ['Post', 13], ['Sector', 18],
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
     * Atribuie stagiarului cursurile publicate din program. Cursurile deja atribuite și progresul lor rămân.
     */
    public function assignProgram(Internship $internship): int
    {
        if (! $internship->course_map_id || ! $internship->isOpen()) {
            return 0;
        }
        $user = $internship->user;
        if (! $user || $user->role !== 'student') {
            return 0;
        }

        $courses = Course::query()
            ->whereIn('id', DB::table('course_map_course')->where('course_map_id', $internship->course_map_id)->pluck('course_id'))
            ->where('status', 'published')
            ->get();

        $assignment = app(UserAssignedCoursesService::class);
        foreach ($courses as $course) {
            $assignment->assignCourseDirectly($user, $course, [
                'is_mandatory' => true,
                'assigned_at' => now(),
                'enrolled' => true,
                'enrolled_at' => now(),
            ]);
        }

        return $courses->count();
    }
}
