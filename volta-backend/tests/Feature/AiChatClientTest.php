<?php

namespace Tests\Feature;

use App\Services\AiChatClient;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Sleep;
use Tests\TestCase;

class AiChatClientTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        config(['ai.provider' => 'openai', 'ai.openai.api_key' => 'test-only', 'ai.openai.api_url' => 'https://ai.example.test/v1', 'ai.openai.model' => 'daily-model']);
        Sleep::fake();
    }

    private function ok(): array
    {
        return ['model' => 'daily-model', 'choices' => [['message' => ['content' => '{}'], 'finish_reason' => 'stop']], 'usage' => ['prompt_tokens' => 120, 'completion_tokens' => 40]];
    }

    public function test_usage_is_logged_per_feature_with_the_default_model(): void
    {
        Log::spy();
        Http::fake(['*' => Http::response($this->ok())]);

        $response = app(AiChatClient::class)->send('study_tool', ['messages' => []], 60);

        $this->assertSame('{}', AiChatClient::content($response));
        Http::assertSent(fn ($request) => $request['model'] === 'daily-model' && $request->url() === 'https://ai.example.test/v1/chat/completions'
            && ! isset($request['reasoning_effort']));
        Log::shouldHaveReceived('info')->with('AI usage', \Mockery::on(fn ($context) => $context['feature'] === 'study_tool'
            && $context['prompt_tokens'] === 120 && $context['completion_tokens'] === 40));
    }

    public function test_temporary_provider_error_is_retried_once(): void
    {
        Http::fake(['*' => Http::sequence()->push([], 503)->push($this->ok())]);

        $this->assertTrue(app(AiChatClient::class)->send('test_generation', ['messages' => []], 60)->successful());

        Http::assertSentCount(2);
        Sleep::assertSleptTimes(1);
    }

    public function test_request_errors_and_short_deadlines_are_not_retried(): void
    {
        Http::fake(['*' => Http::sequence()->push([], 400)->push([], 503)]);

        $this->assertSame(400, app(AiChatClient::class)->send('test_generation', ['messages' => []], 60)->status());
        $this->assertSame(503, app(AiChatClient::class)->send('test_generation', ['messages' => []], 10)->status());

        Http::assertSentCount(2);
    }

    public function test_groq_without_key_falls_back_to_openai(): void
    {
        config(['ai.provider' => 'groq', 'ai.groq.api_key' => '', 'ai.openai.creator_model' => 'creator-model', 'ai.openai.creator_quality_model' => '']);

        $this->assertSame('openai', AiChatClient::provider());
        $this->assertSame('creator-model', AiChatClient::model('openai', 'creator'));
        $this->assertSame('creator-model', AiChatClient::model('openai', 'quality'));
    }

    public function test_luna_is_called_without_reasoning(): void
    {
        Http::fake(['*' => Http::response($this->ok())]);

        app(AiChatClient::class)->send('guide_documents', ['model' => 'gpt-6-luna', 'messages' => []], 60);

        Http::assertSent(fn ($request) => $request['model'] === 'gpt-6-luna' && $request['reasoning_effort'] === 'none');
    }
}
