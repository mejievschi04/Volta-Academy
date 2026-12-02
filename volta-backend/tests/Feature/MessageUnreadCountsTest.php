<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class MessageUnreadCountsTest extends TestCase
{
    use RefreshDatabase;

    private function unreadInList(User $viewer, int $conversationId, bool $summary = false): int
    {
        $rows = $this->actingAs($viewer, 'sanctum')
            ->getJson('/api/messages/conversations' . ($summary ? '?summary=1' : ''))
            ->assertOk()
            ->json('data');

        return (int) collect($rows)->firstWhere('id', $conversationId)['unreadCount'];
    }

    private function badge(User $viewer): int
    {
        return (int) $this->actingAs($viewer, 'sanctum')->getJson('/api/messages/unread-count')->assertOk()->json('data.unreadCount');
    }

    public function test_reading_a_group_clears_its_unread_count_only_for_the_reader(): void
    {
        $admin = User::factory()->create(['role' => 'admin', 'status' => 'active']);
        $ana = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $ion = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $groupId = (int) $this->actingAs($admin, 'sanctum')
            ->postJson('/api/messages/conversations', ['type' => 'group', 'name' => 'Echipa', 'participant_ids' => [$ana->id, $ion->id]])
            ->assertCreated()
            ->json('data.id');

        foreach (['Unu', 'Doi'] as $text) {
            $this->actingAs($admin, 'sanctum')->postJson("/api/messages/conversations/{$groupId}/messages", ['content' => $text])->assertCreated();
        }

        $this->assertSame(2, $this->unreadInList($ana, $groupId));
        $this->assertSame(2, $this->unreadInList($ana, $groupId, true));
        $this->assertSame(2, $this->badge($ana));

        $this->actingAs($ana, 'sanctum')->postJson("/api/messages/conversations/{$groupId}/read")->assertOk();

        $this->assertSame(0, $this->unreadInList($ana, $groupId));
        $this->assertSame(0, $this->unreadInList($ana, $groupId, true));
        $this->assertSame(0, $this->badge($ana));
        // Ion n-a citit încă
        $this->assertSame(2, $this->unreadInList($ion, $groupId));
        $this->assertSame(2, $this->badge($ion));
        // autorul nu are necitite din propriile mesaje
        $this->assertSame(0, $this->badge($admin));

        // un mesaj nou după citire e din nou necitit, doar el
        $this->actingAs($ion, 'sanctum')->postJson("/api/messages/conversations/{$groupId}/messages", ['content' => 'Trei'])->assertCreated();
        $this->assertSame(1, $this->unreadInList($ana, $groupId));
        $this->assertSame(1, $this->badge($ana));
    }

    public function test_direct_conversation_unread_count_still_clears_on_read(): void
    {
        $ana = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $ion = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $id = (int) $this->actingAs($ana, 'sanctum')
            ->postJson('/api/messages/conversations', ['type' => 'direct', 'participant_id' => $ion->id])
            ->json('data.id');
        $this->actingAs($ana, 'sanctum')->postJson("/api/messages/conversations/{$id}/messages", ['content' => 'Salut'])->assertCreated();

        $this->assertSame(1, $this->unreadInList($ion, $id));
        $this->assertSame(1, $this->badge($ion));
        $this->actingAs($ion, 'sanctum')->postJson("/api/messages/conversations/{$id}/read")->assertOk();
        $this->assertSame(0, $this->unreadInList($ion, $id));
        $this->assertSame(0, $this->badge($ion));
    }
}
