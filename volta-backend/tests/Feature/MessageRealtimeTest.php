<?php

namespace Tests\Feature;

use App\Events\ChatChanged;
use App\Models\User;
use Illuminate\Support\Facades\Event;
use Tests\TestCase;
use Illuminate\Foundation\Testing\RefreshDatabase;

/**
 * Chat instant: fiecare schimbare trimite un semnal pe canalul privat al participanților.
 */
class MessageRealtimeTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->withoutDefer();
        config([
            'broadcasting.default' => 'reverb',
            'broadcasting.connections.reverb.key' => 'test-key',
            'broadcasting.connections.reverb.secret' => 'test-secret',
            'broadcasting.connections.reverb.app_id' => 'test-app',
            'reverb.apps.apps.0.key' => 'test-key',
        ]);
        // canalele s-au înregistrat pe driverul „null” la pornire: le înregistrăm și pe reverb
        app(\Illuminate\Broadcasting\BroadcastManager::class)->forgetDrivers();
        require base_path('routes/channels.php');
    }

    private function user(string $role = 'student'): User
    {
        return User::factory()->create(['role' => $role, 'status' => 'active']);
    }

    /** @return array<int, array{kind: string, users: array<int>}> */
    private function signals(): array
    {
        return Event::dispatched(ChatChanged::class)
            ->map(fn ($call) => ['kind' => $call[0]->kind, 'users' => collect($call[0]->userIds)->sort()->values()->all()])
            ->values()->all();
    }

    public function test_sending_editing_and_reading_signal_the_participants(): void
    {
        Event::fake([ChatChanged::class]);
        $ana = $this->user();
        $ion = $this->user();
        $other = $this->user();
        $id = (int) $this->actingAs($ana, 'sanctum')
            ->postJson('/api/messages/conversations', ['type' => 'direct', 'participant_id' => $ion->id])
            ->json('data.id');
        $both = collect([$ana->id, $ion->id])->sort()->values()->all();

        $messageId = (int) $this->actingAs($ana, 'sanctum')
            ->postJson("/api/messages/conversations/{$id}/messages", ['content' => 'Salut'])
            ->json('data.id');
        $this->actingAs($ana, 'sanctum')
            ->patchJson("/api/messages/conversations/{$id}/messages/{$messageId}", ['content' => 'Salut!'])
            ->assertOk();
        $this->actingAs($ion, 'sanctum')->postJson("/api/messages/conversations/{$id}/read")->assertOk();
        // a doua citire nu schimbă nimic: fără semnal
        $this->actingAs($ion, 'sanctum')->postJson("/api/messages/conversations/{$id}/read")->assertOk();

        $this->assertSame([
            ['kind' => 'message', 'users' => $both],
            ['kind' => 'edit', 'users' => $both],
            ['kind' => 'read', 'users' => $both],
        ], $this->signals());
        Event::assertDispatched(ChatChanged::class, fn (ChatChanged $e) => !in_array($other->id, $e->userIds, true));

        $event = Event::dispatched(ChatChanged::class)->first()[0];
        $this->assertSame('chat.changed', $event->broadcastAs());
        $this->assertSame(['conversation_id' => $id, 'kind' => 'message', 'message_id' => $messageId], $event->broadcastWith());
        $this->assertEqualsCanonicalizing(
            ['private-user.' . $ana->id, 'private-user.' . $ion->id],
            array_map(fn ($c) => $c->name, $event->broadcastOn()),
        );
    }

    public function test_group_changes_reach_removed_members_too(): void
    {
        Event::fake([ChatChanged::class]);
        $admin = $this->user('admin');
        [$a, $b, $c] = [$this->user(), $this->user(), $this->user()];
        $groupId = (int) $this->actingAs($admin, 'sanctum')
            ->postJson('/api/messages/conversations', ['type' => 'group', 'name' => 'G', 'participant_ids' => [$a->id, $b->id, $c->id]])
            ->json('data.id');
        $this->actingAs($admin, 'sanctum')
            ->deleteJson("/api/messages/conversations/{$groupId}/participants/{$c->id}")
            ->assertOk();

        $all = collect([$admin->id, $a->id, $b->id, $c->id])->sort()->values()->all();
        $this->assertSame([
            ['kind' => 'conversation', 'users' => $all],
            ['kind' => 'conversation', 'users' => $all],
        ], $this->signals());
    }

    public function test_users_can_only_listen_on_their_own_channel(): void
    {
        $ana = $this->user();
        $ion = $this->user();

        $this->actingAs($ana, 'sanctum')
            ->postJson('/api/broadcasting/auth', ['socket_id' => '123.456', 'channel_name' => 'private-user.' . $ana->id])
            ->assertOk()
            ->assertJsonStructure(['auth']);
        $this->actingAs($ana, 'sanctum')
            ->postJson('/api/broadcasting/auth', ['socket_id' => '123.456', 'channel_name' => 'private-user.' . $ion->id])
            ->assertForbidden();
    }

    public function test_client_config_is_disabled_without_reverb(): void
    {
        $ana = $this->user();
        $this->actingAs($ana, 'sanctum')->getJson('/api/messages/realtime')
            ->assertOk()->assertJsonPath('data.enabled', true)->assertJsonPath('data.key', 'test-key');

        config(['broadcasting.default' => 'null']);
        $this->actingAs($ana, 'sanctum')->getJson('/api/messages/realtime')
            ->assertOk()->assertExactJson(['data' => ['enabled' => false]]);
    }

    public function test_a_broken_realtime_server_does_not_break_sending(): void
    {
        config(['broadcasting.connections.reverb.options' => ['host' => '127.0.0.1', 'port' => 1, 'scheme' => 'http', 'useTLS' => false]]);
        $ana = $this->user();
        $ion = $this->user();
        $id = (int) $this->actingAs($ana, 'sanctum')
            ->postJson('/api/messages/conversations', ['type' => 'direct', 'participant_id' => $ion->id])
            ->json('data.id');

        $this->actingAs($ana, 'sanctum')
            ->postJson("/api/messages/conversations/{$id}/messages", ['content' => 'Merge și fără timp real'])
            ->assertCreated();
    }
}
