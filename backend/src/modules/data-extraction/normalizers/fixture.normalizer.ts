export interface ExtractedFixture {
  externalMatchId: string;
  competitionName: string;
  format: string;
  matchDate: Date;
  startDatetime: Date | null;
  team1Name: string;
  team2Name: string;
  team1Logo?: string | null;
  team2Logo?: string | null;
  venueName?: string | null;
  city?: string | null;
  country?: string | null;
  matchStatus: string;
  isLive: boolean;
}

export function normalizeFormat(leagueName: string, sportEventName?: string): string {
  const txt = `${leagueName} ${sportEventName || ''}`.toLowerCase();
  if (txt.includes('test')) return 'Test';
  if (txt.includes('odi') || txt.includes('one day')) return 'ODI';
  if (txt.includes('t20') || txt.includes('big bash') || txt.includes('ipl') || txt.includes('psl') || txt.includes('cpl') || txt.includes('sa20')) {
    return 'T20';
  }
  return 'T20';
}

export function normalizeTheSportsDbEvent(ev: Record<string, unknown>, leagueName: string): ExtractedFixture | null {
  const idEvent = String(ev.idEvent || '').trim();
  const team1Name = String(ev.strHomeTeam || '').trim();
  const team2Name = String(ev.strAwayTeam || '').trim();
  const dateStr = String(ev.dateEvent || '').trim();
  if (!idEvent || !team1Name || !team2Name || !dateStr) return null;

  const timeStr = String(ev.strTime || '00:00:00').trim();
  const isoCandidate = `${dateStr}T${timeStr.length === 5 ? `${timeStr}:00` : timeStr}Z`;
  const startDatetime = Number.isNaN(Date.parse(isoCandidate)) ? null : new Date(isoCandidate);
  const matchDate = new Date(`${dateStr}T00:00:00.000Z`);
  if (Number.isNaN(matchDate.getTime())) return null;

  const rawStatus = String(ev.strStatus || '').trim().toUpperCase();
  const matchStatus = rawStatus === 'MATCH FINISHED' || rawStatus === 'FT' ? 'COMPLETED' : 'SCHEDULED';

  return {
    externalMatchId: `tsdb-${idEvent}`,
    competitionName: String(ev.strLeague || leagueName).trim(),
    format: normalizeFormat(String(ev.strLeague || leagueName), String(ev.strEvent || '')),
    matchDate,
    startDatetime,
    team1Name,
    team2Name,
    team1Logo: (ev.strHomeTeamBadge as string) || null,
    team2Logo: (ev.strAwayTeamBadge as string) || null,
    venueName: (ev.strVenue as string) || null,
    city: (ev.strCity as string) || null,
    country: (ev.strCountry as string) || null,
    matchStatus,
    isLive: false,
  };
}
