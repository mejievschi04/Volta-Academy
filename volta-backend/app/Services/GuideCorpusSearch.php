<?php

namespace App\Services;

use App\Models\GuideDocument;

/**
 * Alege bucățile de text care conțin cuvintele întrebării.
 * Fără embedding-uri: furnizorul implicit (Groq) nu le oferă.
 */
class GuideCorpusSearch
{
    public const CHUNK_SIZE = 1200;

    public const CHUNK_OVERLAP = 150;

    public const CHAR_BUDGET = 12000;

    public const MAX_CHUNKS = 8;

    /** @var array<string, true> */
    private array $stopwords = [
        'a' => true, 'ai' => true, 'al' => true, 'ale' => true, 'au' => true, 'acest' => true,
        'aceasta' => true, 'aceste' => true, 'acestia' => true, 'acel' => true, 'aceea' => true,
        'adica' => true, 'asa' => true, 'atunci' => true, 'aici' => true, 'acolo' => true,
        'ca' => true, 'cat' => true, 'cati' => true, 'cand' => true, 'care' => true, 'catre' => true,
        'ce' => true, 'cel' => true, 'cea' => true, 'cele' => true, 'cei' => true, 'cine' => true,
        'cu' => true, 'cum' => true, 'cui' => true, 'da' => true, 'dar' => true, 'de' => true,
        'deci' => true, 'deja' => true, 'din' => true, 'doar' => true, 'dupa' => true, 'daca' => true,
        'ea' => true, 'ei' => true, 'el' => true, 'ele' => true, 'este' => true, 'eu' => true,
        'fara' => true, 'fi' => true, 'fie' => true, 'fiind' => true, 'fost' => true, 'foarte' => true,
        'iar' => true, 'in' => true, 'inca' => true, 'insa' => true, 'intre' => true,
        'la' => true, 'le' => true, 'li' => true, 'lor' => true, 'lui' => true, 'langa' => true,
        'ma' => true, 'mai' => true, 'nici' => true, 'nu' => true, 'o' => true, 'or' => true,
        'ori' => true, 'orice' => true, 'oricare' => true, 'pe' => true, 'pentru' => true,
        'peste' => true, 'poate' => true, 'prea' => true, 'prin' => true, 'precum' => true,
        'sa' => true, 'sau' => true, 'si' => true, 'spre' => true, 'sub' => true, 'sunt' => true,
        'te' => true, 'tu' => true, 'tot' => true, 'toate' => true, 'toti' => true,
        'un' => true, 'una' => true, 'unde' => true, 'va' => true, 'voi' => true, 'vor' => true,
    ];

    /** Cuvinte de continuare: nu țin loc de subiect nou. */
    /** @var array<string, true> */
    private array $followUps = [
        'asta' => true, 'acela' => true, 'continuare' => true, 'continua' => true, 'concret' => true,
        'detaliaza' => true, 'detaliere' => true, 'detalii' => true, 'exemplu' => true, 'exemple' => true,
        'explica' => true, 'mult' => true, 'multe' => true, 'restul' => true, 'rezumat' => true,
        'scurt' => true, 'spui' => true, 'spune' => true,
    ];

