<?php

namespace App\Support;

/** Pragul de promovare aliniat la un număr întreg de întrebări („4 din 6”), ca în editor. */
class PassingScore
{
    public static function forQuestionCount(float $percent, int $total): float
    {
        if ($total < 1) {
            return round($percent, 2);
        }

        $pct = min(100, max(0, $percent));
        $required = (int) min($total, max(0, (int) round(($pct / 100) * $total)));
        $aligned = round(($required / $total) * 10000) / 100;
        if ((int) round($aligned) === (int) round($pct)) {
            return round($percent, 2);
        }

        return $aligned;
    }
}
