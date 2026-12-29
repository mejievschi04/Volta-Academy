<?php

namespace Tests\Feature;

use App\Models\Exam;
use App\Models\ExamResult;
use App\Models\Team;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/** Raportul unui examen din Statistică: rezumat și analiză pe întrebări, ca la teste. */
class ExamStatisticsReportTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;

    private Exam $exam;

    private $multi;

    private $ordering;

    protected function setUp(): void
    {
        parent::setUp();
        $this->admin = User::factory()->create(['role' => 'admin']);
        $this->exam = Exam::create(['title' => 'Examen final', 'status' => 'published', 'passing_score' => 70, 'created_by' => $this->admin->id]);
        $this->multi = $this->exam->questions()->create(['question_text' => 'Alege ambele', 'question_type' => 'multiple_choice', 'points' => 2, 'order' => 0]);
        foreach ([['Prima', true], ['A doua', true], ['A treia', false]] as $i => [$text, $correct]) {
            $this->multi->answers()->create(['answer_text' => $text, 'is_correct' => $correct, 'order' => $i]);
        }
        $this->ordering = $this->exam->questions()->create([
            'question_text' => 'Ordonează', 'question_type' => 'matching', 'points' => 1, 'order' => 1,
            'payload' => ['pairs' => [['left' => 'a', 'right' => '1'], ['left' => 'b', 'right' => '2']]],
        ]);
    }

    private function attempt(User $student, float $percentage, array $extra = []): ExamResult
    {
        return ExamResult::create($extra + [
            'exam_id' => $this->exam->id, 'user_id' => $student->id, 'attempt_number' => 1, 'answers' => [],
            'score' => round($percentage * 3 / 100), 'total_points' => 3, 'percentage' => $percentage,
            'passed' => $percentage >= 70, 'completed_at' => now(),
        ]);
    }

    private function summary(string $query = '')
    {
        return $this->actingAs($this->admin, 'sanctum')->getJson("/api/admin/exams/{$this->exam->id}/statistics{$query}")->assertOk()->json('summary');
    }

    public function test_summary_follows_team_and_period_and_leaves_pending_attempts_out_of_the_scores(): void
    {
        [$inTeam, $outside, $pending] = User::factory()->count(3)->create(['role' => 'student'])->all();
        $team = Team::create(['name' => 'Grupa A', 'owner_id' => $this->admin->id]);
        $team->users()->attach($inTeam->id);
        $this->attempt($inTeam, 100);
        $this->attempt($outside, 40, ['completed_at' => now()->subMonths(2)]);
        $this->attempt($pending, 0, ['needs_manual_review' => true]);

        $all = $this->summary();
        $this->assertSame([3, 3, 1, 1, 1], [$all['attempts_count'], $all['unique_students'], $all['pass_count'], $all['fail_count'], $all['pending_review_count']]);
        $this->assertEquals([70, 100, 40, 70], [$all['average_percentage'], $all['high_percentage'], $all['low_percentage'], $all['passing_score']]);

        $this->assertSame(1, $this->summary("?team_id={$team->id}")['attempts_count']);
        $this->assertSame(2, $this->summary('?unassigned=1')['attempts_count']);
        $this->assertSame(2, $this->summary('?date_from=' . now()->subDay()->toDateString())['attempts_count']);
        $this->assertSame(1, $this->summary('?date_to=' . now()->subMonth()->toDateString())['attempts_count']);
    }

    public function test_question_analytics_grade_like_the_real_attempt(): void
    {
        [$good, $partial] = User::factory()->count(2)->create(['role' => 'student'])->all();
        foreach ([[$good, ['Prima', 'A doua'], 3], [$partial, ['Prima'], null]] as [$student, $chosen, $score]) {
            $questions = $this->actingAs($student, 'sanctum')->getJson("/api/exams/{$this->exam->id}?start=1")->assertOk()->json('questions');
            $options = collect($questions)->firstWhere('id', $this->multi->id)['options'];
            $answers = [$this->multi->id => array_map(fn ($text) => array_search($text, $options, true), $chosen)];
            if ($score) {
                $right = collect($questions)->firstWhere('id', $this->ordering->id)['matching']['rightItems'];
                $byText = collect($right)->pluck('id', 'text');
                $answers[$this->ordering->id] = [$byText['1'], $byText['2']];
            }
            $this->postJson("/api/exams/{$this->exam->id}/submit", ['answers' => $answers])->assertOk()->assertJsonPath('result.score', $score ?? 0);
        }

        $rows = $this->actingAs($this->admin, 'sanctum')->getJson("/api/admin/exams/{$this->exam->id}/question-analytics")->assertOk()->json();
        $this->assertCount(2, $rows);
        // doar „Prima” nu ajunge când sunt două variante corecte
        $this->assertEquals([2, 2, 0, 50, 1], [$rows[0]['presented_count'], $rows[0]['answered_count'], $rows[0]['skipped_count'], $rows[0]['correct_rate'], $rows[0]['average_points_earned']]);
        $this->assertSame([2, 1, 0], array_column($rows[0]['option_stats'], 'count'));
        $this->assertSame([true, true, false], array_column($rows[0]['option_stats'], 'is_correct'));
        $this->assertEquals([1, 1, 50], [$rows[1]['answered_count'], $rows[1]['skipped_count'], $rows[1]['correct_rate']]);
    }

    public function test_an_option_changed_after_the_attempt_is_not_counted_on_another_option(): void
    {
        $student = User::factory()->create(['role' => 'student']);
        $this->attempt($student, 0, ['answers' => [$this->multi->id => [2]]]);
        $rows = $this->actingAs($this->admin, 'sanctum')->getJson("/api/admin/exams/{$this->exam->id}/question-analytics")->assertOk()->json();
        $this->assertSame([0, 0, 1], array_column($rows[0]['option_stats'], 'count'));
    }

    public function test_only_staff_with_access_can_open_the_report(): void
    {
        $student = User::factory()->create(['role' => 'student']);
        $instructor = User::factory()->create(['role' => 'instructor']);
        foreach ([$student, $instructor] as $user) {
            $this->actingAs($user, 'sanctum')->getJson("/api/admin/exams/{$this->exam->id}/statistics")->assertForbidden();
            $this->actingAs($user, 'sanctum')->getJson("/api/admin/exams/{$this->exam->id}/question-analytics")->assertForbidden();
        }
    }
}
