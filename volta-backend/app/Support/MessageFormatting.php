<?php

namespace App\Support;

use DOMDocument;
use DOMElement;
use DOMNode;

/**
 * Mesajele din chat acceptă doar bold, cursiv și subliniat.
 * Tot restul HTML-ului primit e redus la text, fără atribute.
 */
class MessageFormatting
{
    private const INLINE = ['strong' => 'strong', 'b' => 'strong', 'em' => 'em', 'i' => 'em', 'u' => 'u'];

    private const BLOCK = ['p', 'div', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre'];

    /**
     * @return array{content: string, format: string, text: string}
     */
    public static function normalize(string $content, string $format): array
    {
        if ($format !== 'html') {
            $text = trim($content);

            return ['content' => $text, 'format' => 'text', 'text' => $text];
        }

        $paragraphs = self::paragraphs($content);
        $html = implode('', array_map(fn ($p) => '<p>' . $p . '</p>', $paragraphs));
        $text = self::toPlainText($html, 'html');

        // Fără nicio formatare rămâne mesaj simplu, ca restul mesajelor.
        if (!preg_match('#<(strong|em|u)>#', $html)) {
            return ['content' => $text, 'format' => 'text', 'text' => $text];
        }

        return ['content' => $html, 'format' => 'html', 'text' => $text];
    }

    public static function toPlainText(?string $content, ?string $format): string
    {
        $content = (string) $content;
        if ($format !== 'html') {
            return trim($content);
        }

        $withBreaks = preg_replace(['#<br\s*/?>#i', '#</p>\s*<p>#i'], ["\n", "\n"], $content) ?? $content;

        return trim(html_entity_decode(strip_tags($withBreaks), ENT_QUOTES | ENT_HTML5, 'UTF-8'));
    }

    /**
     * Paragrafele curățate, fără cele goale de la început și sfârșit.
     *
     * @return list<string>
     */
    private static function paragraphs(string $html): array
    {
        $doc = new DOMDocument();
        $previous = libxml_use_internal_errors(true);
        $doc->loadHTML('<?xml encoding="UTF-8"><body>' . $html . '</body>', LIBXML_NONET);
        libxml_clear_errors();
        libxml_use_internal_errors($previous);

        $body = $doc->getElementsByTagName('body')->item(0);
        $paragraphs = [];
        $current = '';
        if ($body) {
            foreach ($body->childNodes as $node) {
                if ($node instanceof DOMElement && in_array(strtolower($node->tagName), self::BLOCK, true)) {
                    if ($current !== '') {
                        $paragraphs[] = $current;
                        $current = '';
                    }
                    $paragraphs[] = self::inline($node);
                } else {
                    $current .= self::render($node);
                }
            }
        }
        if ($current !== '') {
            $paragraphs[] = $current;
        }

        $paragraphs = array_map(fn ($p) => preg_replace('#^(\s|<br>)+|(\s|<br>)+$#u', '', $p) ?? $p, $paragraphs);
        $isEmpty = fn ($p) => trim(strip_tags($p)) === '';
        while ($paragraphs && $isEmpty($paragraphs[0])) {
            array_shift($paragraphs);
        }
        while ($paragraphs && $isEmpty(end($paragraphs))) {
            array_pop($paragraphs);
        }

        return array_values($paragraphs);
    }

    private static function inline(DOMNode $node): string
    {
        $out = '';
        foreach ($node->childNodes as $child) {
            $out .= self::render($child);
        }

        return $out;
    }

    private static function render(DOMNode $node): string
    {
        if ($node->nodeType === XML_TEXT_NODE) {
            return htmlspecialchars($node->nodeValue ?? '', ENT_QUOTES | ENT_HTML5, 'UTF-8');
        }
        if (!$node instanceof DOMElement) {
            return '';
        }

        $tag = strtolower($node->tagName);
        if (in_array($tag, ['script', 'style', 'template', 'iframe', 'object', 'embed'], true)) {
            return '';
        }
        if ($tag === 'br') {
            return '<br>';
        }

        $inner = self::inline($node);
        if (isset(self::INLINE[$tag]) && trim(strip_tags($inner)) !== '') {
            $clean = self::INLINE[$tag];

            return "<{$clean}>{$inner}</{$clean}>";
        }
        if (in_array($tag, self::BLOCK, true)) {
            return $inner . '<br>';
        }

        return $inner;
    }
}
