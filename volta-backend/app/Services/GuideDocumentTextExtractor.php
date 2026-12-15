<?php

namespace App\Services;

/**
 * Text din PDF, DOCX și TXT pentru documentele de pe ghiduri.
 * PDF-ul scanat (fără strat de text) rămâne gol: nu se citește fișierul binar.
 */
class GuideDocumentTextExtractor
{
    private const MAX_CHARS = 1_500_000;

    private const MIN_LETTERS = 20;

    public function extract(string $absolutePath, string $extension): string
    {
        $raw = match (strtolower($extension)) {
            'txt' => $this->readPlainText($absolutePath),
            'docx' => $this->extractDocx($absolutePath),
            'pdf' => $this->extractPdf($absolutePath),
            default => '',
        };

        $text = $this->normalize($raw);
        if ($this->letterCount($text) < self::MIN_LETTERS) {
            return '';
        }

        if (mb_strlen($text) > self::MAX_CHARS) {
            $text = mb_substr($text, 0, self::MAX_CHARS);
        }

        return $text;
    }

    private function readPlainText(string $path): string
    {
        if (! is_file($path)) {
            return '';
        }

        $raw = (string) file_get_contents($path);
        if ($raw === '' || str_contains($raw, "\0")) {
            return '';
        }

        if (! mb_check_encoding($raw, 'UTF-8')) {
            $converted = @iconv('Windows-1250', 'UTF-8//IGNORE', $raw);
            $raw = is_string($converted) ? $converted : '';
        }

        return $raw;
    }

    private function extractDocx(string $path): string
    {
        if (! class_exists(\ZipArchive::class) || ! is_file($path)) {
            return '';
        }

        $zip = new \ZipArchive();
        if ($zip->open($path) !== true) {
            return '';
        }

        $xml = $zip->getFromName('word/document.xml');
        $zip->close();
        if (! is_string($xml) || $xml === '') {
            return '';
        }

        $xml = str_replace(['</w:p>', '</w:tr>', '<w:br/>', '<w:br />', '<w:tab/>'], ["\n", "\n", "\n", "\n", "\t"], $xml);
        $text = strip_tags($xml);

        return html_entity_decode($text, ENT_QUOTES | ENT_XML1, 'UTF-8');
    }

    private function extractPdf(string $path): string
    {
        if (! is_file($path) || ! function_exists('exec')) {
            return '';
        }

        $tmpOutput = tempnam(sys_get_temp_dir(), 'guide_pdf_');
        if ($tmpOutput === false) {
            return '';
        }

        $command = sprintf(
            'pdftotext -layout %s %s 2>/dev/null',
            escapeshellarg($path),
            escapeshellarg($tmpOutput)
        );
        $exitCode = 1;
        @exec($command, $output, $exitCode);
        $text = is_file($tmpOutput) ? (string) file_get_contents($tmpOutput) : '';
        @unlink($tmpOutput);

        if ($exitCode !== 0) {
            return '';
        }

        return $text;
    }

    private function normalize(string $text): string
    {
        $text = str_replace(["\r\n", "\r"], "\n", $text);
        $text = preg_replace("/[ \t]+\n/u", "\n", $text) ?? $text;
        $text = preg_replace("/\n{3,}/u", "\n\n", $text) ?? $text;

        return trim($text);
    }

    private function letterCount(string $text): int
    {
        preg_match_all('/\p{L}/u', $text, $matches);

        return count($matches[0] ?? []);
    }
}
