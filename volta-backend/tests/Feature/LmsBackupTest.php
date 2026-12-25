<?php

namespace Tests\Feature;

use App\Models\Course;
use App\Models\Setting;
use App\Models\User;
use App\Services\LmsBackupService;
use App\Support\BackupRowReader;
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

    /** Rulat și pe Postgres (DB_CONNECTION=pgsql …): acolo contează ordinea tabelelor și contoarele de id. */
    public function test_restore_keeps_linked_rows_and_new_rows_get_free_ids(): void
    {
        $teacher = User::factory()->create(['role' => 'instructor']);
        $course = Course::factory()->create(['teacher_id' => $teacher->id, 'title' => 'Curs "cu" {acolade} \\ și ț']);
        $path = app(LmsBackupService::class)->createBackup()['path'];
        $extra = User::factory()->create();

        app(LmsBackupService::class)->restore($path);

        $this->assertSame('Curs "cu" {acolade} \\ și ț', $course->fresh()->title);
        $this->assertSame($teacher->id, (int) $course->fresh()->teacher_id);
        $this->assertNull($extra->fresh());
        $this->assertGreaterThan($teacher->id, User::factory()->create()->id);
    }

    public function test_incomplete_dump_is_refused_and_data_stays(): void
    {
        $user = User::factory()->create();
        $path = app(LmsBackupService::class)->createBackup()['path'];
        $json = file_get_contents($path . '/database.json');
        file_put_contents($path . '/database.json', substr($json, 0, -20));

        try {
            app(LmsBackupService::class)->restore($path);
            $this->fail('Backupul incomplet trebuia refuzat.');
        } catch (\InvalidArgumentException $e) {
            $this->assertStringContainsString('Backup invalid', $e->getMessage());
        }
        $this->assertNotNull($user->fresh());
    }

    public function test_dump_leaves_out_the_migrations_table(): void
    {
        $path = app(LmsBackupService::class)->createBackup()['path'];
        $tables = [];
        foreach (BackupRowReader::read($path . '/database.json') as [$table]) {
            $tables[Str::afterLast($table, '.')] = true;
        }

        $this->assertArrayHasKey('users', $tables);
        $this->assertArrayNotHasKey('migrations', $tables);
    }

    public function test_reader_handles_rows_larger_than_a_read_chunk(): void
    {
        File::ensureDirectoryExists($this->root);
        $file = $this->root . '/mare.json';
        $rows = [];
        foreach ([262100, 262143, 600001] as $i => $size) {
            $rows[] = ['id' => $i, 'text' => str_repeat('a', $size) . '\\"}]{', 'nimic' => null];
        }
        file_put_contents($file, json_encode(['tables' => ['goale' => [], 'mari' => $rows]]));

        $read = iterator_to_array(BackupRowReader::read($file), false);

        $this->assertSame(['goale', null], $read[0]);
        $this->assertSame(['mari', null], $read[1]);
        $this->assertSame($rows, array_column(array_slice($read, 2), 1));
    }
}
