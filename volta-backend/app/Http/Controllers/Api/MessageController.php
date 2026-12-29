<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Conversation;
use App\Models\Message;
use App\Models\Team;
use App\Models\User;
use Illuminate\Support\Collection;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use App\Support\ChatRealtime;
use App\Support\MessageFormatting;
use App\Support\SchemaCache;
use Illuminate\Support\Facades\Validator;

class MessageController extends Controller
{
    private static ?bool $hasConversationParticipantsTable = null;

    private function hasConversationParticipantsTable(): bool
    {
        if (self::$hasConversationParticipantsTable === null) {
            self::$hasConversationParticipantsTable = SchemaCache::hasTable('conversation_participants');
        }

        return self::$hasConversationParticipantsTable;
    }

    private function participantGroupRole(Conversation $conversation, User $participant): string
    {
        $gr = $participant->pivot->group_role ?? null;
        if (is_string($gr) && $gr !== '') {
            return $gr;
        }
        if ((int) $participant->id === (int) $conversation->created_by) {
            return 'owner';
        }

        return 'member';
    }

    private function mapGroupParticipantForApi(Conversation $conversation, User $participant): array
    {
        $gr = $this->participantGroupRole($conversation, $participant);

        return [
            'id' => $participant->id,
            'name' => $participant->name,
            'email' => $participant->email,
            'avatar' => $participant->avatar,
            'role' => $participant->role,
            'group_role' => $gr,
            'is_owner' => $gr === 'owner',
            'is_group_admin' => $gr === 'admin',
        ];
    }

    private function canManageGroup(Conversation $conversation, User $user): bool
    {
        if (!$conversation->is_group) {
            return false;
        }

        if ((string) $user->role === 'admin') {
            return true;
        }

        $conversation->loadMissing('participants');
        $gr = $conversation->groupRoleForUser((int) $user->id);
        if (!$gr && (int) $conversation->created_by === (int) $user->id) {
            return true;
        }

        return in_array($gr, ['owner', 'admin'], true);
    }

    private function canManageGroupRoles(Conversation $conversation, User $user): bool
    {
        if (!$conversation->is_group) {
            return false;
        }

        if ((string) $user->role === 'admin') {
            return true;
        }

        $conversation->loadMissing('participants');
        $gr = $conversation->groupRoleForUser((int) $user->id);
        if (!$gr && (int) $conversation->created_by === (int) $user->id) {
            return true;
        }

        return $gr === 'owner';
    }

    /**
     * Get all conversations for the authenticated user
     */
    public function getUnreadCount(Request $request)
    {
        $user = Auth::user();
        $userId = (int) $user->id;

        // Query optimizat: obținem IDs de conversații o singură dată și evităm whereHas + orWhereHas costisitor.
        $directConversationIds = Conversation::query()
            ->where('is_group', false)
            ->where(function ($pair) use ($userId) {
                $pair->where('user1_id', $userId)
                    ->orWhere('user2_id', $userId);
            })
            ->pluck('id')
            ->map(fn ($id) => (int) $id)
            ->all();

        $groupConversationIds = [];
        if ($this->hasConversationParticipantsTable()) {
            $groupConversationIds = DB::table('conversation_participants')
                ->where('user_id', $userId)
                ->pluck('conversation_id')
                ->map(fn ($id) => (int) $id)
                ->all();
        }

        $conversationIds = array_values(array_unique(array_merge($directConversationIds, $groupConversationIds)));
        if (empty($conversationIds)) {
            return response()->json([
                'data' => [
                    'unreadCount' => 0,
                ],
            ]);
        }

        $count = array_sum($this->unreadCountsFor($userId, $directConversationIds, $groupConversationIds));

        return response()->json([
            'data' => [
                'unreadCount' => $count,
            ],
        ]);
    }

