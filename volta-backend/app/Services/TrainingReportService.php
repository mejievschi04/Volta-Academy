<?php

namespace App\Services;

use App\Support\SimpleXlsxWriter as X;
use Carbon\CarbonImmutable;
use App\Models\Internship;
use Illuminate\Support\Facades\DB;

/**
 * Raportul de instruire pe un an, ca tabelul „Raport pe instruire Academy Ocean”, dar ordonat:
 * o foaie pe echipă (angajații pe rânduri), cursurile pe coloane, grupate pe luna în care au fost lansate.
 * Celula = media notelor la testele cursului sau un status (Atribuit, În proces, Nu a accesat…).
 * Statusurile pe care platforma nu le știe (Concediu, Scutit, Stagiar) se completează de mână în Excel.
 */
class TrainingReportService
{
    public const NO_TEAM = 'Fără echipă';

    public const NOT_ASSIGNED = '–';

    public const ASSIGNED = 'Atribuit';

    public const IN_PROGRESS = 'În proces';

    public const IN_REVIEW = 'În verificare';

    public const NOT_ACCESSED = 'Nu a accesat';

    public const COMPLETED = 'Finalizat';

    private const MONTHS = [1 => 'Ianuarie', 'Februarie', 'Martie', 'Aprilie', 'Mai', 'Iunie', 'Iulie', 'August', 'Septembrie', 'Octombrie', 'Noiembrie', 'Decembrie'];

