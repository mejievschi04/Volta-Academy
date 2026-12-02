<?php

namespace App\Events;

use Illuminate\Broadcasting\PrivateChannel;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;

/**
 * Semnal „s-a schimbat ceva în conversația X” trimis instant pe canalul privat al fiecărui participant.
 * Nu conține textul mesajelor: clientul își cere singur datele, cu drepturile și perspectiva lui
 * (necitite, confirmări, conversații șterse doar pentru el).
 */
class ChatChanged implements ShouldBroadcastNow
{
    /**
     * @param  array<int>  $userIds
     * @param  string  $kind  message | edit | read | conversation
     */
    public function __construct(
        public array $userIds,
        public int $conversationId,
        public string $kind,
        public ?int $messageId = null,
    ) {
    }

    /** @return array<PrivateChannel> */
    public function broadcastOn(): array
    {
        return array_map(fn (int $id) => new PrivateChannel('user.' . $id), $this->userIds);
    }

    public function broadcastAs(): string
    {
        return 'chat.changed';
    }

    /** @return array<string, mixed> */
    public function broadcastWith(): array
    {
        return [
            'conversation_id' => $this->conversationId,
            'kind' => $this->kind,
            'message_id' => $this->messageId,
        ];
    }
}
