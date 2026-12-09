<?php

namespace Tests\Feature;

use App\Models\Event;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/**
 * Adminul pune manual cursanți în lista unui eveniment, nu doar ei se înscriu singuri.
 */
class EventManualParticipantsTest extends TestCase
{
    use RefreshDatabase;

    private User $admin;

    private User $student;

    private Event $event;

    protected function setUp(): void
    {
        parent::setUp();
        $this->admin = User::factory()->create(['role' => 'admin', 'status' => 'active']);
        $this->student = User::factory()->create(['role' => 'student', 'status' => 'active', 'name' => 'Ion Manual']);
        $start = now()->subDays(2);
        $this->event = Event::create([
            'title' => 'Webinar', 'description' => '-', 'type' => 'webinar', 'status' => 'published',
            'start_date' => $start->format('Y-m-d H:i:s'),
            'end_date' => $start->copy()->addHours(2)->format('Y-m-d H:i:s'),
            'access_type' => 'free', 'audience_type' => 'all', 'max_capacity' => 1,
        ]);
    }

    public function test_admin_adds_a_student_even_after_the_event_and_over_capacity(): void
    {
        $other = User::factory()->create(['role' => 'student', 'status' => 'active']);
        DB::table('event_user')->insert(['event_id' => $this->event->id, 'user_id' => $other->id, 'registered' => true, 'registered_at' => now()]);

        $this->actingAs($this->admin, 'sanctum')
            ->postJson("/api/admin/events/{$this->event->id}/participants", ['user_id' => $this->student->id])
            ->assertOk()
            ->assertJsonPath('registrations_count', 2)
            ->assertJsonFragment(['id' => $this->student->id]);

        $this->actingAs($this->admin, 'sanctum')
            ->putJson("/api/admin/events/{$this->event->id}/participants/{$this->student->id}/attendance", ['attended' => true])
            ->assertOk()
            ->assertJsonPath('attendance_count', 1);
    }

    public function test_candidates_exclude_registered_students_and_staff(): void
    {
        User::factory()->create(['role' => 'instructor', 'status' => 'active', 'name' => 'Ion Instructor']);

        $this->actingAs($this->admin, 'sanctum')
            ->getJson("/api/admin/events/{$this->event->id}/participants/candidates?search=Ion")
            ->assertOk()
            ->assertJsonCount(1)
            ->assertJsonPath('0.id', $this->student->id);

        $this->actingAs($this->admin, 'sanctum')
            ->postJson("/api/admin/events/{$this->event->id}/participants", ['user_id' => $this->student->id])
            ->assertOk();

        $this->actingAs($this->admin, 'sanctum')
            ->getJson("/api/admin/events/{$this->event->id}/participants/candidates?search=Ion")
            ->assertOk()
            ->assertJsonCount(0);
    }

    public function test_admin_removes_a_participant_and_staff_cannot_be_added(): void
    {
        $this->actingAs($this->admin, 'sanctum')
            ->postJson("/api/admin/events/{$this->event->id}/participants", ['user_id' => $this->student->id])
            ->assertOk();

        $this->actingAs($this->admin, 'sanctum')
            ->deleteJson("/api/admin/events/{$this->event->id}/participants/{$this->student->id}")
            ->assertOk()
            ->assertJsonPath('registrations_count', 0);

        $this->actingAs($this->admin, 'sanctum')
            ->postJson("/api/admin/events/{$this->event->id}/participants", ['user_id' => $this->admin->id])
            ->assertStatus(422);
    }

    public function test_analyst_and_other_instructors_cannot_change_the_list(): void
    {
        $analyst = User::factory()->create(['role' => 'analyst', 'status' => 'active']);
        $instructor = User::factory()->create(['role' => 'instructor', 'status' => 'active']);

        $this->actingAs($analyst, 'sanctum')
            ->postJson("/api/admin/events/{$this->event->id}/participants", ['user_id' => $this->student->id])
            ->assertForbidden();
        $this->actingAs($instructor, 'sanctum')
            ->postJson("/api/admin/events/{$this->event->id}/participants", ['user_id' => $this->student->id])
            ->assertForbidden();
    }
}