    /**
     * @return array{
     *   year: int,
     *   courses: list<array{id: int, title: string, launched_at: string, month: int}>,
     *   teams: list<array{team: string, members: list<array{id: int, name: string, cells: array<int, array{value: float|string, passed: bool}>}>}>
     * }
     */
    public function build(int $year, ?CarbonImmutable $now = null): array
    {
        $now ??= CarbonImmutable::now();
        $from = sprintf('%04d-01-01 00:00:00', $year);
        $to = sprintf('%04d-01-01 00:00:00', $year + 1);

        // Luna unui curs = luna în care a fost atribuit prima dată cuiva (lansarea lui).
        $launches = DB::table('course_user')
            ->join('courses', 'courses.id', '=', 'course_user.course_id')
            ->where(fn ($q) => $q->where('course_user.enrolled', true)->orWhereNull('course_user.enrolled'))
            ->groupBy('courses.id')
            ->havingRaw('MIN(course_user.assigned_at) >= ? AND MIN(course_user.assigned_at) < ?', [$from, $to])
            ->selectRaw('courses.id, courses.title, courses.settings, MIN(course_user.assigned_at) as launched_at')
            ->get()
            ->sortBy(fn ($c) => [(string) $c->launched_at, (int) $c->id])
            ->values();

        $courses = $launches->map(fn ($c) => [
            'id' => (int) $c->id,
            'title' => (string) $c->title,
            'launched_at' => (string) $c->launched_at,
            'month' => (int) date('n', strtotime((string) $c->launched_at)),
            'deadline' => $this->deadline($c->settings),
        ])->all();
        $courseIds = array_column($courses, 'id');

        $students = DB::table('users')
            ->whereNull('deleted_at')
            ->where(fn ($q) => $q->where('role', 'student')->orWhereNull('role'))
            ->where(fn ($q) => $q->whereNull('status')->orWhere('status', '!=', 'pending'))
            // stagiarii în curs au raportul lor, pe pagina Stagiari
            ->tap(fn ($q) => Internship::excludeOpenInterns($q))
            ->orderBy('name')
            ->get(['id', 'name']);
        $studentIds = $students->pluck('id')->map(fn ($id) => (int) $id)->all();

        $enrollments = [];
        if ($courseIds && $studentIds) {
            DB::table('course_user')
                ->whereIn('course_id', $courseIds)
                ->whereIn('user_id', $studentIds)
                ->where(fn ($q) => $q->where('enrolled', true)->orWhereNull('enrolled'))
                ->get(['course_id', 'user_id', 'started_at', 'completed_at', 'progress_percentage'])
                ->each(function ($e) use (&$enrollments) {
                    $enrollments[(int) $e->user_id][(int) $e->course_id] = $e;
                });
        }

        $testsByCourse = [];
        if ($courseIds) {
            DB::table('course_test')->whereIn('course_id', $courseIds)->get(['course_id', 'test_id'])
                ->each(function ($row) use (&$testsByCourse) {
                    $testsByCourse[(int) $row->course_id][(int) $row->test_id] = true;
                });
        }

        // Cea mai bună notă a fiecărui cursant la fiecare test din cursurile raportului.
        $best = [];
        $pendingReview = [];
        $attempted = [];
        $testIds = [];
        foreach ($testsByCourse as $tests) {
            $testIds += $tests;
        }
        $testIds = array_keys($testIds);
        if ($testIds && $enrollments) {
            DB::table('test_results')
                ->whereIn('test_id', $testIds)
                ->whereIn('user_id', array_keys($enrollments))
                ->get(['user_id', 'test_id', 'course_id', 'percentage', 'passed', 'status'])
                ->each(function ($r) use (&$best, &$pendingReview, &$attempted) {
                    $userId = (int) $r->user_id;
                    $testId = (int) $r->test_id;
                    $courseKey = $r->course_id === null ? 0 : (int) $r->course_id;
                    $attempted[$userId][$courseKey][$testId] = true;
                    if ($r->status === 'pending_review') {
                        $pendingReview[$userId][$courseKey][$testId] = true;
                    }
                    if (in_array($r->status, ['in_progress', 'pending_review', 'expired'], true) || $r->percentage === null) {
                        return;
                    }
                    $current = $best[$userId][$courseKey][$testId] ?? null;
                    $percentage = (float) $r->percentage;
                    if (! $current || $percentage > $current['percentage']) {
                        $best[$userId][$courseKey][$testId] = ['percentage' => $percentage, 'passed' => (bool) $r->passed || ($current['passed'] ?? false)];
                    } elseif ($r->passed) {
                        $best[$userId][$courseKey][$testId]['passed'] = true;
                    }
                });
        }

        $teams = $this->groupByTeam($students);
        $result = [];
        foreach ($teams as $team) {
            $members = [];
            foreach ($team['members'] as $member) {
                $cells = [];
                foreach ($courses as $course) {
                    $cells[$course['id']] = $this->cell(
                        $enrollments[$member['id']][$course['id']] ?? null,
                        array_keys($testsByCourse[$course['id']] ?? []),
                        $course,
                        $best[$member['id']] ?? [],
                        $pendingReview[$member['id']] ?? [],
                        $attempted[$member['id']] ?? [],
                        $now,
                    );
                }
                $members[] = ['id' => $member['id'], 'name' => $member['name'], 'cells' => $cells];
            }
            // Fără echipă apar doar cei care au cursuri în anul ales.
            if ($team['team'] === self::NO_TEAM) {
                $members = array_values(array_filter($members, fn ($m) => array_filter($m['cells'], fn ($c) => $c['value'] !== self::NOT_ASSIGNED)));
            }
            if ($members) {
                $result[] = ['team' => $team['team'], 'members' => $members];
            }
        }

        return [
            'year' => $year,
            'courses' => array_map(fn ($c) => array_diff_key($c, ['deadline' => true]), $courses),
            'teams' => $result,
        ];
    }

    /**
     * @param  list<int>  $testIds
     * @return array{value: float|string, passed: bool}
     */
    private function cell(?object $enrollment, array $testIds, array $course, array $best, array $pendingReview, array $attempted, CarbonImmutable $now): array
    {
        if (! $enrollment) {
            return ['value' => self::NOT_ASSIGNED, 'passed' => false];
        }

        // Rezultatele vechi n-au course_id: contează și ele pentru cursul din care fac parte testele.
        $pick = fn (array $byCourse, int $testId) => $byCourse[$course['id']][$testId] ?? $byCourse[0][$testId] ?? null;

        if ($testIds) {
            $scores = [];
            foreach ($testIds as $testId) {
                $scores[] = $pick($best, $testId);
            }
            if (! in_array(null, $scores, true)) {
                $average = array_sum(array_column($scores, 'percentage')) / count($scores);

                return [
                    'value' => round($average / 100, 4),
                    'passed' => ! in_array(false, array_column($scores, 'passed'), true),
                ];
            }
            foreach ($testIds as $testId) {
                if ($pick($pendingReview, $testId)) {
                    return ['value' => self::IN_REVIEW, 'passed' => false];
                }
            }
        }

        if ($enrollment->completed_at) {
            return ['value' => self::COMPLETED, 'passed' => true];
        }

        $touchedTest = false;
        foreach ($testIds as $testId) {
            $touchedTest = $touchedTest || (bool) $pick($attempted, $testId);
        }
        if ($enrollment->started_at || (int) $enrollment->progress_percentage > 0 || $touchedTest) {
            return ['value' => self::IN_PROGRESS, 'passed' => false];
        }

        $deadline = $course['deadline'];

        return ['value' => $deadline && $deadline->lessThan($now) ? self::NOT_ACCESSED : self::ASSIGNED, 'passed' => false];
    }

