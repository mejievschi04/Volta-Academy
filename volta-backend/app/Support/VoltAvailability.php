<?php

namespace App\Support;

use App\Services\AiChatClient;

class VoltAvailability
{
    public static function isConfigured(): bool
    {
        if (! config('ai.enabled', false)) {
            return false;
        }

        $provider = strtolower(trim(AiChatClient::provider()));
        if (! in_array($provider, ['groq', 'openai'], true)) {
            $provider = 'openai';
        }

        return trim((string) config("ai.{$provider}.api_key", '')) !== '';
    }
}
