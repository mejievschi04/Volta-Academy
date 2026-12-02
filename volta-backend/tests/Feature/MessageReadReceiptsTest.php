<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Carbon;
use Tests\TestCase;

class MessageReadReceiptsTest extends TestCase
{
    use RefreshDatabase;

    private function send(User $from, int $conversationId, string $text): int
    {
        return (int) $this->actingAs($from, 'sanctum')
            ->postJson("/api/messages/conversations/{$conversationId}/messages", ['content' => $text])
            ->assertCreated()
            ->json('data.id');
    }

    private function messages(User $viewer, int $conversationId): array
    {
        return $this->actingAs($viewer, 'sanctum')
            ->getJson("/api/messages/conversations/{$conversationId}/messages")
            ->assertOk()
            ->json('data');
    }

    public function test_direct_message_shows_when_the_other_person_saw_it(): void
    {
        $ana = User::factory()->create(['role' => 'student', 'status' => 'active', 'name' => 'Ana']);
        $ion = User::factory()->create(['role' => 'student', 'status' => 'active', 'name' => 'Ion']);
        $conversationId = (int) $this->actingAs($ana, 'sanctum')
            ->postJson('/api/messages/conversations', ['type' => 'direct', 'participant_id' => $ion->id])
            ->json('data.id');

        $this->travelTo(Carbon::parse('2026-12-02 10:00:00', 'UTC'));
        $messageId = $this->send($ana, $conversationId, 'Salut');

        $mine = $this->messages($ana, $conversationId)[0];
        $this->assertSame(['recipients_count' => 1, 'seen_count' => 0, 'seen_at' => null], $mine['receipt']);

        // Ion deschide conversația la 10:05
        $this->travelTo(Carbon::parse('2026-12-02 10:05:00', 'UTC'));
        $theirs = $this->messages($ion, $conversationId)[0];
        $this->assertNull($theirs['receipt'], 'destinatarul nu vede confirmările mesajelor altcuiva');
        $this->actingAs($ion, 'sanctum')->postJson("/api/messages/conversations/{$conversationId}/read")->assertOk();

        $mine = $this->messages($ana, $conversationId)[0];
        $this->assertSame(1, $mine['receipt']['seen_count']);
        $this->assertSame('2026-12-02T10:05:00.000000Z', $mine['receipt']['seen_at']);

        $info = $this->actingAs($ana, 'sanctum')
            ->getJson("/api/messages/conversations/{$conversationId}/messages/{$messageId}/reads")
            ->assertOk();
        $this->assertSame('Ion', $info->json('data.seen.0.name'));
        $this->assertSame('2026-12-02T10:05:00.000000Z', $info->json('data.seen.0.seen_at'));
        $this->assertSame([], $info->json('data.not_seen'));

        $this->actingAs($ion, 'sanctum')
            ->getJson("/api/messages/conversations/{$conversationId}/messages/{$messageId}/reads")
            ->assertForbidden();
    }

    public function test_group_message_shows_who_saw_it_and_when(): void
    {
        $admin = User::factory()->create(['role' => 'admin', 'status' => 'active', 'name' => 'Admin']);
        $ana = User::factory()->create(['role' => 'student', 'status' => 'active', 'name' => 'Ana']);
        $ion = User::factory()->create(['role' => 'student', 'status' => 'active', 'name' => 'Ion']);
        $maria = User::factory()->create(['role' => 'student', 'status' => 'active', 'name' => 'Maria']);
        $conversationId = (int) $this->actingAs($admin, 'sanctum')
            ->postJson('/api/messages/conversations', [
                'type' => 'group',
                'name' => 'Echipa',
                'participant_ids' => [$ana->id, $ion->id, $maria->id],
            ])
            ->assertCreated()
            ->json('data.id');

        $this->travelTo(Carbon::parse('2026-12-02 09:00:00', 'UTC'));
        $first = $this->send($admin, $conversationId, 'Primul');
        $this->travelTo(Carbon::parse('2026-12-02 09:10:00', 'UTC'));
        $this->actingAs($ion, 'sanctum')->postJson("/api/messages/conversations/{$conversationId}/read")->assertOk();

        $this->travelTo(Carbon::parse('2026-12-02 09:20:00', 'UTC'));
        $second = $this->send($admin, $conversationId, 'Al doilea');
        $this->travelTo(Carbon::parse('2026-12-02 09:30:00', 'UTC'));
        $this->actingAs($ana, 'sanctum')->postJson("/api/messages/conversations/{$conversationId}/read")->assertOk();
        // Ion citește din nou: ora la care a văzut primul mesaj rămâne 09:10
        $this->actingAs($ion, 'sanctum')->postJson("/api/messages/conversations/{$conversationId}/read")->assertOk();

        $receipts = collect($this->messages($admin, $conversationId))->keyBy('id');
        $this->assertSame(3, $receipts[$first]['receipt']['recipients_count']);
        $this->assertSame(2, $receipts[$first]['receipt']['seen_count']);
        $this->assertSame(2, $receipts[$second]['receipt']['seen_count']);

        $info = $this->actingAs($admin, 'sanctum')
            ->getJson("/api/messages/conversations/{$conversationId}/messages/{$first}/reads")
            ->assertOk();
        $this->assertSame(['Ion', 'Ana'], collect($info->json('data.seen'))->pluck('name')->all());
        $this->assertSame('2026-12-02T09:10:00.000000Z', $info->json('data.seen.0.seen_at'));
        $this->assertSame('2026-12-02T09:30:00.000000Z', $info->json('data.seen.1.seen_at'));
        $this->assertSame(['Maria'], collect($info->json('data.not_seen'))->pluck('name')->all());

        // cine citește nu apare ca „văzut” la propriile mesaje
        $this->travelTo(Carbon::parse('2026-12-02 09:40:00', 'UTC'));
        $anaMessage = $this->send($ana, $conversationId, 'Am văzut');
        $this->actingAs($ana, 'sanctum')->postJson("/api/messages/conversations/{$conversationId}/read")->assertOk();
        $this->assertDatabaseMissing('message_reads', ['message_id' => $anaMessage, 'user_id' => $ana->id]);
    }
}
