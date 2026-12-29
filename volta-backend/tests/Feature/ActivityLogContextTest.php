<?php

namespace Tests\Feature;

use App\Models\ActivityLog;
use App\Models\Course;
use App\Models\Lesson;
use App\Models\Team;
use App\Models\Test;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ActivityLogContextTest extends TestCase
{
    use RefreshDatabase;

    public function test_journal_rows_carry_lesson_test_and_course_titles(): void
    {
        $admin = User::factory()->create(['role' => 'admin', 'status' => 'active']);
        $student = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $course = Course::factory()->create(['title' => 'Electrică 1']);
        $lesson = Lesson::withoutEvents(fn () => Lesson::create([
            'course_id' => $course->id, 'title' => 'Siguranța la lucru',
            'content' => '<p>x</p>', 'type' => 'text', 'status' => 'published', 'order' => 1,
        ]));
        $test = Test::factory()->create(['title' => 'Test final']);

        ActivityLog::create([
            'user_id' => $student->id,
            'action' => 'telemetry.learner_focus_seconds',
            'model_type' => 'lesson',
            'model_id' => $lesson->id,
            'description' => 'Telemetry event: learner_focus_seconds',
            'new_values' => ['seconds' => 120, 'lesson_id' => $lesson->id],
        ]);
        ActivityLog::create([
            'user_id' => $student->id,
            'action' => 'telemetry.learner_attempt_submitted',
            'model_type' => 'exam',
            'model_id' => 999,
            'description' => 'Telemetry event: learner_attempt_submitted',
            'new_values' => ['test_id' => $test->id, 'course_id' => $course->id, 'percentage' => 80],
        ]);

        $rows = collect(
            $this->actingAs($admin)->getJson('/api/admin/activity-logs')
                ->assertOk()
                ->assertJsonPath('pagination.per_page', 100)
                ->json('data')
        )->keyBy('action');

        $this->assertSame(
            ['lesson_title' => 'Siguranța la lucru', 'course_title' => 'Electrică 1'],
            $rows['telemetry.learner_focus_seconds']['context']
        );
        $this->assertSame(
            ['test_title' => 'Test final', 'course_title' => 'Electrică 1'],
            $rows['telemetry.learner_attempt_submitted']['context']
        );
    }

    public function test_journal_shows_teams_and_filters_and_sorts_by_team(): void
    {
        $admin = User::factory()->create(['role' => 'admin', 'status' => 'active']);
        $zeta = Team::create(['name' => 'Zeta', 'owner_id' => $admin->id]);
        $alfa = Team::create(['name' => 'Alfa', 'owner_id' => $admin->id]);
        $inZeta = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $inAlfa = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $noTeam = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $inZeta->teams()->attach($zeta);
        $inAlfa->teams()->attach($alfa);

        foreach ([$inZeta, $noTeam, $inAlfa] as $user) {
            ActivityLog::create(['user_id' => $user->id, 'action' => 'logged_in', 'description' => 'login']);
        }

        $sorted = $this->actingAs($admin)
            ->getJson('/api/admin/activity-logs?sort_by=team&sort_dir=asc')
            ->assertOk()
            ->json('data');
        $this->assertSame([$inAlfa->id, $inZeta->id, $noTeam->id], array_column($sorted, 'user_id'));
        $this->assertSame('Alfa', $sorted[0]['user']['teams'][0]['name']);

        $filtered = $this->getJson("/api/admin/activity-logs?team_id={$zeta->id}")->assertOk()->json('data');
        $this->assertSame([$inZeta->id], array_column($filtered, 'user_id'));

        $none = $this->getJson('/api/admin/activity-logs?team_id=none')->assertOk()->json('data');
        $this->assertSame([$noTeam->id], array_column($none, 'user_id'));
    }

    public function test_pages_count_rows_not_events(): void
    {
        $admin = User::factory()->create(['role' => 'admin', 'status' => 'active']);
        $ana = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $ion = User::factory()->create(['role' => 'student', 'status' => 'active']);

        // Ana: 5 lecții azi (un rând) + 1 lecție ieri (alt rând); Ion: 1 autentificare (un rând)
        foreach (range(1, 5) as $i) {
            ActivityLog::create(['user_id' => $ana->id, 'action' => 'completed_lesson', 'description' => "l{$i}"])
                ->forceFill(['created_at' => '2026-11-13 09:0'.$i.':00'])->save();
        }
        ActivityLog::create(['user_id' => $ana->id, 'action' => 'completed_lesson', 'description' => 'ieri'])
            ->forceFill(['created_at' => '2026-11-12 18:00:00'])->save();
        ActivityLog::create(['user_id' => $ion->id, 'action' => 'logged_in', 'description' => 'login'])
            ->forceFill(['created_at' => '2026-11-13 08:00:00'])->save();

        $first = $this->actingAs($admin)->getJson('/api/admin/activity-logs?per_page=1')->assertOk();
        $first->assertJsonPath('pagination.total', 3)->assertJsonPath('pagination.last_page', 3);
        // primul rând (cel mai nou) are toate cele 5 lecții de azi ale Anei
        $rows = $first->json('data');
        $this->assertCount(5, $rows);
        $this->assertSame(["{$ana->id}|completed_lesson|2026-11-13"], array_values(array_unique(array_column($rows, 'group_key'))));

        $third = $this->getJson('/api/admin/activity-logs?per_page=1&page=3')->assertOk()->json('data');
        $this->assertSame(['ieri'], array_column($third, 'description'));
    }

    public function test_deleted_accounts_keep_their_name_and_their_own_rows(): void
    {
        $admin = User::factory()->create(['role' => 'admin']);
        $deleted = User::factory()->create(['role' => 'student', 'name' => 'Ana Șters']);
        ActivityLog::create(['user_id' => $deleted->id, 'action' => 'logged_in', 'description' => 'Ana Șters s-a autentificat']);
        $deleted->delete();
        foreach (['Ion', 'Ion', 'Maria'] as $name) {
            ActivityLog::create(['user_id' => null, 'action' => 'logged_in', 'description' => "{$name} s-a autentificat"]);
        }

        $response = $this->actingAs($admin)->getJson('/api/admin/activity-logs')->assertOk()->assertJsonPath('pagination.total', 3);
        $rows = collect($response->json('data'));
        $this->assertCount(4, $rows);
        $this->assertCount(3, $rows->pluck('group_key')->unique());
        $this->assertSame('Ana Șters', $rows->firstWhere('user_id', $deleted->id)['user']['name']);
    }

    public function test_a_test_logged_as_exam_gets_the_test_title(): void
    {
        $admin = User::factory()->create(['role' => 'admin']);
        $student = User::factory()->create(['role' => 'student']);
        $course = Course::factory()->create();
        $test = Test::factory()->create(['title' => 'Testul corect']);
        \App\Models\Exam::forceCreate(['id' => $test->id, 'title' => 'Alt examen']);
        \App\Models\CourseTest::create(['course_id' => $course->id, 'test_id' => $test->id, 'scope' => 'course']);
        ActivityLog::create([
            'user_id' => $student->id, 'action' => 'telemetry.learner_attempt_submitted', 'model_type' => 'exam', 'model_id' => $test->id,
            'new_values' => ['exam_id' => $test->id, 'test_id' => null, 'course_id' => $course->id, 'percentage' => 80],
        ]);

        $this->actingAs($admin)->getJson('/api/admin/activity-logs')->assertOk()
            ->assertJsonPath('data.0.context.test_title', 'Testul corect');
    }

    public function test_passing_after_manual_review_is_logged_for_the_learner(): void
    {
        $admin = User::factory()->create(['role' => 'admin']);
        $student = User::factory()->create(['role' => 'student']);
        $test = Test::factory()->published()->create(['requires_manual_verification' => true, 'passing_score' => 50]);
        $result = \App\Models\TestResult::create(['test_id' => $test->id, 'user_id' => $student->id, 'attempt_number' => 1, 'score' => 1,
            'max_score' => 1, 'percentage' => 100, 'passed' => false, 'status' => 'pending_review', 'needs_manual_review' => true, 'completed_at' => now()]);

        $this->actingAs($admin)->postJson("/api/admin/test-results/{$result->id}/manual-review", ['manual_review_scores' => []])->assertOk();

        $this->assertDatabaseHas('activity_logs', ['user_id' => $student->id, 'action' => 'completed_exam', 'model_type' => 'Test', 'model_id' => $test->id]);
    }
}
