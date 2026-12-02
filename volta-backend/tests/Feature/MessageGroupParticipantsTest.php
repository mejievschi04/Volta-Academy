<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class MessageGroupParticipantsTest extends TestCase
{
    use RefreshDatabase;

    public function test_members_load_the_group_participants_and_managers_add_or_remove_people(): void
    {
        $admin = User::factory()->create(['role' => 'admin', 'status' => 'active', 'name' => 'Admin']);
        $ana = User::factory()->create(['role' => 'student', 'status' => 'active', 'name' => 'Ana']);
        $ion = User::factory()->create(['role' => 'student', 'status' => 'active', 'name' => 'Ion']);
        $maria = User::factory()->create(['role' => 'student', 'status' => 'active', 'name' => 'Maria']);
        $outsider = User::factory()->create(['role' => 'student', 'status' => 'active', 'name' => 'Străin']);

        $groupId = (int) $this->actingAs($admin, 'sanctum')
            ->postJson('/api/messages/conversations', [
                'type' => 'group',
                'name' => 'Echipa',
                'participant_ids' => [$ana->id, $ion->id],
            ])
            ->assertCreated()
            ->json('data.id');

        $list = $this->actingAs($ana, 'sanctum')->getJson("/api/messages/conversations/{$groupId}/participants")->assertOk();
        $this->assertEqualsCanonicalizing(['Admin', 'Ana', 'Ion'], collect($list->json('data'))->pluck('name')->all());
        $this->assertSame('owner', collect($list->json('data'))->firstWhere('name', 'Admin')['group_role']);

        $this->actingAs($outsider, 'sanctum')->getJson("/api/messages/conversations/{$groupId}/participants")->assertForbidden();

        // un membru obișnuit nu poate adăuga sau elimina
        $this->actingAs($ana, 'sanctum')
            ->postJson("/api/messages/conversations/{$groupId}/participants", ['participant_ids' => [$maria->id]])
            ->assertForbidden();
        $this->actingAs($ana, 'sanctum')
            ->deleteJson("/api/messages/conversations/{$groupId}/participants/{$ion->id}")
            ->assertForbidden();

        $this->actingAs($admin, 'sanctum')
            ->postJson("/api/messages/conversations/{$groupId}/participants", ['participant_ids' => [$maria->id, $outsider->id]])
            ->assertOk();
        $this->actingAs($admin, 'sanctum')
            ->deleteJson("/api/messages/conversations/{$groupId}/participants/{$ion->id}")
            ->assertOk();

        $names = collect($this->actingAs($admin, 'sanctum')
            ->getJson("/api/messages/conversations/{$groupId}/participants")
            ->json('data'))->pluck('name')->all();
        $this->assertEqualsCanonicalizing(['Admin', 'Ana', 'Maria', 'Străin'], $names);
    }
}
