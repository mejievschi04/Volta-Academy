<?php

namespace Tests\Feature;

use App\Models\Course;
use App\Models\CourseTest;
use App\Models\Exam;
use App\Models\ExamResult;
use App\Models\Question;
use App\Models\Test;
use App\Models\TestResult;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class ExamResultsApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_staff_can_review_the_submitted_exam_attempt_after_questions_change(): void
    {
        $owner = User::factory()->create(['role' => 'instructor']);
        $otherInstructor = User::factory()->create(['role' => 'instructor']);
        $student = User::factory()->create(['role' => 'student']);
        $analyst = User::factory()->create(['role' => 'analyst']);
        $exam = Exam::create([
            'title' => 'Examen cu răspunsuri amestecate',
            'status' => 'published',
            'created_by' => $owner->id,
            'settings' => ['shuffle_answers' => true, 'show_only_submitted_answers' => true],
        ]);
        $choice = $exam->questions()->create([
            'question_text' => 'Întrebarea originală',
            'question_type' => 'single_choice',
            'points' => 3,
            'order' => 0,
        ]);
        $correct = $choice->answers()->create(['answer_text' => 'Varianta originală', 'is_correct' => true, 'order' => 0]);
        $choice->answers()->create(['answer_text' => 'Varianta greșită', 'is_correct' => false, 'order' => 1]);
        $image = $exam->questions()->create([
            'question_text' => 'Asociază denumirea cu imaginea',
            'question_type' => 'image_matching',
            'payload' => ['pairs' => [
                ['left' => 'Imaginea A', 'image_url' => '/storage/a.png'],
                ['left' => 'Imaginea B', 'image_url' => '/storage/b.png'],
            ]],
            'points' => 2,
            'order' => 1,
        ]);
        $skipped = $exam->questions()->create([
            'question_text' => 'Ordonează etapele',
            'question_type' => 'ordering',
            'payload' => ['items' => ['Prima', 'A doua']],
            'points' => 1,
            'order' => 2,
        ]);

        $questions = $this->actingAs($student, 'sanctum')
            ->getJson("/api/exams/{$exam->id}?start=1")->assertOk()->json('questions');
        $displayedChoice = collect($questions)->firstWhere('id', $choice->id);
        $resultId = $this->postJson("/api/exams/{$exam->id}/submit", ['answers' => [
            $choice->id => array_search('Varianta originală', $displayedChoice['options'], true),
            $image->id => ['1', '0'],
        ]])->assertOk()->assertJsonPath('result.score', 3)->json('result.id');

        $choice->update(['question_text' => 'Întrebarea editată']);
        $correct->update(['answer_text' => 'Varianta editată']);
        $skipped->delete();

        $path = "/api/admin/exam-results/{$resultId}/breakdown";
        $this->actingAs($student, 'sanctum')->getJson($path)->assertForbidden();
        $this->actingAs($otherInstructor, 'sanctum')->getJson($path)->assertForbidden();
        $this->actingAs($analyst, 'sanctum')->getJson($path)->assertOk();
        $this->actingAs($owner, 'sanctum')->getJson($path)
            ->assertOk()
            ->assertJsonPath('question_snapshot_available', true)
            ->assertJsonCount(3, 'questions')
            ->assertJsonPath('questions.0.question_text', 'Întrebarea originală')
            ->assertJsonPath('questions.0.answers.0.text', 'Varianta originală')
            ->assertJsonPath('questions.0.answers.0.is_selected', true)
            ->assertJsonPath('questions.0.points_earned', 3)
            ->assertJsonPath('questions.1.imageMatching.rightItems.1.image_url', '/storage/b.png')
            ->assertJsonPath('questions.1.user_answer', ['1', '0'])
            ->assertJsonPath('questions.1.points_earned', 0)
            ->assertJsonPath('questions.2.question_text', 'Ordonează etapele')
            ->assertJsonPath('questions.2.has_answer', false);
    }

    public function test_admin_can_review_a_previous_exam_result_without_a_saved_session(): void
    {
        $admin = User::factory()->create(['role' => 'admin']);
        $student = User::factory()->create(['role' => 'student']);
        $exam = Exam::create(['title' => 'Examen anterior']);
        $question = $exam->questions()->create([
            'question_text' => 'Alege varianta corectă',
            'question_type' => 'multiple_choice',
            'points' => 2,
        ]);
        $question->answers()->create(['answer_text' => 'Prima', 'is_correct' => true, 'order' => 0]);
        $question->answers()->create(['answer_text' => 'A doua', 'is_correct' => true, 'order' => 1]);
        $result = ExamResult::create([
            'exam_id' => $exam->id,
            'user_id' => $student->id,
            'attempt_number' => 1,
            'answers' => [$question->id => [0, 1]],
            'score' => 2,
            'total_points' => 2,
            'percentage' => 100,
            'passed' => true,
            'completed_at' => now(),
        ]);

        $this->actingAs($admin, 'sanctum')->getJson("/api/admin/exam-results/{$result->id}/breakdown")
            ->assertOk()
            ->assertJsonPath('question_snapshot_available', false)
            ->assertJsonPath('questions.0.user_answer_indices', [0, 1])
            ->assertJsonPath('questions.0.answers.0.is_correct', true)
            ->assertJsonPath('questions.0.answers.1.is_correct', true)
            ->assertJsonPath('questions.0.points_earned', 2);
    }

    public function test_exam_results_lists_all_attempts_and_uses_saved_course_context(): void
    {
        $student = User::factory()->create(['role' => 'student']);
        $owner = User::factory()->create(['role' => 'teacher']);
        $firstCourse = Course::factory()->published()->create([
            'title' => 'Curs A',
            'teacher_id' => $owner->id,
        ]);
        $secondCourse = Course::factory()->published()->create([
            'title' => 'Curs B',
            'teacher_id' => $owner->id,
        ]);
        $test = Test::factory()->published()->create([
            'title' => 'Test reutilizat',
            'created_by' => $owner->id,
            'max_attempts' => 3,
        ]);

        CourseTest::create([
            'course_id' => $firstCourse->id,
            'test_id' => $test->id,
            'scope' => 'course',
            'scope_id' => $firstCourse->id,
            'required' => true,
            'passing_score' => 70,
            'order' => 1,
        ]);

        CourseTest::create([
            'course_id' => $secondCourse->id,
            'test_id' => $test->id,
            'scope' => 'course',
            'scope_id' => $secondCourse->id,
            'required' => true,
            'passing_score' => 70,
            'order' => 1,
        ]);

        TestResult::create([
            'test_id' => $test->id,
            'course_id' => $firstCourse->id,
            'user_id' => $student->id,
            'score' => 50,
            'max_score' => 100,
            'percentage' => 50,
            'passed' => false,
            'attempt_number' => 1,
            'answers' => ['1' => 0],
            'completed_at' => now()->subMinutes(10),
            'status' => 'completed',
        ]);

        $latest = TestResult::create([
            'test_id' => $test->id,
            'course_id' => $secondCourse->id,
            'user_id' => $student->id,
            'score' => 90,
            'max_score' => 100,
            'percentage' => 90,
            'passed' => true,
            'attempt_number' => 1,
            'answers' => ['1' => 0],
            'question_snapshot' => [['id' => 1, 'content' => 'Q1'], ['id' => 2, 'content' => 'Q2']],
            'completed_at' => now()->subMinutes(2),
            'status' => 'completed',
        ]);

        $response = $this->actingAs($student, 'sanctum')->getJson('/api/exam-results');

        $response->assertOk();
        $results = collect($response->json());

        $this->assertCount(2, $results);
        $this->assertSame($secondCourse->id, $results->first()['course_id']);
        $this->assertArrayNotHasKey('questions', $results->first()['exam'] ?? []);

        $cards = $this->actingAs($student, 'sanctum')->getJson('/api/exam-results?view=cards')->assertOk()->json();
        $this->assertCount(1, $cards);
        $this->assertSame($latest->id, $cards[0]['id']);
        // lista are doar numărul întrebărilor; ele vin la deschiderea rezultatului
        $this->assertSame(2, $cards[0]['exam']['questions_count']);
        $this->assertArrayNotHasKey('questions', $cards[0]['exam']);
        $this->assertArrayNotHasKey('answers', $cards[0]);
        $this->assertSame('Curs B', $results->first()['exam']['course']['title']);
        $this->assertTrue($results->contains(fn ($row) => $row['course_id'] === $firstCourse->id && $row['exam']['course']['title'] === 'Curs A'));

        $detail = $this->actingAs($student, 'sanctum')->getJson("/api/exam-results/{$latest->id}?type=test");

        $detail->assertOk()
            ->assertJsonPath('course_id', $secondCourse->id)
            ->assertJsonPath('exam.course.title', 'Curs B')
            ->assertJsonPath('test.course.title', 'Curs B');
    }

    public function test_exam_result_detail_maps_text_answer_to_selected_correct_option(): void
    {
        $student = User::factory()->create(['role' => 'student']);
        $owner = User::factory()->create(['role' => 'teacher']);
        $test = Test::factory()->published()->create([
            'created_by' => $owner->id,
            'randomize_answers' => false,
        ]);
        $question = Question::factory()->create([
            'test_id' => $test->id,
            'content' => 'De ce sau dece?',
            'points' => 1,
            'answers' => [
                ['text' => 'de ce', 'is_correct' => true, 'order' => 0],
                ['text' => 'dece', 'is_correct' => false, 'order' => 1],
            ],
        ]);
        $result = TestResult::create([
            'test_id' => $test->id,
            'user_id' => $student->id,
            'score' => 0,
            'max_score' => 1,
            'percentage' => 0,
            'passed' => false,
            'attempt_number' => 1,
            'answers' => [(string) $question->id => 'de ce'],
            'completed_at' => now(),
            'status' => 'completed',
        ]);

        $response = $this->actingAs($student, 'sanctum')->getJson("/api/exam-results/{$result->id}?type=test");

        $response->assertOk()
            ->assertJsonPath('exam.questions.0.is_correct', true)
            ->assertJsonPath('exam.questions.0.user_answer_index', 0)
            ->assertJsonPath('exam.questions.0.answers.0.is_selected', true)
            ->assertJsonPath('exam.questions.0.answers.0.is_correct', true);
    }

    public function test_submitted_only_results_keep_correctness_without_revealing_the_key(): void
    {
        $student = User::factory()->create(['role' => 'student']);
        $owner = User::factory()->create(['role' => 'teacher']);
        $test = Test::factory()->published()->create([
            'created_by' => $owner->id,
            'randomize_answers' => false,
            'show_only_submitted_answers' => true,
            'show_correct_answers' => false,
        ]);
        $question = Question::factory()->create([
            'test_id' => $test->id,
            'content' => 'Alege varianta',
            'points' => 1,
            'answers' => [
                ['text' => 'corect', 'is_correct' => true, 'order' => 0],
                ['text' => 'gresit', 'is_correct' => false, 'order' => 1],
            ],
        ]);
        $result = TestResult::create([
            'test_id' => $test->id,
            'user_id' => $student->id,
            'score' => 0,
            'max_score' => 1,
            'percentage' => 0,
            'passed' => false,
            'attempt_number' => 1,
            'answers' => [(string) $question->id => 1],
            'completed_at' => now(),
            'status' => 'completed',
        ]);

        $response = $this->actingAs($student, 'sanctum')->getJson("/api/exam-results/{$result->id}?type=test");

        $response->assertOk()
            ->assertJsonPath('show_only_submitted_answers', true)
            ->assertJsonPath('exam.questions.0.is_correct', false)
            ->assertJsonPath('exam.questions.0.answers.1.is_selected', true)
            ->assertJsonPath('exam.questions.0.answers.1.is_correct', false)
            ->assertJsonMissingPath('exam.questions.0.answers.0.is_correct')
            ->assertJsonMissingPath('exam.questions.0.correct_answer_index')
            ->assertJsonMissingPath('exam.questions.0.correct_answer_indices');
    }

    public function test_exam_results_list_excludes_pending_manual_review(): void
    {
        $student = User::factory()->create(['role' => 'student']);
        $owner = User::factory()->create(['role' => 'teacher']);
        $course = Course::factory()->published()->create(['teacher_id' => $owner->id]);
        $test = Test::factory()->published()->create(['created_by' => $owner->id]);
        CourseTest::create([
            'course_id' => $course->id,
            'test_id' => $test->id,
            'scope' => 'course',
            'scope_id' => $course->id,
            'required' => true,
            'passing_score' => 70,
            'order' => 1,
        ]);

        TestResult::create([
            'test_id' => $test->id,
            'course_id' => $course->id,
            'user_id' => $student->id,
            'score' => 0,
            'max_score' => 10,
            'percentage' => 0,
            'passed' => false,
            'attempt_number' => 1,
            'answers' => ['1' => 'text'],
            'completed_at' => now(),
            'status' => 'pending_review',
            'needs_manual_review' => true,
        ]);

        $visible = TestResult::create([
            'test_id' => $test->id,
            'course_id' => $course->id,
            'user_id' => $student->id,
            'score' => 80,
            'max_score' => 100,
            'percentage' => 80,
            'passed' => true,
            'attempt_number' => 2,
            'answers' => ['1' => 0],
            'completed_at' => now(),
            'status' => 'completed',
            'needs_manual_review' => false,
        ]);

        $response = $this->actingAs($student, 'sanctum')->getJson('/api/exam-results');
        $response->assertOk();
        $ids = collect($response->json())->pluck('id')->all();
        $this->assertContains($visible->id, $ids);
        $this->assertCount(1, $ids);
    }
}
