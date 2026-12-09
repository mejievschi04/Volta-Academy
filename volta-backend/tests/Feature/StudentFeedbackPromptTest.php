<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Tests\TestCase;

class StudentFeedbackPromptTest extends TestCase
{
    use RefreshDatabase;

    public function test_prompt_stays_completed_after_feedback(): void
    {
        $student = User::factory()->create([
            'role' => 'student',
            'status' => 'active',
            'password' => Hash::make('Password123'),
            'must_change_password' => false,
        ]);

        $this->postJson('/api/auth/login', ['email' => $student->email, 'password' => 'Password123'])
            ->assertOk()->assertJsonPath('user.feedback_prompt_completed', false);

        $this->postJson('/api/feedback', ['rating' => 4, 'message' => 'ok'])->assertNoContent();
        $this->assertNotNull($student->fresh()->feedback_prompt_completed_at, 'DB flag');
        $this->app['auth']->forgetGuards();
        $this->getJson('/api/auth/me')->assertJsonPath('user.feedback_prompt_completed', true);
    }
}