    /**
     * Get all conversations for the authenticated user
     */
    public function getConversations(Request $request)
    {
        $user = Auth::user();
        $summaryOnly = filter_var($request->query('summary', false), FILTER_VALIDATE_BOOLEAN);

        if ($summaryOnly) {
            $conversations = Conversation::query()
                ->select('id', 'is_group', 'last_message_at', 'updated_at')
                ->where(function ($query) use ($user) {
                    $query->where(function ($sub) use ($user) {
                        $sub->where('is_group', false)
                            ->where(function ($pair) use ($user) {
                                $pair->where('user1_id', $user->id)
                                    ->orWhere('user2_id', $user->id);
                            });
                    });

                    if ($this->hasConversationParticipantsTable()) {
                        $query->orWhereHas('participants', function ($p) use ($user) {
                            $p->where('users.id', $user->id);
                        });
                    }
                })
                ->orderByDesc('last_message_at')
                ->get();

            $clears = $this->clearsFor((int) $user->id, $conversations->pluck('id')->all());
            $conversations = $conversations->reject(fn ($c) => (bool) ($clears[$c->id]->hidden ?? false))->values();

            if ($conversations->isEmpty()) {
                return response()->json([
                    'data' => [],
                ]);
            }

            $unreadByConversation = $this->unreadCountsForConversations((int) $user->id, $conversations);

            $summary = $conversations->map(function ($conversation) use ($unreadByConversation) {
                $unread = (int) ($unreadByConversation[$conversation->id] ?? 0);
                return [
                    'id' => $conversation->id,
                    'unreadCount' => $unread,
                ];
            });

            return response()->json([
                'data' => $summary,
            ]);
        }

        $conversations = Conversation::query()
            ->where(function ($query) use ($user) {
                $query->where(function ($sub) use ($user) {
                    $sub->where('is_group', false)
                        ->where(function ($pair) use ($user) {
                            $pair->where('user1_id', $user->id)
                                ->orWhere('user2_id', $user->id);
                        });
                });

                if ($this->hasConversationParticipantsTable()) {
                    $query->orWhereHas('participants', function ($p) use ($user) {
                        $p->where('users.id', $user->id);
                    });
                }
            })
            ->with(['user1', 'user2', 'participants'])
            ->orderBy('last_message_at', 'desc')
            ->get();
        // conversațiile directe șterse „doar pentru mine” nu apar până la un mesaj nou
        $clears = $this->clearsFor((int) $user->id, $conversations->pluck('id')->all());
        $conversations = $conversations->reject(fn ($c) => (bool) ($clears[$c->id]->hidden ?? false))->values();
        // o conversație directă deschisă de altcineva apare abia după primul mesaj
        $emptyForMe = $conversations->filter(fn ($c) => ! $c->is_group && $c->created_by
            && (int) $c->created_by !== (int) $user->id && ! isset($clears[$c->id]))->pluck('id');
        if ($emptyForMe->isNotEmpty()) {
            $withMessages = Message::whereIn('conversation_id', $emptyForMe)->distinct()->pluck('conversation_id');
            $conversations = $conversations->whereNotIn('id', $emptyForMe->diff($withMessages)->all())->values();
        }
        $unreadByConversation = $this->unreadCountsForConversations((int) $user->id, $conversations);
        $conversations = $conversations
            ->map(function ($conversation) use ($user, $unreadByConversation, $clears) {
                $lastMessage = $this->lastVisibleMessage($conversation, $clears[$conversation->id] ?? null);
                $isGroup = (bool) $conversation->is_group;
                $participant = !$isGroup ? $conversation->getOtherParticipant($user->id) : null;
                $groupParticipants = $isGroup
                    ? $conversation->participants
                        ->where('id', '!=', $user->id)
                        ->values()
                        ->map(fn ($p) => $this->mapGroupParticipantForApi($conversation, $p))->all()
                    : [];

                return [
                    'id' => $conversation->id,
                    'is_group' => $isGroup,
                    'name' => $isGroup ? ($conversation->name ?: 'Grup fără nume') : null,
                    'participant' => $participant ? [
                        'id' => $participant->id,
                        'name' => $participant->name,
                        'email' => $participant->email,
                        'avatar' => $participant->avatar,
                        'role' => $participant->role,
                    ] : null,
                    'participants' => $groupParticipants,
                    'lastMessage' => $lastMessage ? [
                        'content' => MessageFormatting::toPlainText($lastMessage->content, $lastMessage->format),
                        'created_at' => $lastMessage->created_at->toISOString(),
                        'sender_id' => $lastMessage->sender_id,
                    ] : null,
                    'unreadCount' => (int) ($unreadByConversation[$conversation->id] ?? 0),
                    'updated_at' => $conversation->last_message_at 
                        ? $conversation->last_message_at->toISOString() 
                        : $conversation->updated_at->toISOString(),
                ];
            });

        return response()->json([
            'data' => $conversations,
        ]);
    }

    /**
     * Get messages for a specific conversation
     */
    public function getMessages(Request $request, $conversationId)
    {
        $user = Auth::user();

        $conversation = Conversation::with('participants')->findOrFail($conversationId);
        if (!$conversation->hasParticipant((int) $user->id)) {
            abort(403, 'Nu ai acces la această conversație.');
        }

        $clearedUpTo = (int) ($this->clearsFor((int) $user->id, [$conversation->id])[$conversation->id]->cleared_message_id ?? 0);
        $messages = Message::where('conversation_id', $conversationId)
            ->when($clearedUpTo > 0, fn ($q) => $q->where('id', '>', $clearedUpTo))
            ->with('sender')
            ->orderBy('created_at', 'asc')
            ->orderBy('id', 'asc') // mesaje în aceeași secundă: ordinea trimiterii
            ->get();
        $receipts = $this->readReceiptsFor($conversation, $messages, $user);
        $messages = $messages->map(fn (Message $message) => $this->mapMessageForApi($message, $user, $receipts[$message->id] ?? null));

        return response()->json([
            'data' => $messages,
        ]);
    }

    /**
     * Send a message in a conversation
     */
    public function sendMessage(Request $request, $conversationId)
    {
        $user = Auth::user();

        $conversation = Conversation::with('participants')->findOrFail($conversationId);
        if (!$conversation->hasParticipant((int) $user->id)) {
            abort(403, 'Nu ai acces la această conversație.');
        }

        $validator = Validator::make($request->all(), [
            'content' => 'required|string|max:20000',
            'format' => 'nullable|in:text,html',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'message' => 'Validation failed',
                'errors' => $validator->errors(),
            ], 422);
        }

        $normalized = MessageFormatting::normalize((string) $request->input('content'), (string) $request->input('format', 'text'));
        if ($error = $this->messageContentError($normalized)) {
            return $error;
        }

        $message = Message::create([
            'conversation_id' => $conversationId,
            'sender_id' => $user->id,
            'content' => $normalized['content'],
            'format' => $normalized['format'],
            'read' => false,
        ]);

        // Update conversation's last_message_at
        $conversation->update([
            'last_message_at' => now(),
        ]);
        // cine a șters conversația o vede din nou, doar cu mesajele noi
        DB::table('conversation_clears')->where('conversation_id', $conversation->id)->update(['hidden' => false, 'updated_at' => now()]);

        $message->setRelation('sender', $user);
        $receipt = [
            'recipients_count' => $conversation->is_group
                ? $conversation->participants->where('id', '!=', $user->id)->count()
                : 1,
            'seen_count' => 0,
            'seen_at' => null,
        ];
        ChatRealtime::notify(ChatRealtime::participantIds($conversation), (int) $conversation->id, 'message', (int) $message->id);

