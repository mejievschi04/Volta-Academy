<?php

namespace Tests\Feature;

use App\Models\Course;
use App\Models\CourseTest;
use App\Models\Team;
use App\Models\Test;
use App\Models\TestResult;
use App\Models\User;
use App\Services\TrainingReportService;
use App\Support\ReportPeriod;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;
use ZipArchive;

/**
 * Raportul pe instruire: o foaie pe echipă, cursurile grupate pe luna lansării, nota sau statusul în celulă.
 */
class TrainingReportTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();
        $this->admin = User::factory()->create(['role' => 'admin', 'status' => 'active', 'name' => 'Admin']);
    }

    private function student(string $name, ?Team $team): User
    {
        $user = User::factory()->create(['role' => 'student', 'status' => 'active', 'name' => $name]);
        if ($team) {
            $user->teams()->attach($team->id);
        }

        return $user;
    }

    private function course(string $title, ?string $deadline = null, int $tests = 1): array
    {
        $course = Course::factory()->published()->create(['title' => $title]);
        if ($deadline) {
            $course->settings = ['deadline_at' => $deadline];
            $course->save();
        }
        $testModels = [];
        for ($i = 0; $i < $tests; $i++) {
            $test = Test::factory()->published()->create();
            CourseTest::create(['course_id' => $course->id, 'test_id' => $test->id, 'scope' => 'course', 'required' => true, 'passing_score' => 70, 'order' => $i]);
            $testModels[] = $test;
        }

        return [$course, $testModels];
    }

    private function assign(Course $course, User $user, string $assignedAt, array $extra = []): void
    {
        DB::table('course_user')->insert(array_merge([
            'course_id' => $course->id, 'user_id' => $user->id, 'enrolled' => true,
            'assigned_at' => $assignedAt, 'enrolled_at' => $assignedAt, 'progress_percentage' => 0,
            'created_at' => now(), 'updated_at' => now(),
        ], $extra));
    }

    private function attempt(Test $test, Course $course, User $user, float $percentage, bool $passed, string $status = 'completed'): void
    {
        TestResult::create([
            'test_id' => $test->id, 'course_id' => $course->id, 'user_id' => $user->id,
            'score' => $percentage, 'max_score' => 100, 'percentage' => $percentage, 'passed' => $passed,
            'attempt_number' => 1, 'answers' => [], 'completed_at' => now(), 'status' => $status,
        ]);
    }

    public function test_cells_show_best_score_or_status_and_courses_are_grouped_by_launch_month(): void
    {
        $volta1 = Team::create(['name' => 'Volta 1', 'owner_id' => $this->admin->id, 'sort_order' => 1]);
        $volta2 = Team::create(['name' => 'Volta 2', 'owner_id' => $this->admin->id, 'sort_order' => 2]);
        $ana = $this->student('Ana', $volta1);
        $bogdan = $this->student('Bogdan', $volta1);
        $cristi = $this->student('Cristi', $volta2);
        $this->student('Fără cursuri', null);

        [$relee, [$releeTest]] = $this->course('Relee și contactoare', '2026-03-20');
        [$promo, [$promoTest]] = $this->course('Promo Black Friday', '2026-12-31');
        [$old] = $this->course('Curs din 2025');

        $this->assign($relee, $ana, '2026-03-05 09:00:00');
        $this->assign($relee, $bogdan, '2026-03-06 09:00:00');
        $this->assign($promo, $ana, '2026-11-20 09:00:00', ['started_at' => '2026-11-21 09:00:00']);
        $this->assign($promo, $bogdan, '2026-11-20 09:00:00');
        $this->assign($promo, $cristi, '2026-11-20 09:00:00');
        $this->assign($old, $ana, '2025-12-01 09:00:00');

        $this->attempt($releeTest, $relee, $ana, 60, false);
        $this->attempt($releeTest, $relee, $ana, 90, true);
        $this->attempt($promoTest, $promo, $cristi, 75, true);

        $data = app(TrainingReportService::class)->build(ReportPeriod::year(2026), CarbonImmutable::parse('2026-12-01'));

        $this->assertSame(['Relee și contactoare', 'Promo Black Friday'], array_column($data['courses'], 'title'));
        $this->assertSame([3, 11], array_column($data['courses'], 'month'));
        $this->assertSame(['Volta 1', 'Volta 2'], array_column($data['teams'], 'team'), 'cine n-are echipă și cursuri nu apare');

        [$anaRow, $bogdanRow] = $data['teams'][0]['members'];
        $this->assertSame(['value' => 0.9, 'passed' => true], $anaRow['cells'][$relee->id], 'cea mai bună încercare');
        $this->assertSame('În proces', $anaRow['cells'][$promo->id]['value']);
        $this->assertSame('Nu a accesat', $bogdanRow['cells'][$relee->id]['value'], 'termenul a trecut');
        $this->assertSame('Atribuit', $bogdanRow['cells'][$promo->id]['value'], 'termenul n-a trecut');
        $cristiRow = $data['teams'][1]['members'][0];
        $this->assertSame('–', $cristiRow['cells'][$relee->id]['value']);
        $this->assertSame(0.75, $cristiRow['cells'][$promo->id]['value']);
    }

    public function test_course_with_several_tests_waits_for_all_and_averages_them(): void
    {
        $team = Team::create(['name' => 'Call Center', 'owner_id' => $this->admin->id]);
        $ana = $this->student('Ana', $team);
        [$course, [$t1, $t2]] = $this->course('Garanția produselor', null, 2);
        $this->assign($course, $ana, '2026-05-02 09:00:00');

        $this->attempt($t1, $course, $ana, 80, true);
        $service = app(TrainingReportService::class);
        $this->assertSame('În proces', $service->build(ReportPeriod::year(2026))['teams'][0]['members'][0]['cells'][$course->id]['value']);

        $this->attempt($t2, $course, $ana, 50, false, 'pending_review');
        $this->assertSame('În verificare', $service->build(ReportPeriod::year(2026))['teams'][0]['members'][0]['cells'][$course->id]['value']);

        $this->attempt($t2, $course, $ana, 60, false);
        $this->assertSame(['value' => 0.7, 'passed' => false], $service->build(ReportPeriod::year(2026))['teams'][0]['members'][0]['cells'][$course->id]);
    }

    public function test_download_has_a_summary_and_one_sheet_per_team(): void
    {
        $volta1 = Team::create(['name' => 'Volta 1', 'owner_id' => $this->admin->id, 'sort_order' => 1]);
        $ana = $this->student('Ana', $volta1);
        [$course, [$test]] = $this->course('Relee și contactoare');
        $this->assign($course, $ana, '2026-03-05 09:00:00');
        $this->attempt($test, $course, $ana, 90, true);

        $response = $this->actingAs($this->admin)->get('/api/admin/reports/training?year=2026');
        $response->assertOk();
        $this->assertStringContainsString('Raport_instruire_2026.xlsx', (string) $response->headers->get('content-disposition'));

        $zip = new ZipArchive();
        $this->assertTrue($zip->open($response->baseResponse->getFile()->getPathname()) === true);
        $workbook = $zip->getFromName('xl/workbook.xml');
        $summary = $zip->getFromName('xl/worksheets/sheet1.xml');
        $teamSheet = $zip->getFromName('xl/worksheets/sheet2.xml');
        $zip->close();

        $this->assertStringContainsString('name="Rezumat"', $workbook);
        $this->assertStringContainsString('name="Volta 1"', $workbook);
        $this->assertStringContainsString('Martie', $summary);
        $this->assertStringContainsString('1 / 1', $summary);
        $this->assertStringContainsString('Martie 2026', $teamSheet);
        $this->assertStringContainsString('Relee și contactoare', $teamSheet);
        $this->assertStringContainsString('<v>0.9</v>', $teamSheet);
    }

    public function test_only_admins_and_analysts_can_download(): void
    {
        $student = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $instructor = User::factory()->create(['role' => 'instructor', 'status' => 'active']);
        $analyst = User::factory()->create(['role' => 'analyst', 'status' => 'active']);

        $this->actingAs($student)->get('/api/admin/reports/training')->assertForbidden();
        $this->actingAs($instructor)->get('/api/admin/reports/training')->assertForbidden();
        $this->actingAs($analyst)->get('/api/admin/reports/training')->assertOk();
    }

    public function test_report_can_cover_one_month_or_a_chosen_period_over_two_years(): void
    {
        $team = Team::create(['name' => 'Volta 1', 'owner_id' => $this->admin->id]);
        $ana = $this->student('Ana', $team);
        foreach (['Martie vechi' => '2025-03-10 09:00:00', 'Prima zi' => '2026-03-01 00:00:00', 'Ultima zi' => '2026-03-31 23:30:00', 'Aprilie' => '2026-04-01 00:00:00'] as $title => $date) {
            $this->assign($this->course($title)[0], $ana, $date);
        }
        $service = app(TrainingReportService::class);
        $titles = fn (ReportPeriod $period) => array_column($service->build($period)['courses'], 'title');

        $this->assertSame(['Prima zi', 'Ultima zi'], $titles(ReportPeriod::month(2026, 3)));
        $this->assertSame(['Martie vechi', 'Prima zi', 'Ultima zi'], $titles(ReportPeriod::between('2025-03-10', '2026-03-31')), 'ambele capete intră');

        $response = $this->actingAs($this->admin)->get('/api/admin/reports/training?date_from=2025-03-10&date_to=2026-03-31')->assertOk();
        $this->assertStringContainsString('Raport_instruire_2025-03-10_2026-03-31.xlsx', (string) $response->headers->get('content-disposition'));
        $zip = new ZipArchive();
        $zip->open($response->baseResponse->getFile()->getPathname());
        $summary = $zip->getFromName('xl/worksheets/sheet1.xml');
        $zip->close();
        $this->assertStringContainsString('Martie 2025', $summary);
        $this->assertStringContainsString('Martie 2026', $summary);
        $this->assertStringContainsString('0 / 2', $summary);

        $month = $this->actingAs($this->admin)->get('/api/admin/reports/training?year=2026&month=3')->assertOk();
        $this->assertStringContainsString('Raport_instruire_2026-03.xlsx', (string) $month->headers->get('content-disposition'));
        foreach (['month=13', 'date_from=2026-03-01', 'date_from=2026-03-02&date_to=2026-03-01'] as $bad) {
            $this->actingAs($this->admin)->getJson("/api/admin/reports/training?{$bad}")->assertUnprocessable();
        }
    }
}
