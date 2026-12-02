<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class MessageEditTest extends TestCase
{
    use RefreshDatabase;

    private function directConversation(User $from, User $to): int
    {
        return (int) $this->actingAs($from, 'sanctum')
            ->postJson('/api/messages/conversations', [
                'type' => 'direct',
                'participant_id' => $to->id,
            ])
            ->assertSuccessful()
            ->json('data.id');
    }

    public function test_sender_can_edit_own_message_and_the_other_side_sees_it_marked_edited(): void
    {
        $ana = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $ion = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $conversationId = $this->directConversation($ana, $ion);

        $sent = $this->actingAs($ana, 'sanctum')
            ->postJson("/api/messages/conversations/{$conversationId}/messages", ['content' => 'Salut, ne vedem la 5'])
            ->assertCreated();
        $this->assertNull($sent->json('data.edited_at'));
        $messageId = $sent->json('data.id');

        $edited = $this->actingAs($ana, 'sanctum')
            ->patchJson("/api/messages/conversations/{$conversationId}/messages/{$messageId}", ['content' => '  Salut, ne vedem la 6  '])
            ->assertOk();
        $this->assertSame('Salut, ne vedem la 6', $edited->json('data.content'));
        $this->assertNotNull($edited->json('data.edited_at'));

        $seen = $this->actingAs($ion, 'sanctum')
            ->getJson("/api/messages/conversations/{$conversationId}/messages")
            ->assertOk();
        $this->assertSame('Salut, ne vedem la 6', $seen->json('data.0.content'));
        $this->assertNotNull($seen->json('data.0.edited_at'));
        $this->assertFalse($seen->json('data.0.mine'));
    }

    public function test_saving_the_same_text_does_not_mark_the_message_edited(): void
    {
        $ana = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $ion = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $conversationId = $this->directConversation($ana, $ion);
        $messageId = $this->actingAs($ana, 'sanctum')
            ->postJson("/api/messages/conversations/{$conversationId}/messages", ['content' => 'Bună'])
            ->json('data.id');

        $this->actingAs($ana, 'sanctum')
            ->patchJson("/api/messages/conversations/{$conversationId}/messages/{$messageId}", ['content' => 'Bună'])
            ->assertOk()
            ->assertJsonPath('data.edited_at', null);
    }

    public function test_nobody_can_edit_someone_elses_message_or_empty_it(): void
    {
        $ana = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $ion = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $admin = User::factory()->create(['role' => 'admin', 'status' => 'active']);
        $conversationId = $this->directConversation($ana, $ion);
        $messageId = $this->actingAs($ana, 'sanctum')
            ->postJson("/api/messages/conversations/{$conversationId}/messages", ['content' => 'Original'])
            ->json('data.id');
        $url = "/api/messages/conversations/{$conversationId}/messages/{$messageId}";

        $this->actingAs($ion, 'sanctum')->patchJson($url, ['content' => 'Schimbat'])->assertForbidden();
        $this->actingAs($admin, 'sanctum')->patchJson($url, ['content' => 'Schimbat'])->assertForbidden();
        $this->actingAs($ana, 'sanctum')->patchJson($url, ['content' => '   '])->assertUnprocessable();

        $otherConversationId = $this->directConversation($ana, $admin);
        $this->actingAs($ana, 'sanctum')
            ->patchJson("/api/messages/conversations/{$otherConversationId}/messages/{$messageId}", ['content' => 'Schimbat'])
            ->assertNotFound();

        $this->assertDatabaseHas('messages', ['id' => $messageId, 'content' => 'Original', 'edited_at' => null]);
    }

    public function test_messages_sent_in_the_same_second_keep_their_order(): void
    {
        $ana = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $ion = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $conversationId = $this->directConversation($ana, $ion);

        $this->travelTo(now()->startOfSecond());
        foreach (['unu', 'doi', 'trei', 'patru'] as $text) {
            $this->actingAs($ana, 'sanctum')
                ->postJson("/api/messages/conversations/{$conversationId}/messages", ['content' => $text])
                ->assertCreated();
        }

        $this->assertSame(['unu', 'doi', 'trei', 'patru'], collect($this->actingAs($ion, 'sanctum')
            ->getJson("/api/messages/conversations/{$conversationId}/messages")
            ->json('data'))->pluck('content')->all());
    }
}
