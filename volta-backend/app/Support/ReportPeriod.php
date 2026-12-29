<?php

namespace App\Support;

use Carbon\CarbonImmutable;
use Illuminate\Http\Request;

/** Perioada unui raport Excel: un an, o lună din an sau un interval de zile ales. */
final class ReportPeriod
{
    public const MONTHS = [1 => 'Ianuarie', 'Februarie', 'Martie', 'Aprilie', 'Mai', 'Iunie', 'Iulie', 'August', 'Septembrie', 'Octombrie', 'Noiembrie', 'Decembrie'];

    /**
     * @param  string  $label  pentru titluri: „2026”, „Martie 2026”, „01.03.2026 – 15.05.2026”
     * @param  string  $slug  pentru numele fișierului
     */
    private function __construct(
        public readonly CarbonImmutable $start,
        public readonly CarbonImmutable $end,
        public readonly string $label,
        public readonly string $slug,
    ) {
    }

    public static function year(int $year): self
    {
        $start = CarbonImmutable::create($year)->startOfDay();

        return new self($start, $start->addYear(), (string) $year, (string) $year);
    }

    public static function month(int $year, int $month): self
    {
        $start = CarbonImmutable::create($year, $month)->startOfDay();

        return new self($start, $start->addMonthNoOverflow(), self::MONTHS[$month].' '.$year, $start->format('Y-m'));
    }

    /** Ambele zile intră în raport. */
    public static function between(string $from, string $to): self
    {
        $start = CarbonImmutable::parse($from)->startOfDay();
        $last = CarbonImmutable::parse($to)->startOfDay();

        return new self(
            $start,
            $last->addDay(),
            $start->format('d.m.Y').' – '.$last->format('d.m.Y'),
            $start->format('Y-m-d').'_'.$last->format('Y-m-d'),
        );
    }

    /** `date_from` + `date_to` au prioritate; altfel `year` (implicit anul curent), cu `month` opțional. */
    public static function fromRequest(Request $request): self
    {
        $data = $request->validate([
            'year' => 'nullable|integer|min:2000|max:2100',
            'month' => 'nullable|integer|min:1|max:12',
            'date_from' => 'nullable|required_with:date_to|date_format:Y-m-d',
            'date_to' => 'nullable|required_with:date_from|date_format:Y-m-d|after_or_equal:date_from',
        ]);
        if (! empty($data['date_from'])) {
            return self::between($data['date_from'], $data['date_to']);
        }
        $year = (int) ($data['year'] ?? now()->year);

        return empty($data['month']) ? self::year($year) : self::month($year, (int) $data['month']);
    }

    /** @return array{0: string, 1: string} limitele pentru interogări: >= prima, < a doua */
    public function bounds(): array
    {
        return [$this->start->format('Y-m-d H:i:s'), $this->end->format('Y-m-d H:i:s')];
    }
}
