<?php

namespace Tests\Feature;

use App\Models\Course;
use App\Models\CourseTest;
use App\Models\Notification;
use App\Models\Question;
use App\Models\Test;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class NotificationApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_student_can_mark_notification_read(): void
    {
        $student = User::factory()->create(['role' => 'student']);
        $course = Course::factory()->published()->create();

        $notification = Notification::create([
            'user_id' => $student->id,
            'type' => 'course_published',
            'title' => 'Curs nou',
            'description' => 'Test',
            'data' => ['course_id' => $course->id],
            'action_url' => '/courses/' . $course->id,
            'severity' => 'info',
        ]);

        $this->actingAs($student, 'sanctum')
            ->patchJson("/api/notifications/{$notification->id}/read")
            ->assertOk();

        $this->assertNotNull($notification->fresh()->read_at);
    }

    public function test_mark_all_read_updates_all_for_user(): void
    {
        $student = User::factory()->create(['role' => 'student']);

        Notification::create([
            'user_id' => $student->id,
            'type' => 'course_enrolled',
            'title' => 'Înscriere',
            'description' => 'Test',
            'severity' => 'info',
        ]);

        $this->actingAs($student, 'sanctum')
            ->postJson('/api/notifications/mark-all-read')
            ->assertOk();

        $this->assertEquals(
            0,
            Notification::where('user_id', $student->id)->whereNull('read_at')->count()
        );
    }

    public function test_unread_count_endpoint(): void
    {
        $student = User::factory()->create(['role' => 'student']);

        Notification::create([
            'user_id' => $student->id,
            'type' => 'new_message',
            'title' => 'Mesaj',
            'description' => 'Salut',
            'severity' => 'info',
        ]);

        $this->actingAs($student, 'sanctum')
            ->getJson('/api/notifications/unread-count')
            ->assertOk()
            ->assertJsonPath('count', 1);
    }

    public function test_admin_is_notified_once_when_a_test_completes_the_course(): void
    {
        $admin = User::factory()->create(['role' => 'admin', 'status' => 'active']);
        $student = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $course = Course::factory()->published()->create(['teacher_id' => $admin->id]);
        $test = Test::factory()->published()->create(['passing_score' => 50, 'max_attempts' => null, 'randomize_answers' => false]);
        $question = Question::factory()->create(['test_id' => $test->id, 'points' => 1]);
        CourseTest::create(['course_id' => $course->id, 'test_id' => $test->id, 'scope' => 'course', 'required' => true, 'passing_score' => 50, 'order' => 0]);
        $student->assignedCourses()->attach($course->id, ['enrolled' => true, 'enrolled_at' => now()]);

        foreach ([1, 2] as $attempt) {
            $this->actingAs($student, 'sanctum')->getJson("/api/exams/{$test->id}?course_id={$course->id}&start=1&new_attempt=1")->assertOk();
            $this->actingAs($student, 'sanctum')
                ->postJson("/api/exams/{$test->id}/submit", ['course_id' => $course->id, 'answers' => [$question->id => 0]])
                ->assertOk()
                ->assertJsonPath('result.passed', true);

            $this->assertSame(1, Notification::where('user_id', $admin->id)->where('type', 'course_completed')->count(), "încercarea {$attempt}");
        }
    }
}
