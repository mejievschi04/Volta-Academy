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
            ->assertOk()->assertJsonPath('user.feedback_prompt_completed', false)
            // la prima intrare încă nu are despre ce să-și dea părerea
            ->assertJsonPath('user.feedback_prompt_due', false);
        $test = \App\Models\Test::factory()->published()->create();
        \App\Models\TestResult::create(['test_id' => $test->id, 'user_id' => $student->id, 'attempt_number' => 1, 'score' => 1, 'max_score' => 1,
            'percentage' => 100, 'passed' => true, 'status' => 'completed', 'completed_at' => now()]);
        $this->getJson('/api/auth/me')->assertJsonPath('user.feedback_prompt_due', true);

        $this->postJson('/api/feedback', ['rating' => 4, 'message' => 'ok'])->assertNoContent();
        $this->assertNotNull($student->fresh()->feedback_prompt_completed_at, 'DB flag');
        $this->app['auth']->forgetGuards();
        $this->getJson('/api/auth/me')->assertJsonPath('user.feedback_prompt_completed', true);
    }
}