    /**
     * @return array{chunks: list<array{name: string, text: string}>, sources: list<string>, reason: string}
     */
    public function select(string $question, ?string $previousQuestion = null): array
    {
        $documents = GuideDocument::query()
            ->orderBy('id')
            ->get(['id', 'original_name', 'extracted_text']);

        $pieces = [];
        foreach ($documents as $document) {
            $text = trim((string) $document->extracted_text);
            if ($text === '') {
                continue;
            }
            foreach ($this->chunks($text) as $chunk) {
                $pieces[] = [
                    'name' => (string) $document->original_name,
                    'text' => $chunk,
                    'folded' => $this->fold($chunk),
                ];
            }
        }

        if ($pieces === []) {
            return ['chunks' => [], 'sources' => [], 'reason' => 'empty'];
        }

        $currentTokens = $this->tokens($question);
        $previousTokens = $this->tokens((string) $previousQuestion);
        $topical = array_values(array_filter(
            $currentTokens,
            fn (string $token) => mb_strlen($token) >= 5 && ! isset($this->followUps[$token])
        ));

        $ranked = [];
        foreach ($pieces as $piece) {
            $currentHits = $this->tokenHits($piece['folded'], $currentTokens);
            $previousHits = $this->tokenHits($piece['folded'], $previousTokens);
            $topicalHits = $this->tokenHits($piece['folded'], $topical);

            $qualifies = false;
            if ($topical !== []) {
                $qualifies = $topicalHits > 0;
            } elseif ($currentTokens !== []) {
                $qualifies = $currentHits > 0 || $previousHits > 0;
            } else {
                $qualifies = $previousHits > 0;
            }

            if (! $qualifies) {
                continue;
            }

            $ranked[] = [
                'name' => $piece['name'],
                'text' => $piece['text'],
                'score' => ($topicalHits * 3) + ($currentHits * 2) + $previousHits,
            ];
        }

        if ($ranked === []) {
            return ['chunks' => [], 'sources' => [], 'reason' => 'none'];
        }

        usort($ranked, fn (array $a, array $b) => $b['score'] <=> $a['score']);

        $chosen = [];
        $used = 0;
        $sources = [];
        foreach ($ranked as $row) {
            if (count($chosen) >= self::MAX_CHUNKS) {
                break;
            }
            $length = mb_strlen($row['text']);
            if ($chosen !== [] && $used + $length > self::CHAR_BUDGET) {
                break;
            }
            $chosen[] = ['name' => $row['name'], 'text' => $row['text']];
            $used += $length;
            $sources[$row['name']] = true;
        }

        return [
            'chunks' => $chosen,
            'sources' => array_keys($sources),
            'reason' => 'match',
        ];
    }

    /**
     * @return list<string>
     */
    private function chunks(string $text): array
    {
        $text = trim($text);
        $length = mb_strlen($text);
        if ($text === '') {
            return [];
        }
        if ($length <= self::CHUNK_SIZE) {
            return [$text];
        }

        $out = [];
        $start = 0;
        while ($start < $length) {
            $piece = mb_substr($text, $start, self::CHUNK_SIZE);
            $consumed = mb_strlen($piece);
            if ($start + $consumed < $length) {
                $breakAt = mb_strrpos($piece, "\n");
                if ($breakAt === false || $breakAt < 400) {
                    $breakAt = mb_strrpos($piece, ' ');
                }
                if ($breakAt !== false && $breakAt >= 400) {
                    $piece = mb_substr($piece, 0, $breakAt);
                    $consumed = $breakAt;
                }
            }
            $piece = trim($piece);
            if ($piece !== '') {
                $out[] = $piece;
            }
            if ($start + $consumed >= $length) {
                break;
            }
            $start += max(1, $consumed - self::CHUNK_OVERLAP);
        }

        return $out;
    }

    /**
     * @return list<string>
     */
    private function tokens(string $text): array
    {
        $folded = $this->fold($text);
        preg_match_all('/\p{L}{3,}|\p{N}{2,}/u', $folded, $matches);
        $tokens = [];
        foreach ($matches[0] ?? [] as $token) {
            if (isset($this->stopwords[$token])) {
                continue;
            }
            $tokens[$token] = true;
        }

        return array_keys($tokens);
    }

    /**
     * @param  list<string>  $tokens
     */
    private function tokenHits(string $foldedChunk, array $tokens): int
    {
        $hits = 0;
        foreach ($tokens as $token) {
            if ($this->chunkHasToken($foldedChunk, $token)) {
                $hits++;
            }
        }

        return $hits;
    }

    private function chunkHasToken(string $foldedChunk, string $token): bool
    {
        if (preg_match('/^\p{N}+$/u', $token) === 1) {
            return str_contains($foldedChunk, $token);
        }
        if (str_contains($foldedChunk, $token)) {
            return true;
        }
        $length = mb_strlen($token);
        if ($length >= 6) {
            $stem = mb_substr($token, 0, $length - 2);
            if (mb_strlen($stem) >= 4 && str_contains($foldedChunk, $stem)) {
                return true;
            }
        }

        return false;
    }

    private function fold(string $text): string
    {
        $text = mb_strtolower($text);

        return strtr($text, [
            'ă' => 'a', 'â' => 'a', 'î' => 'i', 'ș' => 's', 'ş' => 's', 'ț' => 't', 'ţ' => 't',
        ]);
    }
}