    private function deadline(?string $settings): ?CarbonImmutable
    {
        $value = json_decode((string) $settings, true)['deadline_at'] ?? null;
        if (! is_string($value) || trim($value) === '') {
            return null;
        }
        try {
            return CarbonImmutable::parse($value);
        } catch (\Throwable) {
            return null;
        }
    }

    /**
     * Fiecare angajat apare o singură dată: la prima lui echipă (ordinea echipelor din admin),
     * ca în raportul de prezență la evenimente.
     *
     * @return list<array{team: string, members: list<array{id: int, name: string}>}>
     */
    private function groupByTeam($students): array
    {
        $memberships = DB::table('team_user')
            ->join('teams', 'teams.id', '=', 'team_user.team_id')
            ->orderBy('teams.sort_order')
            ->orderBy('teams.name')
            ->get(['team_user.user_id', 'teams.id as team_id', 'teams.name as team_name']);
        $teamOrder = [];
        $teamOfUser = [];
        foreach ($memberships as $m) {
            $teamOrder[$m->team_id] ??= (string) $m->team_name;
            $teamOfUser[$m->user_id] ??= $m->team_id;
        }

        $byTeam = [];
        $noTeam = [];
        foreach ($students as $student) {
            $member = ['id' => (int) $student->id, 'name' => (string) $student->name];
            if (isset($teamOfUser[$student->id])) {
                $byTeam[$teamOfUser[$student->id]][] = $member;
            } else {
                $noTeam[] = $member;
            }
        }

        $groups = [];
        foreach ($teamOrder as $teamId => $name) {
            if (! empty($byTeam[$teamId])) {
                $groups[] = ['team' => $name, 'members' => $byTeam[$teamId]];
            }
        }
        if ($noTeam) {
            $groups[] = ['team' => self::NO_TEAM, 'members' => $noTeam];
        }

        return $groups;
    }

    /** Scrie raportul ca .xlsx la $path: foaia „Rezumat”, apoi câte o foaie pe echipă. */
    public function writeXlsx(int $year, string $path): void
    {
        $data = $this->build($year);
        $sheets = [$this->summarySheet($data)];
        foreach ($data['teams'] as $team) {
            $sheets[] = $this->teamSheet($data, $team);
        }
        X::saveWorkbook($sheets, $path);
    }

    private function teamSheet(array $data, array $team): X
    {
        // Pe foaia echipei intră doar cursurile atribuite cel puțin unui membru.
        $courses = array_values(array_filter($data['courses'], function ($course) use ($team) {
            foreach ($team['members'] as $member) {
                if ($member['cells'][$course['id']]['value'] !== self::NOT_ASSIGNED) {
                    return true;
                }
            }

            return false;
        }));

        $x = new X($team['team']);
        $x->set(0, 0, "Raport pe instruire · {$team['team']} · {$data['year']}", X::STYLE_TITLE);
        $x->set(1, 0, 'Nota = media celor mai bune rezultate la testele cursului (verde = promovat). '
            .'„–” = cursul nu i-a fost atribuit. Concediu, Scutit, Stagiar se completează manual.', X::STYLE_NOTE);

        $monthRow = 2;
        $header = 3;
        $x->set($monthRow, 0, 'Nume / Prenume', X::STYLE_HEADER)->set($header, 0, '', X::STYLE_HEADER)
            ->merge($monthRow, 0, $header, 0)
            ->columnWidth(0, 28)
            ->rowHeight($header, 66);

        if (! $courses) {
            $x->set($header + 1, 0, "Echipa nu are cursuri atribuite în {$data['year']}.", X::STYLE_NOTE);

            return $x;
        }

        $col = 1;
        foreach ($this->byMonth($courses) as $month => $monthCourses) {
            $first = $col;
            foreach ($monthCourses as $course) {
                $x->set($monthRow, $col, '', X::STYLE_GROUP)
                    ->set($header, $col, $course['title']."\n(".date('d.m.Y', strtotime($course['launched_at'])).')', X::STYLE_HEADER)
                    ->columnWidth($col, 16);
                $col++;
            }
            $x->set($monthRow, $first, self::MONTHS[$month].' '.$data['year'], X::STYLE_GROUP)->merge($monthRow, $first, $monthRow, $col - 1);
        }
        $x->freeze($header + 1, 1);

        $row = $header + 1;
        foreach ($team['members'] as $member) {
            $x->set($row, 0, $member['name'], X::STYLE_CELL);
            foreach ($courses as $i => $course) {
                $this->writeCell($x, $row, $i + 1, $member['cells'][$course['id']]);
            }
            $row++;
        }

        $x->set($row, 0, 'Media echipei', X::STYLE_TOTAL);
        foreach ($courses as $i => $course) {
            $scores = array_filter(array_map(fn ($m) => $m['cells'][$course['id']]['value'], $team['members']), 'is_float');
            $x->set($row, $i + 1, $scores ? round(array_sum($scores) / count($scores), 4) : '', $scores ? X::STYLE_PERCENT : X::STYLE_TOTAL);
        }

        return $x;
    }

