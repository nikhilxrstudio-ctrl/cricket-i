import { Injectable } from '@nestjs/common';
import { ExtractedFixture, normalizeTheSportsDbEvent } from '../normalizers/fixture.normalizer';

const FREE_CRICKET_LEAGUES = [
  { id: '4460', name: 'Australian Big Bash League' },
  { id: '4461', name: 'Indian Premier League' },
  { id: '4462', name: 'One Day International Series' },
  { id: '4463', name: 'T20 International' },
  { id: '4464', name: 'Test Match Series' },
];

@Injectable()
export class TheSportsDbExtractor {
  async fetchFixtures(): Promise<{ httpStatus: number; fixtures: ExtractedFixture[]; rawCount: number }> {
    const all: ExtractedFixture[] = [];
    let lastStatus = 200;
    let rawCount = 0;

    for (const league of FREE_CRICKET_LEAGUES) {
      const url = `https://www.thesportsdb.com/api/v1/json/123/eventsnextleague.php?id=${league.id}`;
      try {
        const res = await fetch(url, {
          headers: { 'User-Agent': 'CricketIntelligence/1.0' },
          signal: AbortSignal.timeout(8000),
        });
        lastStatus = res.status;
        if (!res.ok) continue;
        const text = await res.text();
        if (!text.trim().startsWith('{')) continue;
        const json = JSON.parse(text) as { events?: Array<Record<string, unknown>> | null };
        const events = Array.isArray(json.events) ? json.events : [];
        rawCount += events.length;
        for (const ev of events) {
          const norm = normalizeTheSportsDbEvent(ev, league.name);
          if (norm) all.push(norm);
        }
      } catch {
        // Continue to next league cleanly
      }
    }

    return { httpStatus: lastStatus, fixtures: all, rawCount };
  }
}
