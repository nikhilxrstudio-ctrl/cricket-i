export const NON_BOWLER_WICKET_KINDS = new Set([
  'run out',
  'retired hurt',
  'retired out',
  'retired not out',
  'obstructing the field',
  'handled the ball',
  'timed out',
]);

export const NON_BOWLER_WICKET_SQL_LIST = [
  'run out',
  'retired hurt',
  'retired out',
  'retired not out',
  'obstructing the field',
  'handled the ball',
  'timed out',
];

export type PhaseBucket = 'powerplay' | 'middle' | 'death';

export interface PhaseDefinition {
  bucket: PhaseBucket;
  label: string;
  overRangeLabel: string;
  isConfiguredRange: boolean;
}

export function isCreditedBowlerWicket(
  isWicket: boolean,
  wicketKind: string | null | undefined,
  playerOutId: number | null | undefined,
): boolean {
  if (!isWicket || !playerOutId) return false;
  const kind = (wicketKind || '').trim().toLowerCase();
  return kind.length > 0 && !NON_BOWLER_WICKET_KINDS.has(kind);
}

/**
 * Format legal balls into cricket overs notation (e.g. 24 -> "4.0", 22 -> "3.4" for 6-ball overs).
 */
export function formatOversString(legalBalls: number, ballsPerOver = 6): string {
  const bpo = ballsPerOver > 0 ? ballsPerOver : 6;
  return `${Math.floor(legalBalls / bpo)}.${legalBalls % bpo}`;
}

export function formatOversNumber(legalBalls: number, ballsPerOver = 6): number {
  return Number(formatOversString(legalBalls, ballsPerOver));
}

/**
 * Standard bowling figures: "Overs - Maidens - Runs - Wickets"
 */
export function formatBowlingFigures(
  overs: string | number,
  maidens: number,
  runsConceded: number,
  wickets: number,
): string {
  return `${overs} - ${maidens} - ${runsConceded} - ${wickets}`;
}

export function computeEconomy(runsConceded: number, legalBalls: number, ballsPerOver = 6): number | null {
  if (legalBalls <= 0) return null;
  const bpo = ballsPerOver > 0 ? ballsPerOver : 6;
  return Number((runsConceded / (legalBalls / bpo)).toFixed(2));
}

export function computeAverage(runsConceded: number, wickets: number): number | null {
  if (wickets <= 0) return null;
  return Number((runsConceded / wickets).toFixed(2));
}

export function computeStrikeRate(legalBalls: number, wickets: number): number | null {
  if (wickets <= 0) return null;
  return Number((legalBalls / wickets).toFixed(2));
}

export function computePercentage(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null;
  return Number(((numerator / denominator) * 100).toFixed(2));
}

export function computeStdDev(values: number[]): number | null {
  if (values.length < 2) return null;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
  return Number(Math.sqrt(variance).toFixed(2));
}

/**
 * Format-aware phase classification (0-indexed overNumber).
 * - T20/IT20: Powerplay (overs 1-6 -> 0..5), Middle (7-15 -> 6..14), Death (16+ -> 15+)
 * - ODI: Powerplay (1-10 -> 0..9), Middle (11-40 -> 10..39), Death (41+ -> 40+)
 * - Test/Other: Configured analytical over ranges (Early 1-20 -> 0..19, Middle 21-60 -> 20..59, Late 61+ -> 60+)
 */
export function classifyPhase(format: string, overNumber: number): PhaseDefinition {
  const fmt = (format || '').toUpperCase();
  if (fmt === 'ODI') {
    if (overNumber < 10) {
      return { bucket: 'powerplay', label: 'Powerplay (Overs 1-10)', overRangeLabel: '1-10', isConfiguredRange: false };
    }
    if (overNumber < 40) {
      return { bucket: 'middle', label: 'Middle Overs (Overs 11-40)', overRangeLabel: '11-40', isConfiguredRange: false };
    }
    return { bucket: 'death', label: 'Death Overs (Overs 41-50)', overRangeLabel: '41+', isConfiguredRange: false };
  }
  if (fmt === 'TEST' || fmt === 'MDM') {
    if (overNumber < 20) {
      return {
        bucket: 'powerplay',
        label: 'Early Overs (Configured Range 1-20)',
        overRangeLabel: '1-20 (configured)',
        isConfiguredRange: true,
      };
    }
    if (overNumber < 60) {
      return {
        bucket: 'middle',
        label: 'Middle Overs (Configured Range 21-60)',
        overRangeLabel: '21-60 (configured)',
        isConfiguredRange: true,
      };
    }
    return {
      bucket: 'death',
      label: 'Late Overs (Configured Range 61+)',
      overRangeLabel: '61+ (configured)',
      isConfiguredRange: true,
    };
  }
  // T20 / IT20 / Other limited-overs default
  if (overNumber < 6) {
    return { bucket: 'powerplay', label: 'Powerplay (Overs 1-6)', overRangeLabel: '1-6', isConfiguredRange: false };
  }
  if (overNumber < 15) {
    return { bucket: 'middle', label: 'Middle Overs (Overs 7-15)', overRangeLabel: '7-15', isConfiguredRange: false };
  }
  return { bucket: 'death', label: 'Death Overs (Overs 16+)', overRangeLabel: '16+', isConfiguredRange: false };
}
