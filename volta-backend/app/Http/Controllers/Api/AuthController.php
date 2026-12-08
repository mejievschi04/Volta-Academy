<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\User;
use App\Support\AuthActivityLogger;
use App\Support\StudentSessionLogger;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Log;
use Illuminate\Validation\ValidationException;
use Laravel\Sanctum\PersonalAccessToken;

class AuthController extends Controller
{
    public function register(Request $request)
    {
        return response()->json([
            'message' => 'Înregistrările sunt închise. Conturile noi se deschid doar pe invitație.',
        ], 403);
    }

    public function login(Request $request)
    {
        $request->validate([
            'email' => 'required|email',
            'password' => 'required',
        ]);

        // Pe telefon tastatura pune majusculă la început („Ion@…”); emailurile se salvează cu litere mici,
        // iar PostgreSQL compară exact, deci autentificarea eșua cu „date greșite”.
        $email = strtolower(trim((string) $request->email));
        $user = User::whereRaw('LOWER(email) = ?', [$email])->first();
        $credentials = [
            'email' => $user?->email ?? $email,
            'password' => $request->password,
        ];

        // Verifică dacă utilizatorul are status pending (așteaptă aprobare)
        if ($user && ($user->status ?? 'active') === 'pending') {
            throw ValidationException::withMessages([
                'email' => ['Contul tău este în așteptarea aprobării. Un administrator va verifica cererea în curând.'],
            ]);
        }

        if ($user && ($user->status ?? 'active') === 'suspended') {
            if ($user->suspended_until && now()->gte($user->suspended_until)) {
                $user->forceFill([
                    'status' => 'active',
                    'suspended_reason' => null,
                    'suspended_until' => null,
                ])->save();
            } else {
                throw ValidationException::withMessages([
                    'email' => ['Contul tău a fost suspendat.'],
                ]);
            }
        }

        // Mereu „ține-mă minte”: cursanții nu trebuie să se logheze la fiecare intrare.
        // Cookie-ul de remember reface sesiunea după expirarea celei de 2 ore; logout îl șterge.
        if (Auth::attempt($credentials, true)) {
            $request->session()->regenerate();
            
            $user = Auth::user();

            $user->forceFill(['last_login_at' => now()])->save();
            AuthActivityLogger::logLoggedIn($user, $request);
            StudentSessionLogger::recordOpened($user, $request);
            
            // Check if user has default password (must change password)
            $mustChangePassword = $user->must_change_password ?? false;
            
            // Fără ID-ul de sesiune: cine citește logul nu trebuie să poată prelua sesiunea
            Log::info('User logged in', [
                'user_id' => $user->id,
                'email' => $user->email,
                'ip' => $request->ip(),
                'user_agent' => $request->userAgent(),
            ]);
            
            $responseData = [
                'message' => 'Autentificare reușită',
                'user' => [
                    'id' => $user->id,
                    'name' => $user->name,
                    'email' => $user->email,
                    'role' => $user->role ?? 'student',
                    'capabilities' => ['volt' => \App\Support\VoltAvailability::isConfigured()],
                    'level' => $user->level ?? 1,
                    'points' => $user->points ?? 0,
                    'must_change_password' => (bool)$mustChangePassword,
                    'feedback_prompt_completed' => $user->feedback_prompt_completed_at !== null,
                ],
            ];

            // React Native: nu persistă cookie-uri de sesiune ca browserul — token Bearer (Sanctum)
            $wantsMobileToken = strtolower((string) $request->header('X-Volta-Client', '')) === 'mobile';
            if ($wantsMobileToken) {
                $responseData['token'] = $user->createToken('volta-student-mobile', ['*'])->plainTextToken;
            }


            return response()->json($responseData);
        }

        // Log failed login attempt
        Log::warning('Failed login attempt', [
            'email' => $request->email,
            'ip' => $request->ip(),
            'user_agent' => $request->userAgent(),
        ]);

        throw ValidationException::withMessages([
            'email' => ['Datele de autentificare nu sunt corecte.'],
        ]);
    }

