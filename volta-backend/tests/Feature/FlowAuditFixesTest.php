<?php

namespace Tests\Feature;

use App\Models\Course;
use App\Models\Exam;
use App\Models\ExamQuestion;
use App\Models\ExamResult;
use App\Models\Internship;
use App\Models\Notification;
use App\Models\Question;
use App\Models\Team;
use App\Models\Test;
use App\Models\TestResult;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Problemele găsite la parcurgerea platformei ca admin, stagiar și cursant în echipă. */
class FlowAuditFixesTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;

    private User $student;

    protected function setUp(): void
    {
        parent::setUp();
        $this->admin = User::factory()->create(['role' => 'admin']);
        $this->student = User::factory()->create(['role' => 'student', 'status' => 'active']);
    }

    private function exam(array $attributes = [], bool $withQuestion = true): Exam
    {
        $exam = Exam::create($attributes + ['title' => 'Examen', 'status' => 'draft', 'passing_score' => 70, 'max_attempts' => 1, 'created_by' => $this->admin->id]);
        if ($withQuestion) {
            $question = ExamQuestion::create(['exam_id' => $exam->id, 'question_text' => '2+2?', 'question_type' => 'single_choice', 'points' => 1, 'order' => 0]);
            $question->answers()->createMany([
                ['answer_text' => '4', 'is_correct' => true, 'order' => 0],
                ['answer_text' => '5', 'is_correct' => false, 'order' => 1],
            ]);
        }

        return $exam;
    }

    /** Controllerele țin rezultatele în memorie pe durata unei cereri; în teste aceeași instanță e refolosită. */
    private function freshControllers(): void
    {
        foreach (\Illuminate\Support\Facades\Route::getRoutes() as $route) {
            $route->flushController();
        }
        $this->app->forgetScopedInstances();
    }

    /** Test cu verificare cerută, dat corect de cursant. */
    private function verifiedTestAttempt(): TestResult
    {
        $test = Test::factory()->published()->create(['requires_manual_verification' => true, 'randomize_answers' => false]);
        $question = Question::factory()->create(['test_id' => $test->id, 'points' => 1]);
        $this->actingAs($this->student, 'sanctum')->getJson("/api/exams/{$test->id}?start=1")->assertOk();
        $this->postJson("/api/exams/{$test->id}/submit", ['answers' => [$question->id => 0]])
            ->assertOk()->assertJsonPath('result.status', 'pending_review');

        return TestResult::where('test_id', $test->id)->firstOrFail();
    }

    public function test_admin_confirms_a_verified_test_without_open_questions(): void
    {
        $result = $this->verifiedTestAttempt();

        $this->actingAs($this->admin, 'sanctum')
            ->postJson("/api/admin/test-results/{$result->id}/manual-review", ['manual_review_scores' => []])
            ->assertOk();

        $this->assertTrue($result->fresh()->passed);
        $this->assertSame('completed', $result->fresh()->status);
    }

    public function test_clearing_the_queue_keeps_fresh_confirmations_and_never_fails_a_passing_score(): void
    {
        $result = $this->verifiedTestAttempt();
        $this->actingAs($this->admin, 'sanctum')->postJson('/api/admin/tests/pending-reviews/clear', [])
            ->assertOk()->assertJsonPath('cleared_count', 0);

        $result->update(['completed_at' => now()->subDays(60)]);
        $this->postJson('/api/admin/tests/pending-reviews/clear', [])
            ->assertOk()->assertJsonPath('cleared_count', 1);
        $this->assertTrue($result->fresh()->passed);
    }

    public function test_exam_with_manual_review_waits_for_confirmation(): void
    {
        $exam = $this->exam(['status' => 'published', 'settings' => ['access_mode' => 'all_students', 'manual_review' => true]]);
        $question = $exam->questions()->first();
        $this->actingAs($this->student, 'sanctum')
            ->postJson("/api/exams/{$exam->id}/submit", ['answers' => [(string) $question->id => 0]])
            ->assertOk()->assertJsonPath('result.needs_manual_review', true)->assertJsonPath('result.passed', false);

        $result = ExamResult::firstOrFail();
        $this->actingAs($this->admin, 'sanctum')
            ->postJson("/api/admin/exam-results/{$result->id}/manual-review", ['manual_review_scores' => []])
            ->assertOk();
        $this->assertTrue($result->fresh()->passed);
    }

    public function test_exam_without_questions_is_not_published_and_keeps_its_old_data(): void
    {
        $exam = $this->exam([], withQuestion: false);
        $this->actingAs($this->admin, 'sanctum');
        $this->patchJson("/api/admin/exams/{$exam->id}/status", ['status' => 'published'])->assertJsonValidationErrors('status');
        $this->putJson("/api/admin/exams/{$exam->id}", ['title' => 'Alt titlu', 'status' => 'published'])->assertJsonValidationErrors('status');
        $this->assertSame(['Examen', 'draft'], [$exam->fresh()->title, $exam->fresh()->status]);
        $this->postJson('/api/admin/exams', ['title' => 'Gol', 'status' => 'published'])->assertJsonValidationErrors('status');
        $this->assertDatabaseMissing('exams', ['title' => 'Gol']);
    }

    public function test_publishing_an_exam_tells_each_learner_once_and_warns_when_nobody_sees_it(): void
    {
        $team = Team::create(['name' => 'Volta 1', 'owner_id' => $this->admin->id]);
        $team->users()->attach($this->student->id);
        $outsider = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $exam = $this->exam(['settings' => ['access_mode' => 'teams', 'team_ids' => []]]);
        $url = "/api/admin/exams/{$exam->id}/status";
        $this->actingAs($this->admin, 'sanctum');

        $this->assertNotNull($this->patchJson($url, ['status' => 'published'])->assertOk()->json('warning'));
        $this->assertSame(0, Notification::count());

        $this->putJson("/api/admin/exams/{$exam->id}", ['settings' => ['access_mode' => 'teams', 'team_ids' => [$team->id]]])
            ->assertOk()->assertJsonPath('warning', null);
        $this->patchJson($url, ['status' => 'draft'])->assertOk();
        $this->patchJson($url, ['status' => 'published'])->assertOk();

        $this->assertSame(1, Notification::where('user_id', $this->student->id)->where('type', 'exam_assigned')->count());
        $this->assertSame(0, Notification::where('user_id', $outsider->id)->count());
    }

    public function test_placeholder_question_blocks_publishing(): void
    {
        $test = Test::factory()->create(['status' => 'draft']);
        $question = Question::factory()->create(['test_id' => $test->id, 'type' => 'single_choice', 'content' => 'Întrebare nouă', 'answers' => [
            ['text' => 'Răspuns A', 'is_correct' => true], ['text' => 'Răspuns B', 'is_correct' => false],
        ]]);
        $this->actingAs($this->admin, 'sanctum');
        $this->postJson("/api/admin/tests/{$test->id}/publish")->assertJsonValidationErrors('status');
        $question->update(['content' => 'Cât fac 2+2?']);
        $this->postJson("/api/admin/tests/{$test->id}/publish")->assertJsonValidationErrors('status');
        $question->update(['answers' => [['text' => '4', 'is_correct' => true], ['text' => '5', 'is_correct' => false]]]);
        $this->postJson("/api/admin/tests/{$test->id}/publish")->assertOk();
    }

    public function test_failed_course_reaches_the_profile_and_exhausted_test_is_no_longer_to_do(): void
    {
        $course = Course::factory()->published()->create();
        $test = Test::factory()->published()->create(['max_attempts' => 1]);
        Question::factory()->create(['test_id' => $test->id]);
        DB::table('course_test')->insert(['course_id' => $course->id, 'test_id' => $test->id, 'scope' => 'course', 'passing_score' => 70, 'created_at' => now(), 'updated_at' => now()]);
        DB::table('course_user')->insert(['course_id' => $course->id, 'user_id' => $this->student->id, 'enrolled' => true, 'started_at' => now(), 'created_at' => now(), 'updated_at' => now()]);
        $dashboard = fn () => count($this->actingAs($this->student, 'sanctum')->getJson('/api/student/dashboard')->assertOk()->json('pending_exams'));
        $this->assertSame(1, $dashboard());

        TestResult::create(['test_id' => $test->id, 'course_id' => $course->id, 'user_id' => $this->student->id, 'attempt_number' => 1,
            'score' => 0, 'max_score' => 1, 'percentage' => 0, 'passed' => false, 'status' => 'completed', 'completed_at' => now()]);

        $this->getJson('/api/profile')->assertOk()->assertJsonCount(1, 'coursesFailed')->assertJsonPath('courseStats.failed', 1);
        $this->freshControllers();
        $this->assertSame(0, $dashboard());

        // o încercare în plus îl readuce și îl anunță pe cursant
        $this->actingAs($this->admin, 'sanctum')
            ->postJson("/api/admin/users/{$this->student->id}/tests/{$test->id}/extra-attempt", ['course_id' => $course->id])->assertOk();
        $this->assertDatabaseHas('notifications', ['user_id' => $this->student->id, 'type' => 'extra_attempt', 'action_url' => "/courses/{$course->id}/exams/{$test->id}"]);
        $this->freshControllers();
        $this->assertSame(1, $dashboard());
    }

    public function test_finished_internship_tells_the_intern_and_the_other_admins(): void
    {
        $other = User::factory()->create(['role' => 'admin', 'status' => 'active']);
        $internship = Internship::create(['user_id' => $this->student->id, 'position' => 'vanzator', 'status' => 'active']);
        $this->actingAs($this->admin, 'sanctum')
            ->putJson("/api/admin/internships/{$internship->id}", ['status' => 'finished'])->assertOk();

        $told = Notification::where('type', 'internship_finished')->pluck('user_id')->sort()->values()->all();
        $this->assertSame([$this->student->id, $other->id], $told);
    }

    public function test_empty_direct_conversation_shows_only_to_who_opened_it(): void
    {
        $count = fn (User $user) => count($this->actingAs($user, 'sanctum')->getJson('/api/messages/conversations')->json('data'));
        $id = $this->actingAs($this->admin, 'sanctum')
            ->postJson('/api/messages/conversations', ['type' => 'direct', 'participant_id' => $this->student->id])->json('data.id');
        $this->assertSame([1, 0], [$count($this->admin), $count($this->student)]);

        $this->actingAs($this->admin, 'sanctum')->postJson("/api/messages/conversations/{$id}/messages", ['content' => 'Salut'])->assertSuccessful();
        $this->assertSame(1, $count($this->student));
    }
}
