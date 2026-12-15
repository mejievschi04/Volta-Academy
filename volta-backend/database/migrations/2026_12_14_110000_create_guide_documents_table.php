<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('guide_documents', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->constrained('users')->cascadeOnDelete();
            $table->string('original_name');
            $table->string('storage_path');
            $table->string('mime_type')->nullable();
            $table->string('extension', 8);
            $table->unsignedBigInteger('size_bytes')->default(0);
            $table->longText('extracted_text');
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('guide_documents');
    }
};
