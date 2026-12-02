<?php

namespace App\Support;

use App\Events\ChatChanged;
use App\Models\Conversation;
use Illuminate\Support\Facades\Log;

/**
 * Anunță instant (WebSocket, Laravel Reverb) participanții că o conversație s-a schimbat.
 * Trimiterea are loc după ce răspunsul a plecat la utilizator și nu poate strica cererea:
 * dacă serverul de timp real nu merge, aplicația rămâne pe polling.
 */
class ChatRealtime
{
    /**
     * @param  iterable<int|string>  $userIds
     */
    public static function notify(iterable $userIds, int $conversationId, string $kind, ?int $messageId = null): void
    {
        $ids = collect($userIds)->map(fn ($id) => (int) $id)->filter(fn ($id) => $id > 0)->unique()->values()->all();
        if ($ids === [] || in_array(config('broadcasting.default'), [null, 'null'], true)) {
            return;
        }

        defer(function () use ($ids, $conversationId, $kind, $messageId) {
            // Pusher/Reverb primesc cel mult 100 de canale pe trimitere
            foreach (array_chunk($ids, 100) as $chunk) {
                try {
                    event(new ChatChanged($chunk, $conversationId, $kind, $messageId));
                } catch (\Throwable $e) {
                    Log::warning('Chat realtime: semnalul nu a putut fi trimis', [
                        'conversation_id' => $conversationId,
                        'kind' => $kind,
                        'error' => $e->getMessage(),
                    ]);
                }
            }
        });
    }

    /** @return array<int> toți participanții conversației (directă sau grup) */
    public static function participantIds(Conversation $conversation): array
    {
        if ($conversation->is_group) {
            $conversation->loadMissing('participants');

            return $conversation->participants->pluck('id')->map(fn ($id) => (int) $id)->all();
        }

        return array_values(array_filter([(int) $conversation->user1_id, (int) $conversation->user2_id]));
    }

    /**
     * Setările pentru client. Gol (enabled=false) dacă timpul real nu e configurat: clientul rămâne pe polling.
     *
     * @return array<string, mixed>
     */
    public static function clientConfig(): array
    {
        $key = (string) config('reverb.apps.apps.0.key');
        if (config('broadcasting.default') !== 'reverb' || $key === '') {
            return ['enabled' => false];
        }

        return [
            'enabled' => true,
            'key' => $key,
            // gol = același domeniu și port ca aplicația (proxy Nginx pe /app)
            'host' => (string) config('messages.realtime.public_host', ''),
            'port' => (int) config('messages.realtime.public_port', 0) ?: null,
            'scheme' => (string) config('messages.realtime.public_scheme', ''),
        ];
    }
}
