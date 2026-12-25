<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class EnsureAccountIsActive
{
    /** Ce rămâne deschis cât timp parola trebuie schimbată. */
    private const ALLOWED_BEFORE_PASSWORD_CHANGE = [
        'api/auth/me',
        'api/auth/logout',
        'api/auth/change-password',
    ];

    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();
        if (! $user) {
            return $next($request);
        }

        $status = (string) ($user->status ?? 'active');

        if ($status === 'suspended' && $user->suspended_until && now()->gte($user->suspended_until)) {
            $user->forceFill([
                'status' => 'active',
                'suspended_reason' => null,
                'suspended_until' => null,
            ])->save();
            $status = 'active';
        }

        if ($status === 'pending') {
            return response()->json([
                'message' => 'Contul tău este în așteptarea aprobării.',
                'account_status' => 'pending',
            ], 403);
        }

        if ($status === 'suspended') {
            return response()->json([
                'message' => 'Contul tău a fost suspendat.',
                'account_status' => 'suspended',
            ], 403);
        }

        if ($user->must_change_password && ! $request->is(self::ALLOWED_BEFORE_PASSWORD_CHANGE)) {
            return response()->json([
                'message' => 'Schimbă parola înainte de a continua.',
                'password_change_required' => true,
            ], 403);
        }

        return $next($request);
    }
}
