<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class TestUpdateKeepsQuestionsTest extends TestCase
{
    use RefreshDatabase;

    public function test_updating_a_test_with_its_question_list_keeps_ids_and_metadata(): void
    {
        $admin = User::factory()->create(['role' => 'admin', 'status' => 'active']);
        $question = fn (string $content, array $extra = []) => [
            'type' => 'multiple_choice',
            'content' => $content,
            'answers' => [['text' => 'da', 'is_correct' => true], ['text' => 'nu', 'is_correct' => false]],
            ...$extra,
        ];

        $testId = $this->actingAs($admin, 'sanctum')->postJson('/api/admin/tests', [
            'title' => 'Primul ajutor',
            'questions' => [$question('Veche', ['points' => 4, 'metadata' => ['image' => 'poza.png']])],
        ])->assertCreated()->json('test.id');
        $existing = $this->getJson("/api/admin/tests/{$testId}")->json('questions.0');

        $saved = $this->putJson("/api/admin/tests/{$testId}", [
            'questions' => [$existing, $question('Nouă')],
        ])->assertOk()->json('test.questions');

        $this->assertSame(['Veche', 'Nouă'], array_column($saved, 'content'));
        $this->assertSame($existing['id'], $saved[0]['id']);
        $this->assertSame(['image' => 'poza.png'], $saved[0]['metadata']);
        $this->assertSame(4, $saved[0]['points']);
    }
}
