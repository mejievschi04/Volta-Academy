<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

/**
 * Ca pe Viber: „Șterge conversația” la o conversație directă o șterge doar pentru tine.
 */
class MessageDeleteForMeTest extends TestCase
{
    use RefreshDatabase;

    private function send(User $from, int $id, string $text): int
    {
        return (int) $this->actingAs($from, 'sanctum')
            ->postJson("/api/messages/conversations/{$id}/messages", ['content' => $text])
            ->assertCreated()
            ->json('data.id');
    }

    private function listIds(User $viewer, bool $summary = false): array
    {
        return collect($this->actingAs($viewer, 'sanctum')
            ->getJson('/api/messages/conversations' . ($summary ? '?summary=1' : ''))
            ->assertOk()
            ->json('data'))->pluck('id')->all();
    }

    private function contents(User $viewer, int $id): array
    {
        return collect($this->actingAs($viewer, 'sanctum')
            ->getJson("/api/messages/conversations/{$id}/messages")
            ->assertOk()
            ->json('data'))->pluck('content')->all();
    }

    public function test_deleting_a_direct_conversation_hides_it_only_for_me_until_a_new_message(): void
    {
        $ana = User::factory()->create(['role' => 'student', 'status' => 'active', 'name' => 'Ana']);
        $ion = User::factory()->create(['role' => 'student', 'status' => 'active', 'name' => 'Ion']);
        $id = (int) $this->actingAs($ana, 'sanctum')
            ->postJson('/api/messages/conversations', ['type' => 'direct', 'participant_id' => $ion->id])
            ->json('data.id');
        $this->send($ana, $id, 'Salut');
        $this->send($ion, $id, 'Bună, Ana');

        $this->actingAs($ana, 'sanctum')->deleteJson("/api/messages/conversations/{$id}")->assertOk();

        // la Ana dispare, la Ion rămâne tot
        $this->assertNotContains($id, $this->listIds($ana));
        $this->assertNotContains($id, $this->listIds($ana, true));
        $this->assertSame([], $this->contents($ana, $id));
        $this->assertContains($id, $this->listIds($ion));
        $this->assertSame(['Salut', 'Bună, Ana'], $this->contents($ion, $id));
        // necititul șters nu mai contează la Ana și nu devine „Văzut” la Ion
        $this->assertSame(0, (int) $this->actingAs($ana, 'sanctum')->getJson('/api/messages/unread-count')->json('data.unreadCount'));
        $this->actingAs($ana, 'sanctum')->postJson("/api/messages/conversations/{$id}/read")->assertOk();
        $this->assertFalse((bool) collect($this->actingAs($ion, 'sanctum')->getJson("/api/messages/conversations/{$id}/messages")->json('data'))->last()['receipt']['seen_count']);

        // nici căutarea nu o mai găsește la Ana; la Ion da
        $this->assertSame([], $this->actingAs($ana, 'sanctum')->getJson('/api/messages/conversations/search?q=Ion')->assertOk()->json('data'));
        $this->assertCount(1, $this->actingAs($ion, 'sanctum')->getJson('/api/messages/conversations/search?q=Ana')->assertOk()->json('data'));

        // Ion scrie din nou: la Ana reapare, doar cu mesajul nou
        $this->send($ion, $id, 'Mai ești?');
        $this->assertContains($id, $this->listIds($ana));
        $this->assertSame(['Mai ești?'], $this->contents($ana, $id));
        $row = collect($this->actingAs($ana, 'sanctum')->getJson('/api/messages/conversations')->json('data'))->firstWhere('id', $id);
        $this->assertSame('Mai ești?', $row['lastMessage']['content']);
        $this->assertSame(1, $row['unreadCount']);
        $this->assertSame(['Salut', 'Bună, Ana', 'Mai ești?'], $this->contents($ion, $id));
        $found = $this->actingAs($ana, 'sanctum')->getJson('/api/messages/conversations/search?q=Ion')->assertOk()->json('data');
        $this->assertSame('Mai ești?', $found[0]['lastMessage']['content']);
        $this->assertSame(1, $found[0]['unreadCount']);
    }

    public function test_reopening_a_deleted_conversation_starts_empty_and_shows_in_the_list(): void
    {
        $ana = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $ion = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $id = (int) $this->actingAs($ana, 'sanctum')
            ->postJson('/api/messages/conversations', ['type' => 'direct', 'participant_id' => $ion->id])
            ->json('data.id');
        $this->send($ion, $id, 'Vechi');
        $this->actingAs($ana, 'sanctum')->deleteJson("/api/messages/conversations/{$id}")->assertOk();

        $again = (int) $this->actingAs($ana, 'sanctum')
            ->postJson('/api/messages/conversations', ['type' => 'direct', 'participant_id' => $ion->id])
            ->json('data.id');
        $this->assertSame($id, $again);
        $this->assertContains($id, $this->listIds($ana));
        $this->assertSame([], $this->contents($ana, $id));
    }

    public function test_when_both_delete_the_conversation_is_removed_for_good(): void
    {
        $ana = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $ion = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $id = (int) $this->actingAs($ana, 'sanctum')
            ->postJson('/api/messages/conversations', ['type' => 'direct', 'participant_id' => $ion->id])
            ->json('data.id');
        $this->send($ana, $id, 'Salut');

        $this->actingAs($ana, 'sanctum')->deleteJson("/api/messages/conversations/{$id}")->assertOk();
        $this->assertDatabaseHas('conversations', ['id' => $id]);
        $this->actingAs($ion, 'sanctum')->deleteJson("/api/messages/conversations/{$id}")->assertOk();

        $this->assertDatabaseMissing('conversations', ['id' => $id]);
        $this->assertDatabaseMissing('messages', ['conversation_id' => $id]);
    }

    public function test_group_delete_still_removes_the_group_for_everyone_and_only_for_managers(): void
    {
        $admin = User::factory()->create(['role' => 'admin', 'status' => 'active']);
        $ana = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $ion = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $groupId = (int) $this->actingAs($admin, 'sanctum')
            ->postJson('/api/messages/conversations', ['type' => 'group', 'name' => 'G', 'participant_ids' => [$ana->id, $ion->id]])
            ->json('data.id');

        $this->actingAs($ana, 'sanctum')->deleteJson("/api/messages/conversations/{$groupId}")->assertForbidden();
        $this->actingAs($admin, 'sanctum')->deleteJson("/api/messages/conversations/{$groupId}")->assertOk();
        $this->assertDatabaseMissing('conversations', ['id' => $groupId]);
    }
}
