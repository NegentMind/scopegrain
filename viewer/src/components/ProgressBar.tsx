import { clampPct } from '@/lib/format';
import { useT } from '@/lib/i18n';
import { toneClasses, type Tone } from '@/lib/tones';
import { cn } from '@/lib/utils';

// Accessible progress bar. pct=null renders an indeterminate bar (ARIA: no
// aria-valuenow) at 0 width so a 0/0 ratio never masquerades as 100%;
// aria-valuetext still says "none" instead of silently implying 0%.
// `decorative` drops the progressbar role entirely for bars nested
// inside buttons, where the adjacent text already carries the value.
// Defaults preserve the legacy visual: accent fill, green at 100%.
export function ProgressBar({
  pct,
  tone,
  label,
  className,
  decorative = false,
}: {
  pct: number | null;
  tone?: Tone;
  label?: string;
  className?: string;
  decorative?: boolean;
}) {
  const t = useT();
  const fill = tone
    ? toneClasses(tone).solid
    : pct === 100
      ? toneClasses('ok').solid
      : 'bg-primary';
  const inner = (
    <div
      className={cn(
        'h-full rounded-full transition-[width] duration-300 ease-out',
        fill,
      )}
      style={{ width: `${clampPct(pct)}%` }}
    />
  );
  if (decorative) {
    return (
      <div
        aria-hidden="true"
        className={cn(
          'h-1.5 w-full overflow-hidden rounded-full bg-muted',
          className,
        )}
      >
        {inner}
      </div>
    );
  }
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct === null ? undefined : clampPct(pct)}
      aria-valuetext={pct === null
        ? t('tasks.noValue')
        : `${clampPct(pct)}%`}
      aria-label={label}
      className={cn(
        'h-1.5 w-full overflow-hidden rounded-full bg-muted',
        className,
      )}
    >
      {inner}
    </div>
  );
}
