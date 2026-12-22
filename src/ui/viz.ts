/**
 * Pure, defensive data-visualization math helpers for `m3-expressive-ui`.
 *
 * All helpers are side-effect free, SSR-safe, and guard against empty arrays,
 * non-positive bounds, `null`/`undefined` gaps, `NaN`, and `±Infinity`.
 */

/** Google Health-style placeholder for missing numeric readings. */
export const EMPTY_METRIC = '--';

/** Clamps a percentage to `[0, 100]`, treating `NaN` and negatives as `0`. */
export function clampPercent(value: number): number {
  if (Number.isNaN(value) || value <= 0) return 0;
  if (value >= 100) return 100;
  return value;
}

/**
 * Computes a clamped `[0, 100]` percentage for `value` within `[min, max]`.
 * Returns `0` when `max <= min` or when bounds/value are `NaN`.
 */
export function rangePosition(value: number, min: number, max: number): number {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return 0;
  if (Number.isNaN(value)) return 0;
  if (value === Infinity) return 100;
  if (value === -Infinity) return 0;
  return clampPercent(((value - min) / (max - min)) * 100);
}

/**
 * Returns whether a metric value is missing/empty (`null`, `undefined`, `''`,
 * `NaN`, or `±Infinity`). Note that `0` is a real reading and returns `false`.
 */
export function isEmptyMetric(value: string | number | null | undefined): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim().length === 0;
  return !Number.isFinite(value);
}

/**
 * Cycles through the 12 theme-reactive `--color-flow-*` tokens defined in
 * `ui.css` (`--color-flow-1` through `--color-flow-12`).
 */
export function flowColor(index: number): string {
  const safe = Number.isFinite(index) ? Math.abs(Math.trunc(index)) : 0;
  return `var(--color-flow-${(safe % 12) + 1})`;
}

/**
 * Converts raw segment values into proportional percentages summing to `100`.
 * Negative and non-finite values contribute `0`; when total is `0`, every
 * share is `0`.
 */
export function segmentShares(values: readonly number[]): number[] {
  if (values.length === 0) return [];
  const safe = values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const total = safe.reduce((sum, v) => sum + v, 0);
  if (total <= 0) return safe.map(() => 0);
  return safe.map((v) => clampPercent((v / total) * 100));
}

export interface ScalePointsOptions {
  /** Coordinate space width (e.g. SVG viewBox width). */
  width: number;
  /** Coordinate space height (e.g. SVG viewBox height). */
  height: number;
  /** Horizontal inset on both left and right edges. */
  padX?: number;
  /** Vertical inset on both top and bottom edges. */
  padY?: number;
  /** Extra reference values (target lines, range bands) included in domain. */
  include?: readonly (number | null | undefined)[];
  /** Optional explicit domain floor. */
  min?: number;
  /** Optional explicit domain ceiling. */
  max?: number;
}

export interface ScaledPoint {
  index: number;
  value: number | null;
  x: number;
  y: number | null;
}

export interface ScaledPointsResult {
  points: ScaledPoint[];
  /** Contiguous runs of non-null points split cleanly across null/NaN gaps. */
  segments: ScaledPoint[][];
  min: number;
  max: number;
  /** Maps any numeric value into the same top-down SVG Y coordinate space. */
  yFor: (value: number) => number;
}

/**
 * Scales a 1D series (with optional `null`/`undefined` gaps) into top-down SVG
 * coordinates and partitions contiguous runs into drawable polyline segments.
 */
export function scalePoints(
  values: readonly (number | null | undefined)[],
  options: ScalePointsOptions
): ScaledPointsResult {
  const width = Number.isFinite(options.width) && options.width > 0 ? options.width : 100;
  const height = Number.isFinite(options.height) && options.height > 0 ? options.height : 64;
  const padX = Math.max(0, Math.min(width / 2, Number.isFinite(options.padX ?? 0) ? (options.padX ?? 0) : 0));
  const padY = Math.max(0, Math.min(height / 2, Number.isFinite(options.padY ?? 0) ? (options.padY ?? 0) : 0));

  const innerW = Math.max(0, width - padX * 2);
  const innerH = Math.max(0, height - padY * 2);
  const midY = padY + innerH / 2;

  const cleanValues = values.map((v) =>
    typeof v === 'number' && Number.isFinite(v) ? v : null
  );

  const finiteSamples: number[] = [];
  for (const v of cleanValues) {
    if (v !== null) finiteSamples.push(v);
  }
  if (options.include) {
    for (const v of options.include) {
      if (typeof v === 'number' && Number.isFinite(v)) finiteSamples.push(v);
    }
  }

  let domainMin =
    options.min !== undefined && Number.isFinite(options.min)
      ? options.min
      : finiteSamples.length > 0
        ? Math.min(...finiteSamples)
        : 0;

  let domainMax =
    options.max !== undefined && Number.isFinite(options.max)
      ? options.max
      : finiteSamples.length > 0
        ? Math.max(...finiteSamples)
        : 0;

  if (domainMax < domainMin) {
    const tmp = domainMin;
    domainMin = domainMax;
    domainMax = tmp;
  }

  const span = domainMax - domainMin;

  const yFor = (val: number): number => {
    if (!Number.isFinite(val) || span <= 0) return midY;
    const t = (val - domainMin) / span;
    const clampedT = Math.min(1, Math.max(0, t));
    return padY + innerH - clampedT * innerH;
  };

  const count = cleanValues.length;
  const points: ScaledPoint[] = cleanValues.map((val, index) => {
    const x = count <= 1 ? width / 2 : padX + (index / (count - 1)) * innerW;
    return {
      index,
      value: val,
      x,
      y: val === null ? null : yFor(val)
    };
  });

  const segments: ScaledPoint[][] = [];
  let current: ScaledPoint[] = [];
  for (const pt of points) {
    if (pt.value !== null && pt.y !== null) {
      current.push(pt);
    } else if (current.length > 0) {
      segments.push(current);
      current = [];
    }
  }
  if (current.length > 0) {
    segments.push(current);
  }

  return {
    points,
    segments,
    min: domainMin,
    max: domainMax,
    yFor
  };
}
