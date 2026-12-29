<?php

namespace App\Services;

use App\Models\Setting;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Schema;
use App\Support\BackupRowReader;
use App\Support\SchemaCache;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Symfony\Component\Process\Process;

class LmsBackupService
{
    public function backupRoot(): string
    {
        return (string) config('volta.backup_root', storage_path('app/lms-backups'));
    }

    public function shouldRunScheduledBackup(): bool
    {
        if (! (bool) Setting::get('backup_enabled', false)) {
            return false;
        }

        $last = Setting::get('backup_last_at');
        if (! is_string($last) || trim($last) === '') {
            return true;
        }

        try {
            $lastAt = \Carbon\Carbon::parse($last);
        } catch (\Throwable) {
            return true;
        }

        $frequency = (string) Setting::get('backup_frequency', 'daily');

        return match ($frequency) {
            'weekly' => $lastAt->lte(now()->subDays(6)),
            'monthly' => $lastAt->lte(now()->subDays(27)),
            default => $lastAt->lte(now()->subHours(20)),
        };
    }

    /**
     * @return array{path: string, manifest: array<string, mixed>}
     */
    public function createBackup(): array
    {
        $stamp = now()->format('Ymd_His') . '_' . bin2hex(random_bytes(4));
        $path = $this->backupRoot() . DIRECTORY_SEPARATOR . $stamp;
        $staging = $path . '.partial';
        $this->deleteStalePartials();
        File::ensureDirectoryExists($staging);

        try {
            $manifest = $this->writeBackup($staging);
            if (! File::moveDirectory($staging, $path) || ! is_file($path . '/manifest.json')) {
                throw new \RuntimeException('Backup-ul nu a putut fi finalizat.');
            }
        } catch (\Throwable $e) {
            File::deleteDirectory($staging);
            // se vede în Setări; altfel un backup care eșuează în fiecare noapte ar trece neobservat
            Setting::set('backup_last_error_at', now()->toIso8601String(), 'string', 'Ultimul backup LMS eșuat');

            throw $e;
        }

        Setting::set('backup_last_at', now()->toIso8601String(), 'string', 'Ultimul backup LMS');
        Setting::where('key', 'backup_last_error_at')->delete();

        return ['path' => $path, 'manifest' => $manifest];
    }

    /** Se păstrează doar backupul dat; se apelează abia după ce acesta e complet. */
    public function deleteOtherBackups(string $keep): void
    {
        foreach (glob($this->backupRoot() . DIRECTORY_SEPARATOR . '*', GLOB_ONLYDIR) ?: [] as $dir) {
            $isBackup = preg_match('/^\d{8}_\d{6}(_[0-9a-f]{8})?$/', basename($dir)) === 1 && is_file($dir . '/manifest.json');
            if ($isBackup && basename($dir) !== basename($keep)) {
                File::deleteDirectory($dir);
            }
        }
    }

    /**
     * @return array<string, mixed>
     */
    private function writeBackup(string $staging): array
    {
        $databaseArtifact = $this->dumpDatabase($staging);
        $this->copyPublicStorage($staging . DIRECTORY_SEPARATOR . 'storage-public');

        $manifest = [
            'format_version' => 1,
            'type' => 'lms_db_storage',
            'created_at' => now()->toIso8601String(),
            'database_connection' => config('database.default'),
            'database_artifact' => $databaseArtifact,
            'includes' => ['database', 'storage_public'],
        ];
        File::put($staging . '/manifest.json', json_encode($manifest, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES));

        return $manifest;
    }

    /**
     * Un proces oprit forțat (kill, lipsă de memorie) nu apucă să-și șteargă dosarul `.partial`.
     * Cele recente rămân: pot fi ale unui backup care rulează acum.
     */
    private function deleteStalePartials(): void
    {
        foreach (glob($this->backupRoot() . DIRECTORY_SEPARATOR . '*.partial', GLOB_ONLYDIR) ?: [] as $dir) {
            if (filemtime($dir) < now()->subHours(6)->getTimestamp()) {
                File::deleteDirectory($dir);
            }
        }
    }

    public function restore(string $path): void
    {
        $path = rtrim($path, DIRECTORY_SEPARATOR);
        $manifestFile = $path . '/manifest.json';
        if (! is_file($manifestFile)) {
            throw new \InvalidArgumentException('Backup invalid: lipsește manifest.json.');
        }

        $jsonPath = $path . '/database.json';
        $sqlitePath = $path . '/database.sqlite';
        if (is_file($jsonPath)) {
            $this->replaceDatabase(fn () => BackupRowReader::read($jsonPath));
        } elseif (is_file($sqlitePath) && config('database.default') === 'sqlite') {
            $target = config('database.connections.sqlite.database');
            if (! is_string($target) || $target === ':memory:') {
                $this->restoreDatabaseJsonFromSqliteFile($sqlitePath);
            } else {
                DB::disconnect();
                copy($sqlitePath, $target);
            }
        } else {
            throw new \InvalidArgumentException('Backup invalid: lipsește dump-ul bazei.');
        }

        $publicCopy = $path . '/storage-public';
        if (is_dir($publicCopy)) {
            $this->restorePublicStorage($publicCopy);
        }
    }

