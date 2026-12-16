<?php

namespace Tests\Feature;

use App\Models\Setting;
use App\Models\User;
use App\Services\LmsBackupService;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Tests\TestCase;

class LmsBackupTest extends TestCase
{
    use RefreshDatabase;

    private string $root;

    protected function setUp(): void
    {
        parent::setUp();
        // Dosar separat: backupul nou le șterge pe cele vechi, iar testele nu au voie să atingă backupurile reale.
        $this->root = sys_get_temp_dir() . '/lms-backup-test-' . bin2hex(random_bytes(4));
        config(['volta.backup_root' => $this->root]);
    }

    protected function tearDown(): void
    {
        File::deleteDirectory($this->root);
        parent::tearDown();
    }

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
        $before = glob($this->root . '/*/manifest.json') ?: [];
        $this->artisan('volta:backup')->assertSuccessful();
        $after = glob($this->root . '/*/manifest.json') ?: [];
        $this->assertCount(count($before), $after);
    }

    public function test_forced_backup_runs_when_disabled(): void
    {
        Setting::set('backup_enabled', '0', 'boolean', 'Backup automat activat');
        $this->artisan('volta:backup', ['--force' => true])->assertSuccessful();
        $this->assertCount(1, glob($this->root . '/*/manifest.json') ?: []);
    }

    public function test_dump_keeps_all_rows_and_leaves_out_technical_tables(): void
    {
        User::factory()->count(205)->create();
        DB::table('cache')->insert(['key' => 'proba', 'value' => 'x', 'expiration' => 1]);

        $path = app(LmsBackupService::class)->createBackup()['path'];
        $tables = json_decode(file_get_contents($path . '/database.json'), true, flags: JSON_THROW_ON_ERROR)['tables'];
        $names = array_map(fn ($name) => Str::afterLast($name, '.'), array_keys($tables));
        $tables = array_combine($names, $tables);

        $this->assertEqualsCanonicalizing(User::pluck('id')->all(), array_column($tables['users'], 'id'));
        $this->assertArrayNotHasKey('cache', $tables);
        $this->assertArrayNotHasKey('sessions', $tables);
    }

    public function test_old_partial_backups_are_deleted_and_recent_ones_kept(): void
    {
        File::ensureDirectoryExists($this->root . '/vechi.partial');
        File::ensureDirectoryExists($this->root . '/recent.partial');
        touch($this->root . '/vechi.partial', now()->subHours(7)->getTimestamp());

        app(LmsBackupService::class)->createBackup();

        $this->assertDirectoryDoesNotExist($this->root . '/vechi.partial');
        $this->assertDirectoryExists($this->root . '/recent.partial');
    }

    public function test_only_the_last_backup_is_kept(): void
    {
        $first = app(LmsBackupService::class)->createBackup()['path'];
        File::ensureDirectoryExists($this->root . '/alt-dosar');
        $this->artisan('volta:backup', ['--force' => true])->assertSuccessful();

        $this->assertDirectoryDoesNotExist($first);
        $this->assertCount(1, glob($this->root . '/*/database.json') ?: []);
        $this->assertDirectoryExists($this->root . '/alt-dosar');
    }

    public function test_failed_backup_keeps_the_previous_one(): void
    {
        $previous = app(LmsBackupService::class)->createBackup()['path'];
        Storage::shouldReceive('disk')->andThrow(new \RuntimeException('disc plin'));

        try {
            Artisan::call('volta:backup', ['--force' => true]);
            $this->fail('Backupul trebuia să eșueze.');
        } catch (\RuntimeException $e) {
            $this->assertSame('disc plin', $e->getMessage());
        }

        $this->assertFileExists($previous . '/manifest.json');
        $this->assertSame([], glob($this->root . '/*.partial') ?: []);
    }
}
