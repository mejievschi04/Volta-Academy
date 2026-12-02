<?php

namespace Tests\Feature;

use App\Models\User;
use App\Support\MessageFormatting;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class MessageFormattingTest extends TestCase
{
    use RefreshDatabase;

    private function directConversation(User $from, User $to): int
    {
        return (int) $this->actingAs($from, 'sanctum')
            ->postJson('/api/messages/conversations', ['type' => 'direct', 'participant_id' => $to->id])
            ->assertSuccessful()
            ->json('data.id');
    }

    public function test_bold_italic_and_underline_are_kept_and_everything_else_is_stripped(): void
    {
        $result = MessageFormatting::normalize(
            '<p><strong class="x" onclick="alert(1)">Gras</strong> <em>cursiv</em> <u>subliniat</u></p>'
            . '<p><b>b</b><i>i</i><a href="javascript:alert(1)">link</a><script>alert(1)</script><img src=x onerror=alert(1)></p>',
            'html'
        );

        $this->assertSame('html', $result['format']);
        $this->assertSame(
            '<p><strong>Gras</strong> <em>cursiv</em> <u>subliniat</u></p><p><strong>b</strong><em>i</em>link</p>',
            $result['content']
        );
        $this->assertSame("Gras cursiv subliniat\nbilink", $result['text']);
    }

    public function test_html_without_formatting_is_stored_as_plain_text_with_line_breaks(): void
    {
        $result = MessageFormatting::normalize('<p></p><p>Primul rând<br>al doilea</p><p>&lt;b&gt; nu e tag</p><p></p>', 'html');

        $this->assertSame('text', $result['format']);
        $this->assertSame("Primul rând\nal doilea\n<b> nu e tag", $result['content']);
    }

    public function test_formatted_message_is_sent_and_previewed_as_plain_text(): void
    {
        $ana = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $ion = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $conversationId = $this->directConversation($ana, $ion);

        $sent = $this->actingAs($ana, 'sanctum')
            ->postJson("/api/messages/conversations/{$conversationId}/messages", [
                'content' => '<p>Ședința e <strong>mâine</strong> la <u>ora 9</u></p>',
                'format' => 'html',
            ])
            ->assertCreated();
        $this->assertSame('html', $sent->json('data.format'));
        $this->assertSame('<p>Ședința e <strong>mâine</strong> la <u>ora 9</u></p>', $sent->json('data.content'));

        $list = $this->actingAs($ion, 'sanctum')->getJson('/api/messages/conversations')->assertOk();
        $this->assertSame('Ședința e mâine la ora 9', collect($list->json('data'))->firstWhere('id', $conversationId)['lastMessage']['content']);

        $this->actingAs($ion, 'sanctum')
            ->getJson('/api/messages/conversations/search?q=' . urlencode('mâine la ora'))
            ->assertOk()
            ->assertJsonPath('data.0.id', $conversationId);
    }

    public function test_plain_messages_still_work_and_formatting_can_be_added_by_editing(): void
    {
        $ana = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $ion = User::factory()->create(['role' => 'student', 'status' => 'active']);
        $conversationId = $this->directConversation($ana, $ion);

        $sent = $this->actingAs($ana, 'sanctum')
            ->postJson("/api/messages/conversations/{$conversationId}/messages", ['content' => 'Text <b>simplu</b>'])
            ->assertCreated();
        $this->assertSame('text', $sent->json('data.format'));
        $this->assertSame('Text <b>simplu</b>', $sent->json('data.content'));

        $edited = $this->actingAs($ana, 'sanctum')
            ->patchJson("/api/messages/conversations/{$conversationId}/messages/{$sent->json('data.id')}", [
                'content' => '<p>Text <em>simplu</em></p>',
                'format' => 'html',
            ])
            ->assertOk();
        $this->assertSame('html', $edited->json('data.format'));
        $this->assertNotNull($edited->json('data.edited_at'));

        $this->actingAs($ana, 'sanctum')
            ->postJson("/api/messages/conversations/{$conversationId}/messages", ['content' => '<p><strong> </strong></p>', 'format' => 'html'])
            ->assertUnprocessable();
    }
}