        return response()->json([
            'data' => $this->mapMessageForApi($message, $user, $receipt),
        ], 201);
    }

    /**
     * Edit a message the current user sent
     */
    public function updateMessage(Request $request, $conversationId, $messageId)
    {
        $user = Auth::user();

        $conversation = Conversation::with('participants')->findOrFail($conversationId);
        if (!$conversation->hasParticipant((int) $user->id)) {
            abort(403, 'Nu ai acces la această conversație.');
        }

        $message = Message::where('conversation_id', $conversation->id)->findOrFail($messageId);
        if ((int) $message->sender_id !== (int) $user->id) {
            abort(403, 'Poți modifica doar mesajele tale.');
        }

        $validator = Validator::make($request->all(), [
            'content' => 'required|string|max:20000',
            'format' => 'nullable|in:text,html',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'message' => 'Validation failed',
                'errors' => $validator->errors(),
            ], 422);
        }

        $normalized = MessageFormatting::normalize((string) $request->input('content'), (string) $request->input('format', 'text'));
        if ($error = $this->messageContentError($normalized)) {
            return $error;
        }

        if ($normalized['content'] !== $message->content || $normalized['format'] !== ($message->format ?? 'text')) {
            $message->update([
                'content' => $normalized['content'],
                'format' => $normalized['format'],
                'edited_at' => now(),
            ]);
            ChatRealtime::notify(ChatRealtime::participantIds($conversation), (int) $conversation->id, 'edit', (int) $message->id);
        }

        $message->setRelation('sender', $user);

        return response()->json([
            'data' => $this->mapMessageForApi($message, $user),
        ]);
    }

    /**
     * @param  array{content: string, format: string, text: string}  $normalized
     */
    private function messageContentError(array $normalized): ?\Illuminate\Http\JsonResponse
    {
        if ($normalized['text'] === '') {
            return response()->json([
                'message' => 'Mesajul nu poate fi gol.',
                'errors' => ['content' => ['Mesajul nu poate fi gol.']],
            ], 422);
        }
        if (mb_strlen($normalized['text']) > 5000) {
            return response()->json([
                'message' => 'Mesajul poate avea cel mult 5000 de caractere.',
                'errors' => ['content' => ['Mesajul poate avea cel mult 5000 de caractere.']],
            ], 422);
        }

        return null;
    }

    /**
     * Cine a văzut un mesaj trimis de mine și când (ca „Info” din Viber).
     */
    public function messageReads(Request $request, $conversationId, $messageId)
    {
        $user = Auth::user();

        $conversation = Conversation::with('participants')->findOrFail($conversationId);
        if (!$conversation->hasParticipant((int) $user->id)) {
            abort(403, 'Nu ai acces la această conversație.');
        }

        $message = Message::where('conversation_id', $conversation->id)->findOrFail($messageId);
        if ((int) $message->sender_id !== (int) $user->id) {
            abort(403, 'Poți vedea cine a citit doar mesajele tale.');
        }

        $person = fn (User $u) => ['id' => $u->id, 'name' => $u->name, 'avatar' => $u->avatar];

        if (!$conversation->is_group) {
            $other = $conversation->getOtherParticipant($user->id);
            $seen = $other && $message->read
                ? [$person($other) + ['seen_at' => $message->read_at?->toISOString()]]
                : [];
            $notSeen = $other && !$message->read ? [$person($other)] : [];

            return response()->json(['data' => ['is_group' => false, 'seen' => $seen, 'not_seen' => $notSeen]]);
        }

        $recipients = $conversation->participants->where('id', '!=', $user->id);
        $reads = DB::table('message_reads')
            ->where('message_id', $message->id)
            ->whereIn('user_id', $recipients->pluck('id'))
            ->pluck('read_at', 'user_id');

        $seen = $recipients
            ->filter(fn (User $u) => $reads->has($u->id))
            ->map(fn (User $u) => $person($u) + ['seen_at' => \Illuminate\Support\Carbon::parse($reads[$u->id])->toISOString()])
            ->sortBy('seen_at')
            ->values();
        $notSeen = $recipients
            ->reject(fn (User $u) => $reads->has($u->id))
            ->sortBy(fn (User $u) => mb_strtolower((string) $u->name))
            ->map($person)
            ->values();

        return response()->json(['data' => ['is_group' => true, 'seen' => $seen, 'not_seen' => $notSeen]]);
    }

    /**
     * Ștergerile „doar pentru mine” ale utilizatorului, pe conversații.
     *
     * @param  array<int|string>  $conversationIds
     * @return array<int, object{cleared_message_id: int, hidden: bool}>
     */
    private function clearsFor(int $userId, array $conversationIds): array
    {
        if (!$conversationIds) {
            return [];
        }

        return DB::table('conversation_clears')
            ->where('user_id', $userId)
            ->whereIn('conversation_id', $conversationIds)
            ->get(['conversation_id', 'cleared_message_id', 'hidden'])
            ->keyBy('conversation_id')
            ->all();
    }

    /** Ultimul mesaj pe care utilizatorul încă îl vede (după ce a șters conversația). */
    private function lastVisibleMessage(Conversation $conversation, ?object $clear): ?Message
    {
        $clearedUpTo = (int) ($clear->cleared_message_id ?? 0);
        if ($clearedUpTo <= 0) {
            return $conversation->getLastMessage();
        }

        return Message::query()
            ->where('conversation_id', $conversation->id)
            ->where('id', '>', $clearedUpTo)
            ->latest('created_at')
            ->latest('id')
            ->first();
    }

    /**
     * @return array<int, int> conversation_id => mesaje necitite
     */
    private function unreadCountsForConversations(int $userId, Collection $conversations): array
    {
        $direct = $conversations->filter(fn ($c) => !$c->is_group)->pluck('id')->map(fn ($id) => (int) $id)->all();
        $groups = $conversations->filter(fn ($c) => (bool) $c->is_group)->pluck('id')->map(fn ($id) => (int) $id)->all();

        return $this->unreadCountsFor($userId, $direct, $groups);
    }

    /**
     * Mesaje necitite de un utilizator, pe conversații.
     * Directe: messages.read (un singur destinatar). Grupuri: fără rând în message_reads pentru el
     * (messages.read nu se schimbă în grupuri, fiecare membru citește separat).
     *
     * @param  list<int>  $directIds
     * @param  list<int>  $groupIds
     * @return array<int, int>
     */
    private function unreadCountsFor(int $userId, array $directIds, array $groupIds): array
    {
        $counts = [];
        if ($directIds) {
            $counts = Message::query()
                ->whereIn('conversation_id', $directIds)
                ->where('sender_id', '!=', $userId)
                ->where('read', false)
                ->whereNotExists(function ($q) use ($userId) {
                    $q->selectRaw('1')
                        ->from('conversation_clears')
                        ->whereColumn('conversation_clears.conversation_id', 'messages.conversation_id')
                        ->where('conversation_clears.user_id', $userId)
                        ->whereColumn('conversation_clears.cleared_message_id', '>=', 'messages.id');
                })
                ->groupBy('conversation_id')
                ->selectRaw('conversation_id, COUNT(*) as unread_count')
                ->pluck('unread_count', 'conversation_id')
                ->all();
        }
        if ($groupIds) {
            $groupCounts = Message::query()
                ->whereIn('conversation_id', $groupIds)
                ->where('sender_id', '!=', $userId)
                ->whereNotExists(function ($q) use ($userId) {
                    $q->selectRaw('1')
                        ->from('message_reads')
                        ->whereColumn('message_reads.message_id', 'messages.id')
                        ->where('message_reads.user_id', $userId);
                })
                ->groupBy('conversation_id')
                ->selectRaw('conversation_id, COUNT(*) as unread_count')
                ->pluck('unread_count', 'conversation_id')
                ->all();
            $counts = $counts + $groupCounts;
        }

        return array_map('intval', $counts);
    }

    /**
     * Pentru mesajele mele: câți le-au văzut din câți destinatari.
     *
     * @return array<int, array{recipients_count: int, seen_count: int, seen_at: ?string}>
     */
    private function readReceiptsFor(Conversation $conversation, Collection $messages, User $viewer): array
    {
        $own = $messages->filter(fn (Message $m) => (int) $m->sender_id === (int) $viewer->id);
        if ($own->isEmpty()) {
            return [];
        }

        $receipts = [];
        if (!$conversation->is_group) {
            foreach ($own as $message) {
                $receipts[$message->id] = [
                    'recipients_count' => 1,
                    'seen_count' => $message->read ? 1 : 0,
                    'seen_at' => $message->read ? $message->read_at?->toISOString() : null,
                ];
            }

            return $receipts;
        }

        $recipientIds = $conversation->participants->where('id', '!=', $viewer->id)->pluck('id')->all();
        $stats = collect();
        if ($recipientIds) {
            foreach ($own->pluck('id')->chunk(1000) as $chunk) {
                $stats = $stats->replace(DB::table('message_reads')
                    ->whereIn('message_id', $chunk->all())
                    ->whereIn('user_id', $recipientIds)
                    ->groupBy('message_id')
                    ->selectRaw('message_id, COUNT(*) as seen_count, MAX(read_at) as last_read_at')
                    ->get()
                    ->keyBy('message_id'));
            }
        }

        foreach ($own as $message) {
            $row = $stats->get($message->id);
            $receipts[$message->id] = [
                'recipients_count' => count($recipientIds),
                'seen_count' => (int) ($row->seen_count ?? 0),
                'seen_at' => $row?->last_read_at ? \Illuminate\Support\Carbon::parse($row->last_read_at)->toISOString() : null,
            ];
        }

        return $receipts;
    }

    private function mapMessageForApi(Message $message, User $viewer, ?array $receipt = null): array
    {
        $sender = $message->sender;

        return [
            'id' => $message->id,
            'content' => $message->content,
            'format' => $message->format ?? 'text',
            'sender_id' => $message->sender_id,
            'sender_name' => $sender?->name,
            'sender' => $sender ? [
                'id' => $sender->id,
                'name' => $sender->name,
            ] : null,
            'mine' => (int) $message->sender_id === (int) $viewer->id,
            'created_at' => $message->created_at->toISOString(),
            'edited_at' => $message->edited_at?->toISOString(),
            'read' => $message->read,
            'receipt' => $receipt,
        ];
    }

    /**
     * Create a new conversation
     */
    public function createConversation(Request $request)
    {
        $user = Auth::user();

        $validator = Validator::make($request->all(), [
            'type' => 'nullable|in:direct,group',
            'participant_id' => 'nullable|exists:users,id',
            'participant_ids' => 'nullable|array',
            'participant_ids.*' => 'integer|exists:users,id',
            'team_ids' => 'nullable|array',
            'team_ids.*' => 'integer|exists:teams,id',
            'include_everyone' => 'nullable|boolean',
            'name' => 'nullable|string|max:120',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'message' => 'Validation failed',
                'errors' => $validator->errors(),
            ], 422);
        }

        $type = (string) ($request->input('type') ?: 'direct');

        if ($type === 'group') {
            $participantIds = $this->resolveInviteeIds($request, $user);

            if ($participantIds->count() < 2) {
                return response()->json([
                    'message' => 'Un grup necesită cel puțin 2 participanți.',
                ], 422);
            }

            $conversation = DB::transaction(function () use ($user, $participantIds, $request) {
                $anchorUser2 = (int) $participantIds->first();
                $conv = Conversation::create([
                    'user1_id' => $user->id,
                    'user2_id' => $anchorUser2,
                    'is_group' => true,
                    'name' => trim((string) ($request->input('name') ?: 'Grup nou')),
                    'created_by' => $user->id,
                    'last_message_at' => now(),
                ]);

                $allParticipantIds = $participantIds->push((int) $user->id)->unique()->values()->all();
                $now = now();
                $attachPayload = [];
                foreach ($allParticipantIds as $pid) {
                    $attachPayload[$pid] = [
                        'group_role' => (int) $pid === (int) $user->id ? 'owner' : 'member',
                        'created_at' => $now,
                        'updated_at' => $now,
                    ];
                }
                $conv->participants()->attach($attachPayload);

                return $conv->fresh(['participants']);
            });

            $groupParticipants = $conversation->participants
                ->where('id', '!=', $user->id)
                ->values()
                ->map(fn ($p) => $this->mapGroupParticipantForApi($conversation, $p))->all();
            ChatRealtime::notify(ChatRealtime::participantIds($conversation), (int) $conversation->id, 'conversation');

            return response()->json([
                'data' => [
                    'id' => $conversation->id,
                    'is_group' => true,
                    'name' => $conversation->name,
                    'participant' => null,
                    'participants' => $groupParticipants,
                    'lastMessage' => null,
                    'unreadCount' => 0,
                    'updated_at' => $conversation->updated_at->toISOString(),
                ],
            ], 201);
        }

        $participantId = (int) $request->participant_id;
        if (!$participantId) {
            return response()->json(['message' => 'participant_id este obligatoriu.'], 422);
        }
        if ($participantId === (int) $user->id) {
            return response()->json(['message' => 'Cannot create conversation with yourself'], 422);
        }

        $conversation = Conversation::findOrCreateBetween($user->id, $participantId);
        if ($conversation->wasRecentlyCreated) {
            $conversation->update(['created_by' => $user->id]);
        } elseif ($conversation->created_by && (int) $conversation->created_by !== (int) $user->id
            && ! $conversation->messages()->exists()) {
            // au deschis-o amândoi, încă fără mesaje: rămâne în lista amândurora
            $conversation->update(['created_by' => null]);
        }
        DB::table('conversation_clears')
            ->where('conversation_id', $conversation->id)
            ->where('user_id', $user->id)
            ->update(['hidden' => false, 'updated_at' => now()]);
        $participant = $conversation->getOtherParticipant($user->id);

        return response()->json([
            'data' => [
                'id' => $conversation->id,
                'is_group' => false,
                'name' => null,
                'participant' => [
                    'id' => $participant->id,
                    'name' => $participant->name,
                    'email' => $participant->email,
                    'avatar' => $participant->avatar,
                    'role' => $participant->role,
                ],
                'participants' => [],
                'lastMessage' => null,
                'unreadCount' => 0,
                'updated_at' => $conversation->updated_at->toISOString(),
            ],
        ], 201);
    }

    /**
     * Search conversations
     */
    public function searchConversations(Request $request)
    {
        $user = Auth::user();
        $query = $request->input('q', '');

        if (empty($query)) {
            return response()->json([
                'data' => [],
            ]);
        }

        // Get conversations and filter by participant name or message content
        $conversations = Conversation::where(function ($q) use ($user) {
                $q->where(function ($sub) use ($user) {
                    $sub->where('is_group', false)
                        ->where(function ($pair) use ($user) {
                            $pair->where('user1_id', $user->id)
                                ->orWhere('user2_id', $user->id);
                        });
                });
                if ($this->hasConversationParticipantsTable()) {
                    $q->orWhereHas('participants', function ($p) use ($user) {
                        $p->where('users.id', $user->id);
                    });
                }
            })
            ->with(['user1', 'user2', 'participants'])
            ->get();
        $clears = $this->clearsFor((int) $user->id, $conversations->pluck('id')->all());
        $conversations = $conversations
            ->reject(fn ($c) => (bool) ($clears[$c->id]->hidden ?? false))
            ->filter(function ($conversation) use ($user, $query, $clears) {
                $lastMessage = $this->lastVisibleMessage($conversation, $clears[$conversation->id] ?? null);
                $isGroup = (bool) $conversation->is_group;

                $matchesName = false;
                $matchesEmail = false;
                if ($isGroup) {
                    $matchesName = stripos((string) $conversation->name, $query) !== false
                        || $conversation->participants->contains(function ($p) use ($query, $user) {
                            return (int) $p->id !== (int) $user->id
                                && stripos((string) $p->name, $query) !== false;
                        });
                } else {
                    $participant = $conversation->getOtherParticipant($user->id);
                    $matchesName = $participant && stripos($participant->name, $query) !== false;
                    $matchesEmail = $participant && stripos($participant->email, $query) !== false;
                }
                $matchesMessage = $lastMessage && stripos(MessageFormatting::toPlainText($lastMessage->content, $lastMessage->format), $query) !== false;
                
                return $matchesName || $matchesEmail || $matchesMessage;
            })
            ->values();
        $unreadByConversation = $this->unreadCountsForConversations((int) $user->id, $conversations);
        $conversations = $conversations
            ->map(function ($conversation) use ($user, $clears, $unreadByConversation) {
                $lastMessage = $this->lastVisibleMessage($conversation, $clears[$conversation->id] ?? null);
                $isGroup = (bool) $conversation->is_group;
                $participant = !$isGroup ? $conversation->getOtherParticipant($user->id) : null;
                $groupParticipants = $isGroup
                    ? $conversation->participants
                        ->where('id', '!=', $user->id)
                        ->values()
                        ->map(fn ($p) => $this->mapGroupParticipantForApi($conversation, $p))->all()
                    : [];

                return [
                    'id' => $conversation->id,
                    'is_group' => $isGroup,
                    'name' => $isGroup ? ($conversation->name ?: 'Grup fără nume') : null,
                    'participant' => $participant ? [
                        'id' => $participant->id,
                        'name' => $participant->name,
                        'email' => $participant->email,
                        'avatar' => $participant->avatar,
                        'role' => $participant->role,
                    ] : null,
                    'participants' => $groupParticipants,
                    'lastMessage' => $lastMessage ? [
                        'content' => MessageFormatting::toPlainText($lastMessage->content, $lastMessage->format),
                        'created_at' => $lastMessage->created_at->toISOString(),
                        'sender_id' => $lastMessage->sender_id,
                    ] : null,
                    'unreadCount' => (int) ($unreadByConversation[$conversation->id] ?? 0),
                    'updated_at' => $conversation->last_message_at 
                        ? $conversation->last_message_at->toISOString() 
                        : $conversation->updated_at->toISOString(),
                ];
            })
            ->values();

        return response()->json([
            'data' => $conversations,
        ]);
    }

    /**
     * Mark conversation as read
     */
    public function markAsRead(Request $request, $conversationId)
    {
        $user = Auth::user();

        $conversation = Conversation::with('participants')->findOrFail($conversationId);
        if (!$conversation->hasParticipant((int) $user->id)) {
            abort(403, 'Nu ai acces la această conversație.');
        }

        if ($conversation->is_group) {
            $now = now();
            $previous = $conversation->participants->firstWhere('id', $user->id)?->pivot?->last_read_at;

            // Confirmări de citire: ora la care a văzut fiecare mesaj nou (prima dată)
            $unseenIds = Message::where('conversation_id', $conversation->id)
                ->where('sender_id', '!=', $user->id)
                ->when($previous, fn ($q) => $q->where('created_at', '>=', $previous))
                ->where('created_at', '<=', $now)
                ->pluck('id');
            if ($unseenIds->isNotEmpty()) {
                // expeditorii văd imediat „Văzut”
                ChatRealtime::notify(ChatRealtime::participantIds($conversation), (int) $conversation->id, 'read');
            }
            foreach ($unseenIds->chunk(500) as $chunk) {
                DB::table('message_reads')->insertOrIgnore($chunk->map(fn ($id) => [
                    'message_id' => $id,
                    'user_id' => $user->id,
                    'read_at' => $now,
                    'created_at' => $now,
                    'updated_at' => $now,
                ])->values()->all());
            }

            $conversation->participants()->updateExistingPivot($user->id, [
                'last_read_at' => $now,
            ]);
        } else {
            $clearedUpTo = (int) ($this->clearsFor((int) $user->id, [$conversation->id])[$conversation->id]->cleared_message_id ?? 0);
            $marked = Message::where('conversation_id', $conversationId)
                ->where('sender_id', '!=', $user->id)
                ->where('read', false)
                // mesajele șterse de mine nu le-am văzut: nu apar „Văzut” la celălalt
                ->where('id', '>', $clearedUpTo)
                ->update([
                    'read' => true,
                    'read_at' => now(),
                ]);
            if ($marked > 0) {
                ChatRealtime::notify(ChatRealtime::participantIds($conversation), (int) $conversation->id, 'read');
            }
        }

        return response()->json([
            'message' => 'Conversation marked as read',
        ]);
    }

    /**
     * Echipe și numărul de utilizatori activi, pentru adăugare rapidă în grup.
     * Doar administratorii văd lista: un student nu poate trage toată organizația într-un chat.
     */
    public function audience()
    {
        $user = Auth::user();
        $this->assertCanUseAudience($user);

        $teams = Team::query()
            ->with(['users' => function ($query) {
                $query->where(function ($status) {
                    $status->whereNull('users.status')->orWhere('users.status', 'active');
                })->select('users.id', 'users.name', 'users.email', 'users.avatar', 'users.role');
            }])
            ->orderBy('sort_order')
            ->orderBy('name')
            ->get(['id', 'name', 'sort_order']);

        $selfId = (int) $user->id;

        return response()->json([
            'data' => [
                'everyone_count' => $this->activeMessagingUsersQuery()->where('id', '!=', $selfId)->count(),
                'teams' => $teams->map(function (Team $team) use ($selfId) {
                    $members = $team->users
                        ->filter(fn (User $member) => (int) $member->id !== $selfId)
                        ->values();

                    return [
                        'id' => (int) $team->id,
                        'name' => $team->name,
                        'members_count' => $members->count(),
                        'members' => $members->map(fn (User $member) => [
                            'id' => (int) $member->id,
                            'name' => $member->name,
                            'email' => $member->email,
                            'avatar' => $member->avatar,
                            'role' => $member->role,
                        ])->values(),
                    ];
                })->values(),
            ],
        ]);
    }

    /**
     * Get available users for new conversation (users you can message)
     */
    public function getAvailableUsers(Request $request)
    {
        $user = Auth::user();
        $query = $request->input('q', '');

        $users = User::where('id', '!=', $user->id)
            ->when($query, function ($q) use ($query) {
                $q->where(function ($queryBuilder) use ($query) {
                    $queryBuilder->whereContainsText('name', $query)
                                 ->orWhereContainsText('email', $query);
                });
            })
            ->select('id', 'name', 'email', 'avatar', 'role')
            ->limit(20)
            ->get();

        return response()->json([
            'data' => $users,
        ]);
    }

    /** Setările de conectare pentru chatul instant (WebSocket); enabled=false → clientul rămâne pe polling. */
    public function realtimeConfig()
    {
        return response()->json(['data' => ChatRealtime::clientConfig()]);
    }

    public function getParticipants(Request $request, $conversationId)
    {
        $user = Auth::user();
        $conversation = Conversation::with('participants')->findOrFail($conversationId);

        if (!$conversation->hasParticipant((int) $user->id)) {
            abort(403, 'Nu ai acces la această conversație.');
        }
        if (!$conversation->is_group) {
            return response()->json(['message' => 'Conversația nu este de tip grup.'], 422);
        }

        return response()->json([
            'data' => $conversation->participants
                ->values()
                ->map(function ($participant) use ($conversation) {
                    $row = $this->mapGroupParticipantForApi($conversation, $participant);
                    $row['is_creator'] = (int) $participant->id === (int) $conversation->created_by;

                    return $row;
                }),
            'meta' => [
                'conversation_id' => $conversation->id,
                'is_group' => true,
                'name' => $conversation->name ?: 'Grup fără nume',
            ],
        ]);
    }

    public function addParticipants(Request $request, $conversationId)
    {
        $user = Auth::user();
        $conversation = Conversation::with('participants')->findOrFail($conversationId);

        if (!$conversation->hasParticipant((int) $user->id)) {
            abort(403, 'Nu ai acces la această conversație.');
        }
        if (!$this->canManageGroup($conversation, $user)) {
            abort(403, 'Nu ai permisiunea să modifici participanții acestui grup.');
        }

        $validator = Validator::make($request->all(), [
            'user_ids' => 'nullable|array',
            'user_ids.*' => 'integer|exists:users,id',
            'team_ids' => 'nullable|array',
            'team_ids.*' => 'integer|exists:teams,id',
            'include_everyone' => 'nullable|boolean',
        ]);
        if ($validator->fails()) {
            return response()->json([
                'message' => 'Validation failed',
                'errors' => $validator->errors(),
            ], 422);
        }

        $userIds = $this->resolveInviteeIds($request, $user);
        if ($userIds->isEmpty()) {
            return response()->json([
                'message' => 'Alege cel puțin o persoană, o echipă sau pe toți.',
            ], 422);
        }

        $existing = $conversation->participants->pluck('id')->map(fn ($id) => (int) $id)->all();
        $toAttach = $userIds->filter(fn ($id) => !in_array($id, $existing, true))->values();
        if ($toAttach->isNotEmpty()) {
            $now = now();
            $payload = [];
            foreach ($toAttach as $uid) {
                $payload[$uid] = [
                    'group_role' => 'member',
                    'created_at' => $now,
                    'updated_at' => $now,
                ];
            }
            $conversation->participants()->attach($payload);
        }

        $conversation->touch();
        ChatRealtime::notify(array_merge($existing, $toAttach->all()), (int) $conversation->id, 'conversation');

        return $this->getParticipants($request, $conversation->id);
    }

    public function removeParticipant(Request $request, $conversationId, $userId)
    {
        $user = Auth::user();
        $conversation = Conversation::with('participants')->findOrFail($conversationId);

        if (!$conversation->hasParticipant((int) $user->id)) {
            abort(403, 'Nu ai acces la această conversație.');
        }
        if (!$this->canManageGroup($conversation, $user)) {
            abort(403, 'Nu ai permisiunea să modifici participanții acestui grup.');
        }
        if (!$conversation->is_group) {
            return response()->json(['message' => 'Conversația nu este de tip grup.'], 422);
        }

        $targetUserId = (int) $userId;
        $targetParticipant = $conversation->participants->firstWhere('id', $targetUserId);
        $targetGroupRole = $targetParticipant
            ? $this->participantGroupRole($conversation, $targetParticipant)
            : null;
        if ($targetGroupRole === 'owner') {
            return response()->json([
                'message' => 'Proprietarul grupului nu poate fi eliminat.',
            ], 422);
        }

        $currentIds = $conversation->participants->pluck('id')->map(fn ($id) => (int) $id)->all();
        if (!in_array($targetUserId, $currentIds, true)) {
            return response()->json(['message' => 'Participantul nu există în grup.'], 404);
        }
        if (count($currentIds) <= 3) {
            return response()->json([
                'message' => 'Grupul trebuie să rămână cu cel puțin 3 membri (inclusiv creator).',
            ], 422);
        }

        $conversation->participants()->detach($targetUserId);
        $conversation->touch();
        // și cel eliminat: conversația îi dispare din listă
        ChatRealtime::notify($currentIds, (int) $conversation->id, 'conversation');

        return $this->getParticipants($request, $conversation->id);
    }

    /**
     * Rename a group conversation (owner, group admin, or site admin).
     */
    public function updateConversation(Request $request, $conversationId)
    {
        $user = Auth::user();
        $conversation = Conversation::with('participants')->findOrFail($conversationId);

        if (!$conversation->hasParticipant((int) $user->id)) {
            abort(403, 'Nu ai acces la această conversație.');
        }
        if (!$conversation->is_group) {
            return response()->json(['message' => 'Conversația nu este de tip grup.'], 422);
        }
        if (!$this->canManageGroup($conversation, $user)) {
            abort(403, 'Nu ai permisiunea să modifici acest grup.');
        }

        $validator = Validator::make($request->all(), [
            'name' => 'required|string|max:120',
        ]);
        if ($validator->fails()) {
            return response()->json([
                'message' => 'Validation failed',
                'errors' => $validator->errors(),
            ], 422);
        }

        $conversation->update([
            'name' => trim((string) $request->input('name')),
        ]);
        ChatRealtime::notify(ChatRealtime::participantIds($conversation), (int) $conversation->id, 'conversation');

        return response()->json([
            'data' => [
                'id' => $conversation->id,
                'name' => $conversation->name,
            ],
        ]);
    }

    /**
     * Current user leaves a group (not allowed for owner or when group would drop below 3 members).
     */
    public function leaveGroup(Request $request, $conversationId)
    {
        $user = Auth::user();
        $conversation = Conversation::with('participants')->findOrFail($conversationId);

        if (!$conversation->hasParticipant((int) $user->id)) {
            abort(403, 'Nu ai acces la această conversație.');
        }
        if (!$conversation->is_group) {
            return response()->json(['message' => 'Conversația nu este de tip grup.'], 422);
        }

        $self = $conversation->participants->firstWhere('id', $user->id);
        $gr = $self ? $this->participantGroupRole($conversation, $self) : null;
        if ($gr === 'owner') {
            return response()->json([
                'message' => 'Proprietarul nu poate părăsi grupul. Transmite proprietatea sau șterge grupul.',
            ], 422);
        }

        $currentIds = $conversation->participants->pluck('id')->map(fn ($id) => (int) $id)->all();
        if (count($currentIds) <= 3) {
            return response()->json([
                'message' => 'Grupul trebuie să aibă cel puțin 3 membri. Nu poți părăsi acum.',
            ], 422);
        }

        $conversation->participants()->detach((int) $user->id);
        $conversation->touch();
        ChatRealtime::notify($currentIds, (int) $conversation->id, 'conversation');

        return response()->json(['message' => 'Ai părăsit grupul.']);
    }

    /**
     * Delete a conversation.
     * - direct: any participant can delete the full conversation
     * - group: only owner/group admin/site admin can delete the full group chat
     */
    public function destroyConversation(Request $request, $conversationId)
    {
        $user = Auth::user();
        $conversation = Conversation::with('participants')->findOrFail($conversationId);

        if (!$conversation->hasParticipant((int) $user->id)) {
            abort(403, 'Nu ai acces la această conversație.');
        }

        if ($conversation->is_group && !$this->canManageGroup($conversation, $user)) {
            abort(403, 'Nu ai permisiunea să ștergi acest grup. Poți doar să îl părăsești.');
        }

        if (!$conversation->is_group) {
            // Ca pe Viber: conversația directă se șterge doar pentru mine; celălalt o păstrează.
            $lastId = (int) (Message::where('conversation_id', $conversation->id)->max('id') ?? 0);
            DB::table('conversation_clears')->upsert([[
                'conversation_id' => $conversation->id,
                'user_id' => $user->id,
                'cleared_message_id' => $lastId,
                'hidden' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]], ['conversation_id', 'user_id'], ['cleared_message_id', 'hidden', 'updated_at']);

            // Au șters-o amândoi și nu e nimic nou: n-o mai vede nimeni, o ștergem de tot.
            $memberIds = [(int) $conversation->user1_id, (int) $conversation->user2_id];
            $clearedByAll = DB::table('conversation_clears')
                ->where('conversation_id', $conversation->id)
                ->whereIn('user_id', $memberIds)
                ->where('hidden', true)
                ->where('cleared_message_id', '>=', $lastId)
                ->count() === count(array_unique($memberIds));
            if ($clearedByAll) {
                DB::transaction(function () use ($conversation) {
                    Message::where('conversation_id', $conversation->id)->delete();
                    $conversation->delete();
                });
            }

            // doar celelalte tab-uri ale mele; celălalt nu află nimic
            ChatRealtime::notify([(int) $user->id], (int) $conversation->id, 'conversation');

            return response()->json(['message' => 'Conversația a fost ștearsă pentru tine.']);
        }

        ChatRealtime::notify(ChatRealtime::participantIds($conversation), (int) $conversation->id, 'conversation');
        DB::transaction(function () use ($conversation) {
            Message::where('conversation_id', $conversation->id)->delete();
            if ($this->hasConversationParticipantsTable()) {
                $conversation->participants()->detach();
            }
            $conversation->delete();
        });

        return response()->json([
            'message' => $conversation->is_group
                ? 'Conversația de grup a fost ștearsă.'
                : 'Conversația a fost ștearsă.',
        ]);
    }

    /**
     * Set group_role to admin or member (owner or site admin only; never change owner).
     */
    public function updateParticipantGroupRole(Request $request, $conversationId, $userId)
    {
        $user = Auth::user();
        $conversation = Conversation::with('participants')->findOrFail($conversationId);

        if (!$conversation->hasParticipant((int) $user->id)) {
            abort(403, 'Nu ai acces la această conversație.');
        }
        if (!$this->canManageGroupRoles($conversation, $user)) {
            abort(403, 'Doar proprietarul poate modifica rolurile membrilor.');
        }
        if (!$conversation->is_group) {
            return response()->json(['message' => 'Conversația nu este de tip grup.'], 422);
        }

        $validator = Validator::make($request->all(), [
            'group_role' => 'required|in:admin,member',
        ]);
        if ($validator->fails()) {
            return response()->json([
                'message' => 'Validation failed',
                'errors' => $validator->errors(),
            ], 422);
        }

        $targetUserId = (int) $userId;
        $targetParticipant = $conversation->participants->firstWhere('id', $targetUserId);
        if (!$targetParticipant) {
            return response()->json(['message' => 'Participantul nu există în grup.'], 404);
        }

        $currentRole = $this->participantGroupRole($conversation, $targetParticipant);
        if ($currentRole === 'owner') {
            return response()->json(['message' => 'Rolul proprietarului nu poate fi modificat.'], 422);
        }

        $newRole = (string) $request->input('group_role');
        $conversation->participants()->updateExistingPivot($targetUserId, [
            'group_role' => $newRole,
        ]);

        $conversation->touch();
        ChatRealtime::notify(ChatRealtime::participantIds($conversation), (int) $conversation->id, 'conversation');

        return $this->getParticipants($request, $conversation->id);
    }

    private function assertCanUseAudience(User $user): void
    {
        if (! $user->isAdmin()) {
            abort(403, 'Doar administratorii pot adăuga echipe sau pe toți utilizatorii.');
        }
    }

    private function activeMessagingUsersQuery()
    {
        return User::query()->where(function ($query) {
            $query->whereNull('status')->orWhere('status', 'active');
        });
    }

    /**
     * Persoanele din participant_ids / user_ids, plus membrii echipelor și, la cerere, toți utilizatorii activi.
     */
    private function resolveInviteeIds(Request $request, User $user): Collection
    {
        $ids = collect($request->input('participant_ids', $request->input('user_ids', [])))
            ->map(fn ($id) => (int) $id);

        $teamIds = collect($request->input('team_ids', []))
            ->map(fn ($id) => (int) $id)
            ->filter(fn ($id) => $id > 0)
            ->unique()
            ->values();
        $includeEveryone = $request->boolean('include_everyone');

        if ($teamIds->isNotEmpty() || $includeEveryone) {
            $this->assertCanUseAudience($user);
        }

        if ($includeEveryone) {
            $ids = $ids->merge(
                $this->activeMessagingUsersQuery()->where('id', '!=', $user->id)->pluck('id')
            );
        }

        if ($teamIds->isNotEmpty()) {
            $ids = $ids->merge(
                $this->activeMessagingUsersQuery()
                    ->whereHas('teams', fn ($query) => $query->whereIn('teams.id', $teamIds->all()))
                    ->pluck('id')
            );
        }

        return $ids
            ->map(fn ($id) => (int) $id)
            ->filter(fn ($id) => $id > 0 && $id !== (int) $user->id)
            ->unique()
            ->values();
    }
}
