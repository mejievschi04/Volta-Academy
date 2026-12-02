<?php

/**
 * Rate limits for /api/messages/* (citiri vs scrieri separate).
 * Folosește config() ca să funcționeze corect cu `php artisan config:cache`.
 */
return [
    'read_per_minute' => max(120, (int) env('VOLTA_MESSAGES_READ_PER_MINUTE', 2000)),
    'write_per_minute' => max(30, (int) env('VOLTA_MESSAGES_WRITE_PER_MINUTE', 180)),

    // Chat instant (Laravel Reverb). Unde se conectează browserul; gol = același domeniu ca aplicația.
    'realtime' => [
        'public_host' => env('REVERB_PUBLIC_HOST', ''),
        'public_port' => env('REVERB_PUBLIC_PORT'),
        'public_scheme' => env('REVERB_PUBLIC_SCHEME', ''),
    ],
];