    private function dumpDatabase(string $dir): string
    {
        $connection = (string) config('database.default');
        $driver = (string) config("database.connections.{$connection}.driver");

        if ($driver === 'sqlite') {
            $database = config("database.connections.{$connection}.database");
            if (is_string($database) && $database !== ':memory:' && is_file($database)) {
                copy($database, $dir . '/database.sqlite');
                $this->dumpAllTablesJson($dir . '/database.json');

                return 'database.sqlite';
            }
        }

        if ($driver === 'mysql' && $this->tryMysqlDump($dir . '/database.sql')) {
            $this->dumpAllTablesJson($dir . '/database.json');

            return 'database.sql';
        }

        $this->dumpAllTablesJson($dir . '/database.json');

        return 'database.json';
    }

    private function dumpAllTablesJson(string $file): void
    {
        if (DB::getDriverName() === 'pgsql' && DB::transactionLevel() === 0) {
            // Toate tabelele din același moment: altfel un cont creat în timpul copierii poate apărea în
            // team_user, dar nu și în users, iar restaurarea ar refuza backupul.
            DB::transaction(function () use ($file) {
                DB::statement('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
                $this->writeAllTablesJson($file);
            });

            return;
        }
        $this->writeAllTablesJson($file);
    }

    private function writeAllTablesJson(string $file): void
    {
        // Rândurile se scriu pe măsură ce se citesc: toată baza în memorie ducea la oprirea procesului.
        $flags = JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR;
        $handle = fopen($file, 'w');
        try {
            $this->write($handle, '{"tables":{');
            foreach ($this->listDataTables() as $index => $table) {
                $this->write($handle, ($index === 0 ? '' : ',') . json_encode($table, $flags) . ':[');
                $query = DB::table($table);
                // Loturi mici: un rând (snapshot, log) poate avea câțiva MB; 200 depășeau memoria.
                $rows = SchemaCache::hasColumn($table, 'id') ? $query->lazyById(20) : $query->cursor();
                $first = true;
                foreach ($rows as $row) {
                    $this->write($handle, ($first ? '' : ',') . json_encode($row, $flags));
                    $first = false;
                }
                $this->write($handle, ']');
            }
            $this->write($handle, '}}');
        } finally {
            fclose($handle);
        }
    }

    /** @param resource $handle */
    private function write($handle, string $text): void
    {
        if (fwrite($handle, $text) !== strlen($text)) {
            throw new \RuntimeException('Backup-ul nu a putut fi scris pe disc.');
        }
    }

    private function restoreDatabaseJsonFromSqliteFile(string $sqlitePath): void
    {
        $pdo = new \PDO('sqlite:' . $sqlitePath);
        $pdo->setAttribute(\PDO::ATTR_DEFAULT_FETCH_MODE, \PDO::FETCH_ASSOC);
        $names = $pdo->query("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")->fetchAll();
        $tables = [];
        foreach ($names as $row) {
            $name = $row['name'] ?? null;
            if (is_string($name) && ! $this->isSkipped($name)) {
                $tables[] = $name;
            }
        }
        $this->replaceDatabase(function () use ($pdo, $tables) {
            foreach ($tables as $name) {
                yield [$name, null];
                foreach ($pdo->query('SELECT * FROM ' . $name) as $row) {
                    yield [$name, $row];
                }
            }
        });
    }

    /**
     * @param  callable(): iterable<array{0: string, 1: array<string, mixed>|null}>  $read  vezi BackupRowReader::read
     */
    private function replaceDatabase(callable $read): void
    {
        $tables = $this->assertRestorable($read());
        DB::transaction(fn () => $this->replaceTables($tables, $read()));
    }

    /**
     * Verifică tot backupul înainte să fie atinsă baza.
     *
     * @return list<string> tabelele care se înlocuiesc
     */
    private function assertRestorable(iterable $rows): array
    {
        $columns = [];
        $empty = true;
        foreach ($rows as [$table, $row]) {
            $empty = false;
            if (! array_key_exists($table, $columns)) {
                $columns[$table] = $this->isSkipped($table) || ! SchemaCache::hasTable($table)
                    ? null
                    : array_flip(Schema::getColumnListing($table));
            }
            if ($row === null || $columns[$table] === null) {
                continue;
            }
            $unknown = array_keys(array_diff_key($row, $columns[$table]));
            if ($unknown !== []) {
                throw new \InvalidArgumentException(
                    "Backup invalid: coloane necunoscute în {$table}: " . implode(', ', $unknown)
                );
            }
        }
        if ($empty) {
            throw new \InvalidArgumentException('Backup invalid: nu conține tabele.');
        }

        return array_keys(array_filter($columns, fn ($list) => $list !== null));
    }

    /**
     * @param  list<string>  $tables
     */
    private function replaceTables(array $tables, iterable $rows): void
    {
        $driver = DB::connection()->getDriverName();
        $foreignKeys = [];
        if ($driver === 'pgsql') {
            // Tabelele vin alfabetic, deci copiii înaintea părinților. Pe Postgres cheile externe nu pot fi
            // amânate, așa că se scot și se pun la loc în aceeași tranzacție; punerea la loc verifică datele.
            $foreignKeys = $this->dropPostgresForeignKeys();
        } elseif ($driver === 'sqlite') {
            // `foreign_keys = OFF` nu are efect într-o tranzacție; verificarea se amână până la final
            DB::statement('PRAGMA defer_foreign_keys = ON');
        } else {
            Schema::disableForeignKeyConstraints();
        }

        try {
            foreach ($tables as $table) {
                DB::table($table)->delete();
            }
            $restored = array_flip($tables);
            $batch = [];
            $batchTable = null;
            foreach ($rows as [$table, $row]) {
                // loturi mici: un rând poate avea câțiva MB
                if ($batch !== [] && ($table !== $batchTable || count($batch) >= 20)) {
                    DB::table($batchTable)->insert($batch);
                    $batch = [];
                }
                if ($row !== null && isset($restored[$table])) {
                    $batchTable = $table;
                    $batch[] = $row;
                }
            }
            if ($batch !== []) {
                DB::table($batchTable)->insert($batch);
            }
        } finally {
            if (! in_array($driver, ['pgsql', 'sqlite'], true)) {
                Schema::enableForeignKeyConstraints();
            }
        }

        if ($driver === 'pgsql') {
            foreach ($foreignKeys as $key) {
                DB::statement("ALTER TABLE {$key->table_name} ADD CONSTRAINT {$key->name} {$key->definition}");
            }
            $this->syncPostgresSequences($tables);
        }
    }

    /**
     * @return list<object{table_name: string, name: string, definition: string}>
     */
    private function dropPostgresForeignKeys(): array
    {
        $keys = DB::select(
            "select c.conrelid::regclass::text as table_name, quote_ident(c.conname) as name,
                    pg_get_constraintdef(c.oid) as definition
             from pg_constraint c join pg_namespace n on n.oid = c.connamespace
             where c.contype = 'f' and c.conparentid = 0 and n.nspname = current_schema()"
        );
        foreach ($keys as $key) {
            DB::statement("ALTER TABLE {$key->table_name} DROP CONSTRAINT {$key->name}");
        }

        return $keys;
    }

    /**
     * Rândurile restaurate au id-urile lor; fără asta, următorul rând nou ar primi un id deja folosit.
     *
     * @param  list<string>  $tables
     */
    private function syncPostgresSequences(array $tables): void
    {
        foreach ($tables as $table) {
            if (! SchemaCache::hasColumn($table, 'id')) {
                continue;
            }
            $sequence = DB::selectOne("select pg_get_serial_sequence(?, 'id') as name", [$table])?->name;
            if ($sequence) {
                $max = DB::table($table)->max('id');
                DB::select('select setval(?::regclass, ?::bigint, ?::boolean)', [$sequence, $max ?? 1, $max === null ? 'false' : 'true']);
            }
        }
    }

    private function copyPublicStorage(string $destination): void
    {
        File::ensureDirectoryExists($destination);
        $root = Storage::disk('public')->path('');
        if (! is_dir($root)) {
            return;
        }
        File::copyDirectory($root, $destination);
    }

    private function restorePublicStorage(string $source): void
    {
        $root = Storage::disk('public')->path('');
        File::ensureDirectoryExists($root);
        File::copyDirectory($source, $root);
    }

    /**
     * @return list<string>
     */
    private function listDataTables(): array
    {
        return array_values(array_filter(
            Schema::getTableListing(),
            fn ($table) => ! $this->isSkipped($table)
        ));
    }

    /** Laravel 12 listează tabelele cu schema în față (`public.sessions`). */
    private function isSkipped(string $table): bool
    {
        return in_array(Str::afterLast($table, '.'), $this->skippedTables(), true);
    }

    /**
     * @return list<string>
     */
    private function skippedTables(): array
    {
        return [
            'sqlite_sequence',
            // ține de structura bazei, nu de date: una veche ar face `migrate` să ruleze din nou migrări deja aplicate
            'migrations',
            'sessions',
            'cache',
            'cache_locks',
            'jobs',
            'job_batches',
            'failed_jobs',
        ];
    }

    private function tryMysqlDump(string $file): bool
    {
        $binary = trim((string) shell_exec('command -v mysqldump'));
        if ($binary === '') {
            return false;
        }

        $config = config('database.connections.mysql');
        $process = new Process([
            $binary,
            '--single-transaction',
            '--quick',
            '--routines',
            '-h', (string) ($config['host'] ?? '127.0.0.1'),
            '-P', (string) ($config['port'] ?? 3306),
            '-u', (string) ($config['username'] ?? 'root'),
            '-p' . (string) ($config['password'] ?? ''),
            (string) ($config['database'] ?? ''),
        ]);
        $process->setTimeout(300);
        $process->run();
        if (! $process->isSuccessful()) {
            return false;
        }
        File::put($file, $process->getOutput());

        return true;
    }
}
