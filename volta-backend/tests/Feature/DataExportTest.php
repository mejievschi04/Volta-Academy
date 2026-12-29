<?php

namespace Tests\Feature;

use App\Models\Course;
use App\Models\CourseTest;
use App\Models\Event;
use App\Models\Exam;
use App\Models\ExamQuestion;
use App\Models\Team;
use Illuminate\Support\Facades\Hash;
use App\Models\Question;
use App\Models\Test;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;
use Tests\TestCase;

class DataExportTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Storage::fake('local');
    }

    public function test_export_runs_in_the_queue_and_the_file_can_be_imported_back(): void
    {
        $admin = User::factory()->create(['role' => 'admin']);
        $test = Test::factory()->create(['title' => 'Test exportat']);
        Question::factory()->create(['test_id' => $test->id, 'content' => 'Întrebare exportată']);
        $event = Event::create([
            'title' => 'Eveniment exportat', 'description' => 'd', 'type' => 'webinar', 'status' => 'published',
            'start_date' => now()->addDay(), 'end_date' => now()->addDays(2), 'access_type' => 'free',
        ]);
        $this->actingAs($admin, 'sanctum');

        $id = $this->postJson('/api/admin/export')->assertStatus(202)->json('id');
        $this->getJson("/api/admin/export/{$id}")->assertOk()->assertJsonPath('status', 'ready');

        $content = $this->get("/api/admin/export/{$id}/download")->assertOk()->streamedContent();
        $data = json_decode($content, true, flags: JSON_THROW_ON_ERROR);
        $this->assertSame(2, $data['format_version']);
        $this->assertSame(User::orderBy('id')->pluck('id')->all(), array_column($data['users'], 'id'));
        $this->assertSame('Întrebare exportată', $data['tests'][0]['questions'][0]['content']);

        Question::query()->delete();
        $test->forceDelete();
        $event->delete();
        $this->post('/api/admin/import', [
            'backup_file' => UploadedFile::fake()->createWithContent('backup.json', $content),
        ], ['Accept' => 'application/json'])->assertOk();

        $this->assertDatabaseHas('tests', ['id' => $test->id, 'title' => 'Test exportat']);
        $this->assertDatabaseHas('questions', ['content' => 'Întrebare exportată']);
        $this->assertDatabaseHas('events', ['id' => $event->id, 'title' => 'Eveniment exportat']);
    }

    public function test_export_request_returns_immediately_and_is_private_to_its_author(): void
    {
        Queue::fake();
        $admin = User::factory()->create(['role' => 'admin']);
        $otherAdmin = User::factory()->create(['role' => 'admin']);

        $id = $this->actingAs($admin, 'sanctum')->postJson('/api/admin/export')
            ->assertStatus(202)->assertJsonPath('status', 'pending')->json('id');
        Queue::assertPushed(\App\Jobs\GenerateDataExportJob::class);

        $this->getJson("/api/admin/export/{$id}/download")->assertNotFound();
        $this->actingAs($otherAdmin, 'sanctum')->getJson("/api/admin/export/{$id}")->assertNotFound();
    }

    public function test_import_recreates_deleted_accounts_courses_exams_and_keeps_answers_and_times(): void
    {
        $admin = User::factory()->create(['role' => 'admin']);
        $gone = User::factory()->create(['role' => 'student', 'email' => 'ana@volta.test', 'created_at' => '2026-09-01 10:00:00']);
        $trashed = User::factory()->create(['role' => 'student', 'email' => 'ion@volta.test']);
        $course = Course::factory()->published()->create(['teacher_id' => $gone->id]);
        $test = Test::factory()->create();
        $question = Question::factory()->create(['test_id' => $test->id, 'answers' => [['text' => 'Da', 'is_correct' => true]]]);
        CourseTest::create(['course_id' => $course->id, 'test_id' => $test->id, 'scope' => 'course']);
        $team = Team::create(['name' => 'Echipa', 'owner_id' => $admin->id]);
        $team->users()->attach([$gone->id, $trashed->id]);
        $team->courses()->attach($course->id);
        $exam = Exam::forceCreate(['title' => 'Examen', 'settings' => ['access_mode' => 'teams']]);
        $examQuestion = ExamQuestion::create(['exam_id' => $exam->id, 'question_text' => 'Cât?', 'payload' => ['x' => 1]]);
        $examQuestion->answers()->create(['answer_text' => 'Atât', 'is_correct' => true]);

        $this->actingAs($admin, 'sanctum');
        $id = $this->postJson('/api/admin/export')->json('id');
        $content = $this->get("/api/admin/export/{$id}/download")->streamedContent();

        $course->delete();
        $test->delete(); // rămâne în bază, șters logic
        $question->delete();
        $exam->delete();
        ExamQuestion::query()->delete();
        $team->delete();
        $trashed->delete();
        $gone->forceDelete();

        $this->post('/api/admin/import', [
            'backup_file' => UploadedFile::fake()->createWithContent('backup.json', $content),
        ], ['Accept' => 'application/json'])->assertOk()->assertJsonPath('created_users', 1);

        $ana = User::where('email', 'ana@volta.test')->firstOrFail();
        $this->assertTrue(Hash::check('volta2026', $ana->password));
        $this->assertTrue((bool) $ana->must_change_password);
        $this->assertSame('2026-09-01 10:00:00', $ana->created_at->format('Y-m-d H:i:s'));
        $this->assertNotNull(User::find($trashed->id));
        $this->assertSame($ana->id, Course::findOrFail($course->id)->teacher_id);
        $this->assertNotNull(Test::find($test->id));
        $this->assertSame('Da', Question::findOrFail($question->id)->answers[0]['text']);
        $this->assertDatabaseHas('course_test', ['course_id' => $course->id, 'test_id' => $test->id]);
        $this->assertCount(2, Team::findOrFail($team->id)->users);
        $this->assertDatabaseHas('course_user', ['course_id' => $course->id, 'user_id' => $ana->id]);
        $this->assertSame('teams', Exam::findOrFail($exam->id)->settings['access_mode']);
        $this->assertDatabaseHas('exam_answers', ['answer_text' => 'Atât']);
    }

    public function test_importing_admin_keeps_access_and_a_broken_file_changes_nothing(): void
    {
        $admin = User::factory()->create(['role' => 'admin']);
        $this->actingAs($admin, 'sanctum');
        $import = fn (array $data) => $this->post('/api/admin/import', [
            'backup_file' => UploadedFile::fake()->createWithContent('backup.json', json_encode($data)),
        ], ['Accept' => 'application/json']);

        $import(['export_date' => now()->toISOString(), 'users' => [['id' => $admin->id, 'email' => $admin->email, 'name' => 'X', 'role' => 'student', 'status' => 'suspended']]])->assertOk();
        $this->assertSame('admin', $admin->fresh()->role);

        // titlu lipsă: al doilea curs cade, deci nici primul nu rămâne
        $import(['export_date' => now()->toISOString(), 'courses' => [['id' => 501, 'title' => 'Bun', 'description' => 'd'], ['id' => 502, 'title' => null]]])->assertStatus(500);
        $this->assertDatabaseMissing('courses', ['id' => 501]);
    }
}
