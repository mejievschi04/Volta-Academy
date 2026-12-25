<?php

namespace Tests\Feature;

use App\Http\Controllers\AIController;
use App\Models\Course;
use App\Models\Exam;
use App\Models\ExamAnswer;
use App\Models\ExamQuestion;
use App\Models\GuideDocument;
use App\Models\GuideItem;
use App\Models\LibraryItem;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** Parole inițiale, ultimul admin, conținutul conturilor șterse și limitele instructorului. */
class AccountAndOwnershipTest extends TestCase
{
    use RefreshDatabase;

    private function user(string $role, array $attributes = []): User
    {
        return User::factory()->create($attributes + ['role' => $role, 'status' => 'active']);
    }

    private function actAs(User $user): static
    {
        $this->app['auth']->forgetGuards();

        return $this->actingAs($user->fresh(), 'sanctum');
    }

    public function test_account_without_password_gets_the_default_one(): void
    {
        $this->actAs($this->user('admin'))
            ->postJson('/api/admin/users', ['name' => 'Cont Nou', 'email' => 'a@example.test', 'role' => 'student'])
            ->assertCreated();

        $created = User::where('email', 'a@example.test')->firstOrFail();
        $this->assertTrue(Hash::check('volta2026', $created->password));
        $this->assertTrue((bool) $created->must_change_password);
    }

    public function test_server_blocks_everything_until_the_password_is_changed(): void
    {
        $admin = $this->user('admin', ['must_change_password' => true, 'password' => Hash::make('Initiala123')]);

        $this->actAs($admin)->getJson('/api/admin/users')->assertForbidden()->assertJsonPath('password_change_required', true);
        $this->getJson('/api/profile')->assertForbidden();
        $this->getJson('/api/auth/me')->assertOk();
        $this->postJson('/api/auth/change-password', [
            'current_password' => 'Initiala123',
            'new_password' => 'Schimbata123',
            'new_password_confirmation' => 'Schimbata123',
        ])->assertOk();
        $this->actAs($admin)->getJson('/api/admin/users')->assertOk();
    }

    public function test_the_last_active_admin_keeps_the_role(): void
    {
        $admin = $this->user('admin');
        $this->user('admin', ['status' => 'suspended']);

        $this->actAs($admin)->putJson("/api/admin/users/{$admin->id}", ['role' => 'student'])->assertStatus(422);
        $this->assertSame('admin', $admin->fresh()->role);
        $this->putJson("/api/admin/users/{$admin->id}", ['role' => 'admin', 'name' => 'Nume Nou'])->assertOk();

        $this->user('admin');
        $this->putJson("/api/admin/users/{$admin->id}", ['role' => 'student'])->assertOk();
    }

    public function test_password_set_by_admin_is_strong_and_logs_out_the_mobile_app(): void
    {
        $student = $this->user('student');
        $token = $student->createToken('volta-student-mobile')->plainTextToken;

        $this->actAs($this->user('admin'))->putJson("/api/admin/users/{$student->id}", ['password' => 'aaaaaa'])->assertStatus(422);
        $this->putJson("/api/admin/users/{$student->id}", ['name' => 'Alt Nume'])->assertOk();
        $this->assertSame(1, $student->tokens()->count());
        $this->putJson("/api/admin/users/{$student->id}", ['password' => 'Parola123'])->assertOk();

        $this->app['auth']->forgetGuards();
        $this->withToken($token)->getJson('/api/profile')->assertUnauthorized();
    }

    public function test_permanent_delete_keeps_library_and_guides(): void
    {
        $admin = $this->user('admin');
        $author = $this->user('instructor');
        $item = LibraryItem::create(['user_id' => $author->id, 'title' => 'Carte', 'content_type' => 'text', 'body' => '<p>x</p>', 'size_bytes' => 8]);
        $guide = GuideItem::create(['user_id' => $author->id, 'title' => 'Ghid', 'url' => 'https://example.test']);
        $document = GuideDocument::create([
            'user_id' => $author->id, 'original_name' => 'a.txt', 'storage_path' => 'guides/a.txt',
            'mime_type' => 'text/plain', 'extension' => 'txt', 'size_bytes' => 1, 'extracted_text' => 'x',
        ]);
        $author->delete();

        $this->actAs($admin)->deleteJson("/api/admin/users/{$author->id}/force")->assertOk();

        $this->assertDatabaseMissing('users', ['id' => $author->id]);
        foreach ([$item, $guide, $document] as $kept) {
            $this->assertSame($admin->id, (int) $kept->fresh()?->user_id);
        }
    }

