<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Cine a văzut fiecare mesaj din grupuri și când (confirmări de citire).
 * La conversațiile directe ora vine din messages.read_at.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('message_reads', function (Blueprint $table) {
            $table->id();
            $table->foreignId('message_id')->constrained('messages')->cascadeOnDelete();
            $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
            $table->timestamp('read_at');
            $table->timestamps();

            $table->unique(['message_id', 'user_id']);
            $table->index('user_id');
        });

        // Citirile de dinainte: ce era deja citit în grupuri (după last_read_at) apare ca văzut atunci.
        if (Schema::hasTable('conversation_participants') && Schema::hasColumn('conversation_participants', 'last_read_at')) {
            $now = now();
            DB::statement(
                'INSERT INTO message_reads (message_id, user_id, read_at, created_at, updated_at)
                 SELECT m.id, cp.user_id, cp.last_read_at, ?, ?
                 FROM messages m
                 JOIN conversations c ON c.id = m.conversation_id AND c.is_group = ?
                 JOIN conversation_participants cp ON cp.conversation_id = m.conversation_id
                 WHERE cp.last_read_at IS NOT NULL
                   AND m.created_at <= cp.last_read_at
                   AND m.sender_id <> cp.user_id',
                [$now, $now, true]
            );
        }
    }

    public function down(): void
    {
        Schema::dropIfExists('message_reads');
    }
};
