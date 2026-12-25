<?php

namespace App\Support;

use DOMDocument;
use DOMElement;

/**
 * Scoate din HTML ce poate rula cod. Conținutul fără nimic suspect rămâne neatins, literă cu literă.
 * E a doua barieră: la afișare, interfața curăță oricum tot HTML-ul (utils/sanitizeHtml.js).
 */
class HtmlSanitizer
{
    private const BLOCKED_TAGS = ['script', 'style', 'object', 'embed', 'applet', 'form', 'link', 'meta', 'base', 'template', 'noscript', 'math', 'svg', 'frame', 'frameset'];

    private const URL_ATTRIBUTES = ['href', 'src', 'xlink:href', 'action', 'formaction', 'poster', 'background', 'data', 'data-src'];

    /** Fără iframe-uri (biblioteca). */
    public static function clean(?string $html): string
    {
        return self::sanitize((string) $html, false);
    }

    /** Lecțiile păstrează playerele video și PDF-urile încorporate. */
    public static function cleanLesson(?string $html): string
    {
        return self::sanitize((string) $html, true);
    }

    private static function sanitize(string $html, bool $allowIframes): string
    {
        if ($html === '' || ! self::isSuspicious($html, $allowIframes)) {
            return $html;
        }

        $doc = new DOMDocument();
        $previous = libxml_use_internal_errors(true);
        $loaded = $doc->loadHTML('<?xml encoding="UTF-8"><body>' . $html . '</body>', LIBXML_NONET | LIBXML_PARSEHUGE);
        libxml_clear_errors();
        libxml_use_internal_errors($previous);
        $body = $loaded ? $doc->getElementsByTagName('body')->item(0) : null;
        if (! $body) {
            return e(strip_tags($html));
        }

        $blocked = $allowIframes ? self::BLOCKED_TAGS : [...self::BLOCKED_TAGS, 'iframe'];
        foreach (iterator_to_array($body->getElementsByTagName('*')) as $element) {
            if (in_array(strtolower($element->tagName), $blocked, true)) {
                $element->parentNode?->removeChild($element);
            } else {
                self::cleanAttributes($element);
            }
        }

        $out = '';
        foreach ($body->childNodes as $child) {
            $out .= $doc->saveHTML($child);
        }

        return $out;
    }

    private static function isSuspicious(string $html, bool $allowIframes): bool
    {
        $tags = implode('|', $allowIframes ? self::BLOCKED_TAGS : [...self::BLOCKED_TAGS, 'iframe']);

        // `&` într-o adresă poate ascunde `javascript:` scris cu entități
        return preg_match('#<(?:' . $tags . ')\b#i', $html) !== 0
            || preg_match('#[\s"\'/]on[a-z]+\s*=#i', $html) !== 0
            || preg_match('#srcdoc|(?:java|vb)script|data:\s*(?!image/(?:png|jpe?g|gif|webp|avif|bmp)[;,])[a-z]+/#i', $html) !== 0
            || preg_match('#=\s*["\']?[^"\'\s>:/?]{0,60}(?:&\#|&(?:colon|tab|newline);|[\x00-\x1f])#i', $html) !== 0;
    }

    private static function cleanAttributes(DOMElement $element): void
    {
        foreach (iterator_to_array($element->attributes) as $attribute) {
            $name = strtolower($attribute->nodeName);
            if (str_starts_with($name, 'on') || $name === 'srcdoc'
                || (in_array($name, self::URL_ATTRIBUTES, true) && ! self::isSafeUrl($attribute->value))) {
                $element->removeAttributeNode($attribute);
            }
        }
    }

    private static function isSafeUrl(string $url): bool
    {
        // browserele ignoră spațiile și caracterele de control din schemă
        $url = preg_replace('/[\x00-\x20\x7f]+/', '', $url) ?? '';
        if (! preg_match('#^([a-z][a-z0-9+.\-]*):#i', $url, $m)) {
            return true; // adresă relativă
        }
        $scheme = strtolower($m[1]);

        return in_array($scheme, ['http', 'https', 'mailto', 'tel', 'blob'], true)
            || ($scheme === 'data' && preg_match('#^data:image/(png|jpe?g|gif|webp|avif|bmp)[;,]#i', $url) === 1);
    }
}