    public function logout(Request $request)
    {
        $user = $request->user();
        if ($user) {
            AuthActivityLogger::logLoggedOut($user, $request);
        }

        $bearer = $request->bearerToken();
        if ($bearer) {
            $accessToken = PersonalAccessToken::findToken($bearer);
            if ($accessToken) {
                $accessToken->delete();
            }
        }

        Auth::guard('web')->logout();

        if ($request->hasSession()) {
            $request->session()->invalidate();
            $request->session()->regenerateToken();
        }

        return response()->json([
            'message' => 'Deconectare reușită',
        ]);
    }

    public function me(Request $request)
    {
        try {
            $user = Auth::user();
            
            if (!$user) {
                $responseData = [
                    'error' => 'Neautentificat',
                ];

                if (config('app.debug')) {
                    $responseData['debug'] = [
                        'has_session' => $request->hasSession(),
                        'session_id' => $request->hasSession() ? $request->session()->getId() : null,
                        'cookies_received' => array_keys($request->cookies->all()),
                    ];
                }

                return response()->json($responseData, 401);
            }

            $avatarUrl = $user->avatar
                ? ('/storage/' . ltrim($user->avatar, '/'))
                : null;

            StudentSessionLogger::recordOpened($user, $request);

            return response()->json([
                'user' => [
                    'id' => $user->id,
                    'name' => $user->name,
                    'email' => $user->email,
                    'bio' => $user->bio,
                    'avatar' => $avatarUrl,
                    'role' => $user->role ?? 'student',
                    'capabilities' => ['volt' => \App\Support\VoltAvailability::isConfigured()],
                    'level' => $user->level ?? 1,
                    'points' => $user->points ?? 0,
                    'must_change_password' => (bool)($user->must_change_password ?? false),
                    'feedback_prompt_completed' => $user->feedback_prompt_completed_at !== null,
                ],
            ]);
        } catch (\Exception $e) {
            Log::error('Auth me error: ' . $e->getMessage(), [
                'trace' => $e->getTraceAsString(),
            ]);
            return response()->json([
                'error' => 'Eroare la verificarea autentificării.' . (config('app.debug') ? ' ' . $e->getMessage() : '')
            ], 500);
        }
    }

    public function completeFeedbackPrompt(Request $request)
    {
        User::whereKey($request->user()->id)
            ->whereNull('feedback_prompt_completed_at')
            ->update(['feedback_prompt_completed_at' => now()]);

        return response()->noContent();
    }

    public function changePassword(Request $request)
    {
        $request->validate([
            'current_password' => 'required',
            'new_password' => [
                'required',
                'string',
                'min:8', // Increased minimum length
                'confirmed',
                'regex:/[a-z]/', // At least one lowercase letter
                'regex:/[A-Z]/', // At least one uppercase letter
                'regex:/[0-9]/', // At least one number
                'different:current_password', // New password must be different from current
            ],
        ], [
            'new_password.regex' => 'Parola nouă trebuie să conțină cel puțin 8 caractere, incluzând o literă mare, o literă mică și o cifră.',
            'new_password.different' => 'Parola nouă trebuie să fie diferită de parola curentă.',
        ]);

        $user = Auth::user();

        if (!Hash::check($request->current_password, $user->password)) {
            // Log failed password change attempt
            Log::warning('Failed password change attempt', [
                'user_id' => $user->id,
                'email' => $user->email,
                'ip' => $request->ip(),
            ]);
            
            return response()->json([
                'message' => 'Parola curentă este incorectă',
            ], 422);
        }

        $user->password = Hash::make($request->new_password);
        $user->must_change_password = false;
        $user->save();

        // Log successful password change
        Log::info('User changed password', [
            'user_id' => $user->id,
            'email' => $user->email,
            'ip' => $request->ip(),
        ]);

        return response()->json([
            'message' => 'Parola a fost schimbată cu succes',
            'user' => [
                'id' => $user->id,
                'name' => $user->name,
                'email' => $user->email,
                'role' => $user->role,
                'capabilities' => ['volt' => \App\Support\VoltAvailability::isConfigured()],
                'level' => $user->level,
                'points' => $user->points,
                'must_change_password' => false,
                'feedback_prompt_completed' => $user->feedback_prompt_completed_at !== null,
            ],
        ]);
    }
}