    public function test_instructor_cannot_touch_another_instructors_exam_through_their_own(): void
    {
        [$mine, $other] = [$this->user('instructor'), $this->user('instructor')];
        $myCourse = Course::factory()->published()->create(['teacher_id' => $mine->id]);
        $otherCourse = Course::factory()->published()->create(['teacher_id' => $other->id]);
        $otherModule = $otherCourse->modules()->create(['title' => 'Modul', 'order' => 0]);
        $myExam = Exam::create(['title' => 'Al meu', 'course_id' => $myCourse->id, 'created_by' => $mine->id, 'status' => 'draft', 'max_score' => 10]);
        $otherExam = Exam::create(['title' => 'Al altuia', 'course_id' => $otherCourse->id, 'created_by' => $other->id, 'status' => 'published', 'max_score' => 10]);
        $question = fn (Exam $exam) => ExamQuestion::create(['exam_id' => $exam->id, 'question_text' => 'Original', 'question_type' => 'single_choice', 'points' => 1, 'order' => 0]);
        [$myQuestion, $otherQuestion] = [$question($myExam), $question($otherExam)];
        $myAnswer = ExamAnswer::create(['exam_question_id' => $myQuestion->id, 'answer_text' => 'A mea', 'is_correct' => true, 'order' => 0]);
        $otherAnswer = ExamAnswer::create(['exam_question_id' => $otherQuestion->id, 'answer_text' => 'A lui', 'is_correct' => true, 'order' => 0]);
        $url = "/api/admin/exams/{$myExam->id}";

        $this->actAs($mine)->putJson($url, ['title' => 'Schimbat', 'questions' => [['id' => $otherQuestion->id, 'question_text' => 'Schimbat']]])->assertStatus(422);
        $this->putJson($url, ['questions' => [['id' => $myQuestion->id, 'question_text' => 'Schimbat', 'answers' => [['id' => $otherAnswer->id, 'answer_text' => 'Schimbat']]]]])->assertStatus(422);
        $this->putJson($url, ['course_id' => $otherCourse->id])->assertForbidden();
        $this->putJson($url, ['module_id' => $otherModule->id])->assertForbidden();
        $this->postJson('/api/admin/exams', ['title' => 'Nou', 'course_id' => $myCourse->id, 'module_id' => $otherModule->id])->assertForbidden();

        // cererile refuzate nu lasă nimic salvat pe jumătate
        $this->assertSame('Al meu', $myExam->fresh()->title);
        $this->assertSame($myCourse->id, (int) $myExam->fresh()->course_id);
        $this->assertSame('Original', $otherQuestion->fresh()->question_text);
        $this->assertSame('A lui', $otherAnswer->fresh()->answer_text);

        // editarea obișnuită merge în continuare
        $this->putJson($url, ['title' => 'Editat', 'course_id' => $myCourse->id, 'questions' => [
            ['id' => $myQuestion->id, 'question_text' => 'Editată', 'answers' => [
                ['id' => $myAnswer->id, 'answer_text' => 'Editat', 'is_correct' => true],
                ['answer_text' => 'Nou', 'is_correct' => false],
            ]],
            ['question_text' => 'Întrebare nouă'],
        ]])->assertOk();
        $this->assertSame('Editat', $myAnswer->fresh()->answer_text);
        $this->assertSame(2, $myExam->questions()->count());
    }

    public function test_volt_only_works_on_the_instructors_own_courses(): void
    {
        Http::fake();
        config(['ai.enabled' => true, 'ai.provider' => 'groq', 'ai.groq.api_key' => 'test-key']);
        [$mine, $other] = [$this->user('instructor'), $this->user('instructor')];
        $myDraft = Course::factory()->create(['teacher_id' => $mine->id, 'status' => 'draft', 'title' => 'Ciorna mea']);
        $foreignDraft = Course::factory()->create(['teacher_id' => $other->id, 'status' => 'draft', 'title' => 'Ciorna altuia']);
        $foreignDraft->modules()->create(['title' => 'Modul', 'order' => 0])->lessons()->create([
            'title' => 'Lecție secretă', 'content' => 'secret', 'course_id' => $foreignDraft->id, 'order' => 0,
        ]);
        $published = Course::factory()->published()->create(['teacher_id' => $other->id, 'title' => 'Curs publicat']);

        foreach ([['mode' => 'builder_diff'], ['mode' => 'guided_creation'], ['type' => 'tutor', 'mode' => 'builder_diff'], ['teacher_id' => $other->id]] as $extra) {
            $this->actAs($mine)->postJson('/api/admin/ai/generate-course', ['prompt' => 'x', 'courseId' => $foreignDraft->id] + $extra)->assertForbidden();
        }

        $controller = app(AIController::class);
        $teacher = new \ReflectionMethod($controller, 'requestedTeacherId');
        $context = new \ReflectionMethod($controller, 'buildTutorContext');
        $request = Request::create('/', 'POST', ['teacher_id' => $other->id, 'courseId' => $foreignDraft->id]);
        $request->setUserResolver(fn () => auth()->user());

        $this->actAs($mine);
        $this->assertSame($mine->id, $teacher->invoke($controller, $request));
        $seen = json_encode(array_diff_key($context->invoke($controller, $request, 'ce cursuri există: Lecție secretă'), ['platform_data' => 1]), JSON_UNESCAPED_UNICODE);
        $this->assertStringContainsString('Ciorna mea', $seen);
        $this->assertStringContainsString('Curs publicat', $seen);
        $this->assertStringNotContainsString('Ciorna altuia', $seen);
        $this->assertStringNotContainsString('secret', $seen);

        $admin = $this->user('admin');
        $this->actAs($admin);
        $this->assertSame($other->id, $teacher->invoke($controller, $request));
        $this->assertStringContainsString('Ciorna altuia', json_encode($context->invoke($controller, $request, 'ce cursuri există'), JSON_UNESCAPED_UNICODE));
    }
}
