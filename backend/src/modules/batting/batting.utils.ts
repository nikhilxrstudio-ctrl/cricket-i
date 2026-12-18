export { classifyPhase, computePercentage, computeStdDev } from '../bowling/bowling.utils';

export function computeBattingAverage(runs: number, dismissals: number): number | null {
  if (dismissals <= 0) return null;
  return Number((runs / dismissals).toFixed(2));
}

export function computeBattingStrikeRate(runs: number, ballsFaced: number): number | null {
  if (ballsFaced <= 0) return null;
  return Number(((runs / ballsFaced) * 100).toFixed(2));
}

export function computeBallsPerBoundary(ballsFaced: number, boundaries: number): number | null {
  if (boundaries <= 0) return null;
  return Number((ballsFaced / boundaries).toFixed(2));
}

export function formatHighestScore(runs: number, isOut: boolean): string {
  return isOut ? `${runs}` : `${runs}*`;
}

export function classifyFormatBucket(format: string, competitionName?: string | null): string {
  const fmt = (format || '').toUpperCase();
  const comp = (competitionName || '').toLowerCase();
  if (comp.includes('indian premier league') || comp === 'ipl') return 'IPL';
  if (fmt === 'T20') {
    if (comp.includes('international') || comp.includes('t20i') || comp.includes('world cup') || comp.includes('tri-nation') || comp.includes('asia cup')) {
      return 'T20I';
    }
    return 'T20 (Domestic/Franchise)';
  }
  return format || 'Other';
}
