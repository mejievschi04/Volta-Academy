<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('student_feedback', function (Blueprint $table) {
            $table->foreignId('user_id')->primary()->constrained()->cascadeOnDelete();
            $table->unsignedTinyInteger('rating');
            $table->text('message')->nullable();
            $table->timestamp('submitted_at')->index();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('student_feedback');
    }
};
