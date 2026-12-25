<?php

namespace App\Support;

/**
 * Citește `{"tables":{"nume":[{rând},…],…}}` rând cu rând. Un backup poate avea câțiva GB
 * (jurnalul de activitate), deci nu încape în memorie cu json_decode pe tot fișierul.
 */
final class BackupRowReader
{
    private const CHUNK = 262144;

    /** @var resource */
    private $handle;

    private string $buffer = '';

    private int $pos = 0;

    private function __construct(string $file)
    {
        $handle = @fopen($file, 'rb');
        if ($handle === false) {
            throw new \InvalidArgumentException('Backup invalid: dump-ul bazei nu poate fi citit.');
        }
        $this->handle = $handle;
    }

    /**
     * La începutul fiecărui tabel vine o pereche cu rândul null, ca și tabelele goale să fie cunoscute.
     *
     * @return \Generator<int, array{0: string, 1: array<string, mixed>|null}>
     */
    public static function read(string $file): \Generator
    {
        $reader = new self($file);
        try {
            yield from $reader->tables();
        } finally {
            fclose($reader->handle);
        }
    }

    private function tables(): \Generator
    {
        $this->expect('{');
        if ($this->string() !== 'tables') {
            throw $this->corrupt();
        }
        $this->expect(':');
        $this->expect('{');
        if ($this->peek() !== '}') {
            do {
                $table = $this->string();
                $this->expect(':');
                $this->expect('[');
                yield [$table, null];
                if ($this->peek() !== ']') {
                    do {
                        yield [$table, $this->object($table)];
                    } while ($this->accept(','));
                }
                $this->expect(']');
            } while ($this->accept(','));
        }
        $this->expect('}');
        $this->expect('}');
    }

    /** @return array<string, mixed> */
    private function object(string $table): array
    {
        if ($this->peek() !== '{') {
            throw new \InvalidArgumentException("Backup invalid: rând corupt în {$table}.");
        }
        $row = json_decode($this->take(), true);
        if (! is_array($row)) {
            throw new \InvalidArgumentException("Backup invalid: rând corupt în {$table}.");
        }

        return $row;
    }

    private function string(): string
    {
        if ($this->peek() !== '"') {
            throw $this->corrupt();
        }
        $value = json_decode($this->take());
        if (! is_string($value)) {
            throw $this->corrupt();
        }

        return $value;
    }

    /** Textul brut al obiectului sau șirului care începe la poziția curentă. */
    private function take(): string
    {
        $offset = 0; // față de $this->pos: citirea poate muta bufferul
        $depth = 0;
        $inString = false;
        while (true) {
            $offset += strcspn($this->buffer, $inString ? '"\\' : '"{}', $this->pos + $offset);
            if ($this->pos + $offset >= strlen($this->buffer)) {
                $this->fill();

                continue;
            }
            $char = $this->buffer[$this->pos + $offset];
            if ($char === '\\') {
                $offset += 2; // caracterul scăpat, chiar dacă nu a fost încă citit
                while ($this->pos + $offset > strlen($this->buffer)) {
                    $this->fill();
                }

                continue;
            }
            $offset++;
            if ($char === '"') {
                $inString = ! $inString;
            } else {
                $depth += $char === '{' ? 1 : -1;
            }
            if (! $inString && $depth === 0) {
                $text = substr($this->buffer, $this->pos, $offset);
                $this->pos += $offset;

                return $text;
            }
        }
    }

    private function peek(): string
    {
        while (true) {
            $this->pos += strspn($this->buffer, " \t\r\n", $this->pos);
            if ($this->pos < strlen($this->buffer)) {
                return $this->buffer[$this->pos];
            }
            $this->fill();
        }
    }

    private function accept(string $char): bool
    {
        if ($this->peek() !== $char) {
            return false;
        }
        $this->pos++;

        return true;
    }

    private function expect(string $char): void
    {
        if (! $this->accept($char)) {
            throw $this->corrupt();
        }
    }

    private function fill(): void
    {
        $chunk = fread($this->handle, self::CHUNK);
        if ($chunk === false || $chunk === '') {
            throw $this->corrupt();
        }
        $this->buffer = substr($this->buffer, $this->pos) . $chunk;
        $this->pos = 0;
    }

    private function corrupt(): \InvalidArgumentException
    {
        return new \InvalidArgumentException('Backup invalid: dump-ul bazei este corupt sau incomplet.');
    }
}
