<?php

namespace Tests\Feature;

use App\Models\Setting;
use App\Models\User;
use App\Services\LmsBackupService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Tests\TestCase;

class LmsBackupTest extends TestCase
{
    use RefreshDatabase;

    public function test_backup_and_restore_recover_user_and_public_file(): void
    {
        $user = User::factory()->create(['name' => 'Nume original']);
        Storage::disk('public')->put('lms-backup-probe.txt', 'continut-original');

        $path = app(LmsBackupService::class)->createBackup()['path'];
        $this->assertFileExists($path . '/manifest.json');
        $this->assertFileExists($path . '/database.json');

        $user->update(['name' => 'Nume schimbat']);
        Storage::disk('public')->put('lms-backup-probe.txt', 'continut-schimbat');

        $this->artisan('volta:backup-restore', ['path' => $path, '--force' => true])->assertSuccessful();

        $this->assertSame('Nume original', $user->fresh()->name);
        $this->assertSame('continut-original', Storage::disk('public')->get('lms-backup-probe.txt'));
    }

    public function test_scheduled_backup_is_skipped_when_disabled(): void
    {
        Setting::set('backup_enabled', '0', 'boolean', 'Backup automat activat');
        $before = glob(storage_path('app/lms-backups/*/manifest.json')) ?: [];
        $this->artisan('volta:backup')->assertSuccessful();
        $after = glob(storage_path('app/lms-backups/*/manifest.json')) ?: [];
        $this->assertCount(count($before), $after);
    }

    public function test_forced_backup_runs_when_disabled(): void
    {
        Setting::set('backup_enabled', '0', 'boolean', 'Backup automat activat');
        $this->artisan('volta:backup', ['--force' => true])->assertSuccessful();
        $this->assertNotFalse(glob(storage_path('app/lms-backups/*/manifest.json')));
    }

    public function test_dump_keeps_all_rows_and_leaves_out_technical_tables(): void
    {
        config(['volta.backup_root' => $root = $this->temporaryRoot()]);
        User::factory()->count(205)->create();
        DB::table('cache')->insert(['key' => 'proba', 'value' => 'x', 'expiration' => 1]);

        $path = app(LmsBackupService::class)->createBackup()['path'];
        $tables = json_decode(file_get_contents($path . '/database.json'), true, flags: JSON_THROW_ON_ERROR)['tables'];
        $names = array_map(fn ($name) => Str::afterLast($name, '.'), array_keys($tables));
        $tables = array_combine($names, $tables);

        $this->assertEqualsCanonicalizing(User::pluck('id')->all(), array_column($tables['users'], 'id'));
        $this->assertArrayNotHasKey('cache', $tables);
        $this->assertArrayNotHasKey('sessions', $tables);
        File::deleteDirectory($root);
    }

    public function test_old_partial_backups_are_deleted_and_recent_ones_kept(): void
    {
        config(['volta.backup_root' => $root = $this->temporaryRoot()]);
        File::ensureDirectoryExists($root . '/vechi.partial');
        File::ensureDirectoryExists($root . '/recent.partial');
        touch($root . '/vechi.partial', now()->subHours(7)->getTimestamp());

        app(LmsBackupService::class)->createBackup();

        $this->assertDirectoryDoesNotExist($root . '/vechi.partial');
        $this->assertDirectoryExists($root . '/recent.partial');
        File::deleteDirectory($root);
    }

    private function temporaryRoot(): string
    {
        return sys_get_temp_dir() . '/lms-backup-test-' . bin2hex(random_bytes(4));
    }
}
