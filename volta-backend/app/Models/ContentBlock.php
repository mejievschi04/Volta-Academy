<?php

namespace App\Models;

use App\Models\Concerns\ExtractsInlineImages;
use App\Support\HtmlSanitizer;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use App\Models\Concerns\InvalidatesTutorKnowledgeCache;

/**
 * ContentBlock Model
 * 
 * Conținut reutilizabil decuplat de lecție
 * Conform TODO.md - PAS 3: Adăugare conținut
 */
class ContentBlock extends Model
{
    use ExtractsInlineImages;

    /** Coloane în care imaginile base64 devin fișiere la salvare (ExtractsInlineImages). */
    public const INLINE_IMAGE_COLUMNS = ['payload'];

    use HasFactory;
    use InvalidatesTutorKnowledgeCache;

    protected $fillable = [
        'lesson_id',
        'type', // text, video, file, image, gallery, interactive, assignment, etc.
        'source', // URL, file path, or legacy text content
        'metadata', // Additional metadata (duration, size, etc.)
        'payload', // Structured JSON payload for block content (instructiuni.md)
        'language',
        'version',
        'order',
        'visible',
    ];

    protected $casts = [
        'metadata' => 'array',
        'payload' => 'array',
        'visible' => 'boolean',
        'order' => 'integer',
    ];

    /**
     * Get the lesson that owns this content block
     */
    public function lesson()
    {
        return $this->belongsTo(Lesson::class);
    }

    /**
     * Boot method to invalidate tutor cache when content blocks change.
     */
    protected static function boot()
    {
        parent::boot();

        // după ExtractsInlineImages: imaginile base64 sunt deja fișiere
        static::saving(function (self $block) {
            if ($block->type !== 'text') {
                return;
            }
            if (is_string($block->source)) {
                $block->source = HtmlSanitizer::cleanLesson($block->source);
            }
            if (is_array($block->payload)) {
                $payload = $block->payload;
                foreach (['html', 'text', 'content', 'body'] as $key) {
                    if (is_string($payload[$key] ?? null)) {
                        $payload[$key] = HtmlSanitizer::cleanLesson($payload[$key]);
                    }
                }
                if ($payload !== $block->payload) {
                    $block->payload = $payload;
                }
            }
        });

        static::saved(function (self $block) {
            $courseId = (int) ($block->lesson?->course_id ?? 0);
            if ($courseId === 0 && $block->lesson_id) {
                $courseId = (int) (Lesson::whereKey($block->lesson_id)->value('course_id') ?? 0);
            }

            self::clearTutorKnowledgeCache($courseId);
            if ($block->lesson_id) {
                self::queueKnowledgeSync((int) $block->lesson_id, null, 'sync');
            }
        });

        static::deleted(function (self $block) {
            $courseId = (int) ($block->lesson?->course_id ?? 0);
            if ($courseId === 0 && $block->lesson_id) {
                $courseId = (int) (Lesson::whereKey($block->lesson_id)->value('course_id') ?? 0);
            }

            self::clearTutorKnowledgeCache($courseId);
            if ($block->lesson_id) {
                self::queueKnowledgeSync((int) $block->lesson_id, null, 'sync');
            }
        });
    }
}
