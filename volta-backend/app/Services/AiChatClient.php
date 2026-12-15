<?php

namespace App\Services;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Sleep;

/**
 * Un singur drum către /chat/completions pentru apelurile AI fără streaming: aceleași chei,
 * timeout-uri și SSL, o reîncercare la erori temporare ale providerului și consumul de tokeni
 * jurnalizat pe funcție (`AI usage`).
 */
class AiChatClient
{
    private const TRANSIENT = [429, 500, 502, 503, 504];

    /** Sub atâtea secunde rămase nu mai reîncercăm: a doua cerere n-ar avea timp să termine. */
    private const MIN_RETRY_WINDOW = 20;

    /**
     * Fără `model` în payload se folosește modelul zilnic al providerului.
     * Răspunsul e returnat neschimbat; apelantul decide ce mesaj arată la eșec.
     */
    public function send(string $feature, array $payload, int $timeout, ?string $provider = null): Response
    {
        $provider ??= self::provider();
        if (! config("ai.$provider.api_key")) {
            throw new \RuntimeException('Cheia AI nu este configurată.');
        }
        $payload['model'] ??= self::model($provider);
        $payload = self::withoutReasoning($payload);
        $deadline = microtime(true) + $timeout;

        for ($attempt = 1; ; $attempt++) {
            $remaining = max(1, (int) floor($deadline - microtime(true)));
            $started = microtime(true);
            try {
                $response = Http::withToken((string) config("ai.$provider.api_key"))->acceptJson()
                    ->withOptions(['verify' => (bool) config('ai.verify_ssl', true)])
                    ->timeout($remaining)->connectTimeout(min(max(5, (int) config('ai.timeouts.connect', 15)), $remaining))
                    ->post(rtrim((string) config("ai.$provider.api_url"), '/').'/chat/completions', $payload);
            } catch (ConnectionException $e) {
                if ($attempt === 1 && $deadline - microtime(true) >= self::MIN_RETRY_WINDOW) {
                    continue;
                }
                throw $e;
            }
            self::logUsage($feature, $provider, (string) (data_get($response->json(), 'model') ?: $payload['model']), $response->status(),
                (array) data_get($response->json(), 'usage', []), data_get($response->json(), 'choices.0.finish_reason'), $started, $attempt);

            $retryAfter = min(5, max(1, (int) $response->header('Retry-After')));
            if ($attempt === 1 && in_array($response->status(), self::TRANSIENT, true)
                && $deadline - microtime(true) - $retryAfter >= self::MIN_RETRY_WINDOW) {
                Sleep::for($retryAfter)->seconds();

                continue;
            }

            return $response;
        }
    }

    /**
     * Providerul configurat; o instalare pe Groq fără cheie, dar cu cheie OpenAI, folosește OpenAI.
     */
    public static function provider(): string
    {
        $provider = (string) config('ai.provider', 'openai');
        if ($provider === 'groq' && ! config('ai.groq.api_key') && config('ai.openai.api_key')) {
            return 'openai';
        }

        return $provider;
    }

    /**
     * daily = modelul de zi cu zi; creator = crearea de conținut; quality = cel mai bun model configurat.
     */
    public static function model(string $provider, string $tier = 'daily'): string
    {
        $chain = match ($tier) {
            'quality' => ["ai.$provider.creator_quality_model", "ai.$provider.creator_model", "ai.$provider.model"],
            'creator' => ["ai.$provider.creator_model", "ai.$provider.model"],
            default => ["ai.$provider.model"],
        };
        foreach ($chain as $key) {
            if ($model = trim((string) config($key))) {
                return $model;
            }
        }

        return $provider === 'groq' ? 'llama-3.1-8b-instant' : 'gpt-6-luna';
    }

    /**
     * gpt-6-luna gândește implicit pe medium, iar acei tokeni se plătesc ca ieșire.
     * none îl ține la prețul de listă.
     */
    public static function withoutReasoning(array $payload): array
    {
        $model = (string) ($payload['model'] ?? '');
        if (str_starts_with($model, 'gpt-6-luna') && ! array_key_exists('reasoning_effort', $payload)) {
            $payload['reasoning_effort'] = 'none';
        }

        return $payload;
    }

    /**
     * Mesajul pentru utilizator la un răspuns eșuat al providerului. Codul HTTP rămâne doar în log (`AI usage`).
     */
    public static function failureMessage(int $status, string $task): string
    {
        return match (true) {
            in_array($status, [401, 403], true) => 'Volt nu este configurat corect. Anunță administratorul platformei.',
            $status === 429 => 'Volt este suprasolicitat acum. Reîncearcă în câteva minute.',
            default => "Volt nu a putut {$task}. Reîncearcă.",
        };
    }

    /**
     * Conținutul primului răspuns, sau null când providerul n-a returnat text.
     */
    public static function content(Response $response): ?string
    {
        $content = data_get($response->json(), 'choices.0.message.content');

        return is_string($content) ? $content : null;
    }

    /**
     * Folosit și de răspunsurile cu streaming din AIController, care nu trec prin send().
     */
    public static function logUsage(string $feature, string $provider, string $model, int $status, array $usage, ?string $finishReason, float $started, int $attempt = 1): void
    {
        Log::info('AI usage', [
            'feature' => $feature,
            'provider' => $provider,
            'model' => $model,
            'status' => $status,
            'attempt' => $attempt,
            'prompt_tokens' => (int) ($usage['prompt_tokens'] ?? 0),
            'completion_tokens' => (int) ($usage['completion_tokens'] ?? 0),
            'finish_reason' => $finishReason,
            'duration_ms' => (int) round((microtime(true) - $started) * 1000),
        ]);
    }
}
