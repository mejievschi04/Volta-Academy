<?php

namespace App\Http\Controllers\Api\Admin;

use App\Http\Controllers\Controller;
use App\Models\Setting;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Illuminate\Support\Facades\Storage;
use App\Jobs\GenerateDataExportJob;
use Illuminate\Support\Facades\Validator;

class SettingsController extends Controller
{
    public function __construct()
    {
        if (auth()->check() && auth()->user()->isInstructor()) {
            abort(403, 'Doar administratorii pot accesa setările.');
        }
    }

    /**
     * Get all settings
     */
    public function index()
    {
        $settings = Setting::all()->mapWithKeys(function ($setting) {
            return [$setting->key => [
                'value' => $this->castValue($setting->value, $setting->type),
                'type' => $setting->type,
                'description' => $setting->description,
            ]];
        });

        return response()->json($settings);
    }

    /**
     * Update settings
     */
    public function update(Request $request)
    {
        $validator = Validator::make($request->all(), [
            'default_currency' => 'nullable|in:MDL,RON,USD,EUR',
            'maintenance_mode' => 'nullable|boolean',
            'registration_enabled' => 'nullable|boolean',
            'email_notifications' => 'nullable|boolean',
            'backup_enabled' => 'nullable|boolean',
            'backup_frequency' => 'nullable|in:daily,weekly,monthly',
        ]);

        if ($validator->fails()) {
            return response()->json([
                'message' => 'Date invalide',
                'errors' => $validator->errors(),
            ], 422);
        }

        $updated = [];

        if ($request->has('default_currency')) {
            Setting::set('default_currency', $request->default_currency, 'string', 'Valuta implicită pentru prețuri');
            $updated['default_currency'] = $request->default_currency;
        }

        if ($request->has('maintenance_mode')) {
            Setting::set('maintenance_mode', $request->maintenance_mode ? '1' : '0', 'boolean', 'Mod mentenanță activat');
            $updated['maintenance_mode'] = $request->maintenance_mode;
        }

        if ($request->has('email_notifications')) {
            Setting::set('email_notifications', $request->email_notifications ? '1' : '0', 'boolean', 'Notificări email active');
            $updated['email_notifications'] = $request->email_notifications;
        }

        if ($request->has('backup_enabled')) {
            Setting::set('backup_enabled', $request->backup_enabled ? '1' : '0', 'boolean', 'Backup automat activat');
            $updated['backup_enabled'] = $request->backup_enabled;
        }

        if ($request->has('backup_frequency')) {
            Setting::set('backup_frequency', $request->backup_frequency, 'string', 'Frecvență backup');
            $updated['backup_frequency'] = $request->backup_frequency;
        }

        return response()->json([
            'message' => 'Setările au fost actualizate',
            'updated' => $updated,
        ]);
    }

    /**
     * Export all data
     */
    /** Pornește exportul JSON în coadă; pagina urmărește statusul și descarcă fișierul când e gata. */
    public function startExport(Request $request)
    {
        $exportId = (string) Str::uuid();
        $userId = (int) $request->user()->id;
        GenerateDataExportJob::writeStatus($exportId, 'pending', $userId);
        GenerateDataExportJob::dispatch($exportId, $userId);

        return response()->json(['id' => $exportId, 'status' => $this->exportStatusFor($exportId, $userId)], 202);
    }

    public function exportStatus(Request $request, string $exportId)
    {
        $status = $this->exportStatusFor($exportId, (int) $request->user()->id);
        abort_if($status === null, 404);

        return response()->json(['id' => $exportId, 'status' => $status]);
    }

    public function downloadExport(Request $request, string $exportId)
    {
        abort_unless($this->exportStatusFor($exportId, (int) $request->user()->id) === 'ready', 404);

        return Storage::disk('local')->download(
            GenerateDataExportJob::path($exportId),
            'volta-backup-' . now()->format('Y-m-d') . '.json',
            ['Content-Type' => 'application/json']
        );
    }

    /** Statusul unui export, doar pentru cel care l-a pornit. */
    private function exportStatusFor(string $exportId, int $userId): ?string
    {
        if (! Str::isUuid($exportId)) {
            return null;
        }
        $entry = GenerateDataExportJob::readStatus($exportId);

        return is_array($entry) && (int) ($entry['user_id'] ?? 0) === $userId ? (string) $entry['status'] : null;
    }

    /**
     * Clear application cache
     */
    public function clearCache()
    {
        try {
            \Illuminate\Support\Facades\Artisan::call('cache:clear');
            \Illuminate\Support\Facades\Artisan::call('config:clear');
            \Illuminate\Support\Facades\Artisan::call('route:clear');
            \Illuminate\Support\Facades\Artisan::call('view:clear');

            return response()->json([
                'message' => 'Cache-ul a fost șters cu succes',
            ]);
        } catch (\Exception $e) {
            return response()->json([
                'message' => 'Eroare la ștergerea cache-ului.' . (config('app.debug') ? ' ' . $e->getMessage() : ''),
            ], 500);
        }
    }

    /**
     * Import/restore backup
     */
    public function importBackup(Request $request)
    {
        $validator = Validator::make($request->all(), [
            'backup_file' => 'required|file|extensions:json|max:65536', // exportul unei platforme reale depășește ușor 10 MB
        ]);

        if ($validator->fails()) {
            return response()->json([
                'message' => 'Fișierul trebuie să fie .json, de cel mult 64 MB.',
                'errors' => $validator->errors(),
            ], 422);
        }

        try {
            $file = $request->file('backup_file');
            $content = file_get_contents($file->getRealPath());
            $data = json_decode($content, true);

            if (json_last_error() !== JSON_ERROR_NONE) {
                return response()->json([
                    'message' => 'Fișierul JSON este invalid: ' . json_last_error_msg(),
                ], 422);
            }

            if (! is_array($data) || ! isset($data['export_date'])) {
                return response()->json([
                    'message' => 'Fișierul nu pare să fie un backup valid',
                ], 422);
            }

            $result = app(\App\Services\SettingsImportService::class)->import($data, $request->user());
            $message = 'Backup-ul a fost importat cu succes.';
            if ($result['created_users'] > 0) {
                $message .= $result['created_users'] === 1
                    ? ' Un cont a fost recreat cu parola implicită volta2026.'
                    : " {$result['created_users']} conturi au fost recreate cu parola implicită volta2026.";
            }

            return response()->json([
                'message' => $message,
                'imported_date' => $data['export_date'],
                'created_users' => $result['created_users'],
            ]);
        } catch (\Throwable $e) {
            \Log::error('Importul backupului a eșuat', ['error' => $e->getMessage()]);

            return response()->json([
                'message' => 'Backup-ul nu a putut fi importat. Datele au rămas neschimbate.' . (config('app.debug') ? ' ' . $e->getMessage() : ''),
            ], 500);
        }
    }

    private function castValue($value, $type)
    {
        switch ($type) {
            case 'integer':
            case 'int':
                return (int) $value;
            case 'boolean':
            case 'bool':
                return filter_var($value, FILTER_VALIDATE_BOOLEAN);
            case 'json':
                return json_decode($value, true);
            default:
                return $value;
        }
    }
}