    /** Echipă × lună: media notelor și câți au terminat din câți au primit cursurile lunii. */
    private function summarySheet(array $data): X
    {
        $x = new X('Rezumat');
        $x->set(0, 0, "Raport pe instruire · {$data['year']} · rezumat pe echipe și luni", X::STYLE_TITLE);
        $x->set(1, 0, 'Media = media notelor la cursurile lansate în lună. Finalizat = cursuri terminate din cele atribuite (cursant × curs).', X::STYLE_NOTE);
        $x->columnWidth(0, 24);

        $months = array_keys($this->byMonth($data['courses']));
        if (! $months || ! $data['teams']) {
            $x->set(3, 0, "Nu există cursuri atribuite în {$data['year']}.", X::STYLE_NOTE);

            return $x;
        }

        $courseMonth = array_column($data['courses'], 'month', 'id');
        $blocks = [['Media notelor', true], ['Finalizat / atribuit', false]];
        $row = 3;
        foreach ($blocks as [$label, $isAverage]) {
            $x->set($row, 0, $label, X::STYLE_HEADER);
            foreach ($months as $i => $month) {
                $x->set($row, $i + 1, self::MONTHS[$month], X::STYLE_HEADER)->columnWidth($i + 1, 14);
            }
            $row++;
            foreach ($data['teams'] as $team) {
                $x->set($row, 0, $team['team'], X::STYLE_CELL);
                foreach ($months as $i => $month) {
                    $scores = [];
                    $assigned = 0;
                    $done = 0;
                    foreach ($team['members'] as $member) {
                        foreach ($member['cells'] as $courseId => $cell) {
                            if ($courseMonth[$courseId] !== $month || $cell['value'] === self::NOT_ASSIGNED) {
                                continue;
                            }
                            $assigned++;
                            if (is_float($cell['value'])) {
                                $scores[] = $cell['value'];
                                $done++;
                            } elseif ($cell['value'] === self::COMPLETED) {
                                $done++;
                            }
                        }
                    }
                    if ($isAverage) {
                        $x->set($row, $i + 1, $scores ? round(array_sum($scores) / count($scores), 4) : ($assigned ? 'fără note' : ''), $scores ? X::STYLE_PERCENT : X::STYLE_STATUS);
                    } else {
                        $x->set($row, $i + 1, $assigned ? "{$done} / {$assigned}" : '', X::STYLE_STATUS);
                    }
                }
                $row++;
            }
            $row++;
        }

        return $x;
    }

    /** @return array<int, list<array>> luna => cursurile lansate atunci, în ordine */
    private function byMonth(array $courses): array
    {
        $months = [];
        foreach ($courses as $course) {
            $months[$course['month']][] = $course;
        }
        ksort($months);

        return $months;
    }

    private function writeCell(X $x, int $row, int $col, array $cell): void
    {
        $value = $cell['value'];
        if (is_float($value)) {
            $x->set($row, $col, $value, $cell['passed'] ? X::STYLE_PERCENT_PASSED : X::STYLE_PERCENT);
        } else {
            $x->set($row, $col, $value, $value === self::NOT_ACCESSED ? X::STYLE_STATUS_MISSING : X::STYLE_STATUS);
        }
    }
}
