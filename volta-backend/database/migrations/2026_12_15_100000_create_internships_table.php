<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Stagiul unui cursant: cine e stagiar, pe ce post, în ce magazin, cu ce program și până când.
 * Contul rămâne cursant; stagiul se pune peste el și rămâne în istoric după ce se încheie.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('internships', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
            $table->string('phone', 32)->nullable();
            $table->foreignId('team_id')->nullable()->constrained('teams')->nullOnDelete();
            $table->string('position', 32);
            $table->string('sector', 32)->nullable();
            $table->string('status', 32)->default('pending');
            $table->foreignId('course_map_id')->nullable()->constrained('course_maps')->nullOnDelete();
            $table->foreignId('final_test_id')->nullable()->constrained('tests')->nullOnDelete();
            $table->foreignId('mentor_id')->nullable()->constrained('users')->nullOnDelete();
            $table->date('started_at')->nullable();
            $table->date('due_at')->nullable();
            $table->date('ended_at')->nullable();
            $table->text('notes')->nullable();
            $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();

            $table->index(['status', 'team_id']);
        });

        Schema::create('internship_status_changes', function (Blueprint $table) {
            $table->id();
            $table->foreignId('internship_id')->constrained('internships')->cascadeOnDelete();
            $table->string('from_status', 32)->nullable();
            $table->string('to_status', 32);
            $table->string('note', 500)->nullable();
            $table->foreignId('changed_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamp('created_at')->nullable();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('internship_status_changes');
        Schema::dropIfExists('internships');
    }
};
