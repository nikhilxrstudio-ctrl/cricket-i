import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { PlayersService } from '../players/players.service';
import { AnalyticsService } from '../analytics/analytics.service';
import { BattingService } from '../batting/batting.service';
import { BowlingService } from '../bowling/bowling.service';
import { BallByBallService } from '../matches/ball-by-ball.service';
import { VenuesService } from '../venues/venues.service';
import { WeatherService } from '../weather/weather.service';
import { AiProviderService } from './ai-provider.service';

export interface DataCoverage {
  dateRange: { from: string | null; to: string | null };
  matchCount: number;
  source: string;
  limitations: string;
}

@Injectable()
export class AiIntelligenceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly playersService: PlayersService,
    private readonly analyticsService: AnalyticsService,
    private readonly battingService: BattingService,
    private readonly bowlingService: BowlingService,
    private readonly ballByBallService: BallByBallService,
    private readonly venuesService: VenuesService,
    private readonly weatherService: WeatherService,
    private readonly aiProvider: AiProviderService,
  ) {}

  private async getDatasetCoverage(format?: string): Promise<DataCoverage> {
    const where: Prisma.MatchWhereInput = {
      deliveries: { some: {} },
      ...(format ? { format: { equals: format, mode: 'insensitive' } } : {}),
    };
    const [agg, count] = await Promise.all([
      this.prisma.match.aggregate({
        where,
        _min: { matchDate: true },
        _max: { matchDate: true },
      }),
      this.prisma.match.count({ where }),
    ]);

    return {
      dateRange: {
        from: agg._min.matchDate ? agg._min.matchDate.toISOString().slice(0, 10) : null,
        to: agg._max.matchDate ? agg._max.matchDate.toISOString().slice(0, 10) : null,
      },
      matchCount: count,
      source: 'PostgreSQL Cricsheet Historical Dataset (ODC-BY 1.0)',
      limitations: format
        ? `Restricted to ${format} matches present in the imported Cricsheet dataset; not a complete worldwide career record.`
        : 'Covers imported Cricsheet matches in the configured date range; not a complete worldwide career record.',
    };
  }

  private extractFormat(text: string): string | undefined {
    const lower = text.toLowerCase();
    if (/\bt20i?\b/.test(lower)) return 'T20';
    if (/\bodi\b/.test(lower) || /\bone day\b/.test(lower)) return 'ODI';
    if (/\btest\b/.test(lower)) return 'Test';
    return undefined;
  }

  private extractMatchLimit(text: string, fallback = 10): number {
    const m = text.match(/\blast\s+(\d+)\s+(?:(?:t20i?|odi|test)\s+)?match(?:es)?\b/i);
    if (m) {
      const n = parseInt(m[1], 10);
      if (Number.isFinite(n) && n >= 1 && n <= 100) return n;
    }
    return fallback;
  }

  private async findPlayerByQuery(nameQuery: string) {
    const cleaned = nameQuery.trim().replace(/[?.!,]+$/g, '').trim();
    if (!cleaned || cleaned.length < 2) return null;

    // 1. Exact case-insensitive match on fullName or name
    const exact = await this.prisma.player.findFirst({
      where: {
        OR: [
          { fullName: { equals: cleaned, mode: 'insensitive' } },
          { name: { equals: cleaned, mode: 'insensitive' } },
        ],
      },
      orderBy: { battingScorecards: { _count: 'desc' } },
    });
    if (exact) return exact;

    // 2. Contains match, prioritizing players with the most recorded scorecards
    const partial = await this.prisma.player.findMany({
      where: {
        OR: [
          { fullName: { contains: cleaned, mode: 'insensitive' } },
          { name: { contains: cleaned, mode: 'insensitive' } },
        ],
      },
      include: {
        _count: { select: { battingScorecards: true, bowlingScorecards: true } },
      },
      take: 15,
    });
    if (partial.length === 0) return null;
    partial.sort(
      (a, b) =>
        b._count.battingScorecards +
        b._count.bowlingScorecards -
        (a._count.battingScorecards + a._count.bowlingScorecards),
    );
    return partial[0];
  }

  private normalizeTeamAlias(raw: string): string {
    const cleaned = raw.trim().replace(/[?.!,]+$/g, '').replace(/\s+/g, ' ').trim();
    const key = cleaned.toLowerCase();
    const aliases: Record<string, string> = {
      'shree lanka': 'Sri Lanka',
      'shri lanka': 'Sri Lanka',
      'srilanka': 'Sri Lanka',
      'sl': 'Sri Lanka',
      'ind': 'India',
      'aus': 'Australia',
      'eng': 'England',
      'pak': 'Pakistan',
      'nz': 'New Zealand',
      'sa': 'South Africa',
      'rsa': 'South Africa',
      'wi': 'West Indies',
      'ban': 'Bangladesh',
      'afg': 'Afghanistan',
      'uae': 'United Arab Emirates',
      'usa': 'United States of America',
    };
    return aliases[key] || cleaned;
  }

  private async findTeamByQuery(nameQuery: string) {
    const cleaned = this.normalizeTeamAlias(nameQuery);
    if (!cleaned || cleaned.length < 2) return null;

    const exact = await this.prisma.team.findFirst({
      where: {
        OR: [
          { name: { equals: cleaned, mode: 'insensitive' } },
          { shortName: { equals: cleaned, mode: 'insensitive' } },
        ],
      },
    });
    if (exact) return exact;

    const contains = await this.prisma.team.findFirst({
      where: { name: { contains: cleaned, mode: 'insensitive' } },
      orderBy: { id: 'asc' },
    });
    if (contains) return contains;

    // Fuzzy fallback: match by consonant/prefix similarity if user made a small typo
    const prefix = cleaned.slice(0, Math.min(4, cleaned.length));
    const candidates = await this.prisma.team.findMany({
      where: {
        OR: [
          { name: { startsWith: prefix, mode: 'insensitive' } },
          { name: { endsWith: cleaned.slice(-4), mode: 'insensitive' } },
        ],
      },
      take: 25,
    });
    if (candidates.length === 1) return candidates[0];
    return null;
  }

  async analyzePlayer(playerId: number, format?: string) {
    const stats = await this.playersService.getStatistics(playerId, format);
    if (!stats || !stats.player) {
      throw new NotFoundException(`Player ${playerId} not found`);
    }
    const vsTeams = await this.analyticsService.getPlayerVsTeam(playerId, format);
    const coverage = await this.getDatasetCoverage(format);

    const playerName = stats.player.fullName || stats.player.name;
    const bat = stats.batting;
    const bowl = stats.bowling;
    const strengths: string[] = [];
    const weaknesses: string[] = [];
    const patterns: string[] = [];

    // Batting evaluation (strictly from verified numbers)
    if (bat.innings >= 3) {
      if (bat.average !== null && bat.average >= 35) {
        strengths.push(`High batting consistency with an average of ${bat.average} across ${bat.innings} innings (${bat.runs} runs).`);
      } else if (bat.average !== null && bat.average < 20 && bat.innings >= 5) {
        weaknesses.push(`Low batting average of ${bat.average} across ${bat.innings} innings (${bat.runs} runs).`);
      }

      const sr = bat.strikeRate ?? 0;
      if (format === 'ODI' ? sr >= 95 : format === 'Test' ? sr >= 60 : sr >= 135) {
        strengths.push(`Explosive scoring tempo at a strike rate of ${sr} (${bat.fours} fours, ${bat.sixes} sixes).`);
      } else if (format === 'T20' && sr > 0 && sr < 110 && bat.ballsFaced >= 30) {
        weaknesses.push(`Below-par T20 scoring tempo with a strike rate of ${sr} over ${bat.ballsFaced} balls.`);
      }

      if ((bat.boundaryPercentage ?? 0) >= 55) {
        patterns.push(`Boundary-reliant scorer: ${bat.boundaryPercentage}% of runs come from fours (${bat.fours}) and sixes (${bat.sixes}).`);
      }
    }

    // Batting first vs chasing split
    const bf = stats.battingFirstVsChasing?.battingFirst;
    const ch = stats.battingFirstVsChasing?.chasing;
    if (bf && ch && bf.innings >= 2 && ch.innings >= 2) {
      if (ch.average !== null && bf.average !== null) {
        if (ch.average - bf.average >= 8) {
          strengths.push(`Stronger in run chases: averages ${ch.average} (SR ${ch.strikeRate}) chasing vs ${bf.average} (SR ${bf.strikeRate}) batting first.`);
        } else if (bf.average - ch.average >= 8) {
          patterns.push(`More productive setting targets: averages ${bf.average} batting first vs ${ch.average} when chasing.`);
        }
      }
    }

    // Phase analysis
    const phaseEntries = [
      { phase: 'Powerplay (1-6)', ...stats.battingPhases.powerplay },
      { phase: 'Middle (7-15)', ...stats.battingPhases.middle },
      { phase: 'Death (16-20)', ...stats.battingPhases.death },
    ].filter((p) => p.balls >= 12 && p.strikeRate !== null);
    if (phaseEntries.length > 0) {
      const bestPhase = [...phaseEntries].sort((a, b) => (b.strikeRate ?? 0) - (a.strikeRate ?? 0))[0];
      patterns.push(
        `Peak scoring phase is ${bestPhase.phase} with SR ${bestPhase.strikeRate} (${bestPhase.runs} runs off ${bestPhase.balls} balls).`,
      );
    }

    // Bowling evaluation
    if (bowl.innings >= 3 && bowl.legalBalls >= 24 && bowl.economy !== null) {
      const econThresholdGood = format === 'ODI' ? 5.2 : format === 'Test' ? 3.2 : 7.2;
      const econThresholdHigh = format === 'ODI' ? 6.5 : format === 'Test' ? 4.5 : 8.8;
      if (bowl.economy <= econThresholdGood) {
        strengths.push(`Economical bowling spell control at ${bowl.economy} RPO across ${bowl.overs} overs (${bowl.wickets} wickets).`);
      } else if (bowl.economy >= econThresholdHigh) {
        weaknesses.push(`Expensive economy rate of ${bowl.economy} RPO across ${bowl.overs} overs (${bowl.runsConceded} runs conceded).`);
      }
      if (bowl.average !== null && bowl.average <= 24 && bowl.wickets >= 5) {
        strengths.push(`Penetrative wicket-taker averaging ${bowl.average} per wicket (${bowl.wickets} wickets, SR ${bowl.strikeRate}).`);
      }
      if ((bowl.dotBallPct ?? 0) >= 42) {
        patterns.push(`Creates pressure with ${bowl.dotBallPct}% dot balls across ${bowl.legalBalls} legal deliveries.`);
      }
    }

    // Recent form analysis (last 5 innings vs overall)
    const last5 = stats.recentForm?.last5Batting || [];
    let recentFormSummary = 'Insufficient recent batting innings in the imported dataset to assess a form trend.';
    let formTrend: 'improving' | 'declining' | 'steady' | 'insufficient_data' = 'insufficient_data';
    if (last5.length >= 4 && bat.innings >= 6) {
      const last5Runs = last5.reduce((s, r) => s + r.runs, 0);
      const last5Outs = last5.filter((r) => r.isOut).length;
      const last5Avg = last5Outs > 0 ? Number((last5Runs / last5Outs).toFixed(2)) : last5Runs;
      const careerAvg = bat.average ?? 0;

      if (last5Avg >= careerAvg + 8) {
        formTrend = 'improving';
        recentFormSummary = `Improving recent form: ${last5Runs} runs in the last ${last5.length} innings (avg ${last5Avg}) compared to ${careerAvg} overall in this dataset.`;
      } else if (careerAvg - last5Avg >= 8) {
        formTrend = 'declining';
        recentFormSummary = `Dipping recent form: ${last5Runs} runs in the last ${last5.length} innings (avg ${last5Avg}) compared to ${careerAvg} overall in this dataset.`;
      } else {
        formTrend = 'steady';
        recentFormSummary = `Steady recent form: ${last5Runs} runs in the last ${last5.length} innings (avg ${last5Avg}) vs ${careerAvg} overall in this dataset.`;
      }
    } else if (last5.length > 0) {
      const sum = last5.reduce((s, r) => s + r.runs, 0);
      recentFormSummary = `Recorded ${sum} runs across ${last5.length} recent innings in the dataset (sample too small for trend comparison).`;
    }

    // Opponent splits
    const teamRows = Array.isArray(vsTeams) ? vsTeams : [];
    const qualifiedOpponents = teamRows.filter((t) => Number(t.balls) >= 12);
    const bestOpponent = qualifiedOpponents.length > 0 ? qualifiedOpponents[0] : null;
    if (bestOpponent) {
      patterns.push(
        `Most productive against ${bestOpponent.teamName}: ${bestOpponent.runs} runs in ${bestOpponent.innings} innings (Avg ${bestOpponent.average ?? 'N/A'}, SR ${bestOpponent.strikeRate}).`,
      );
    }

    if (strengths.length === 0) {
      strengths.push(`Recorded ${stats.matches} matches (${bat.runs} runs, ${bowl.wickets} wickets) in the imported dataset; sample size or thresholds did not isolate a standout outlier.`);
    }

    const deterministicSummary = `${playerName}${format ? ` (${format})` : ''} has played ${stats.matches} matches in the imported dataset (${coverage.dateRange.from} to ${coverage.dateRange.to}), scoring ${bat.runs} runs (Avg ${bat.average ?? 'N/A'}, SR ${bat.strikeRate ?? 'N/A'}) and taking ${bowl.wickets} wickets (Econ ${bowl.economy ?? 'N/A'}). ${recentFormSummary}`;

    const narration = await this.aiProvider.narrate(deterministicSummary, {
      player: playerName,
      format: format || 'All',
      matches: stats.matches,
      batting: { runs: bat.runs, innings: bat.innings, average: bat.average, strikeRate: bat.strikeRate, highestScore: bat.highestScore },
      bowling: { wickets: bowl.wickets, overs: bowl.overs, economy: bowl.economy, average: bowl.average },
      formTrend,
    });

    return {
      player: stats.player,
      format: format || 'All',
      summary: narration.text,
      providerUsed: narration.providerUsed,
      strengths,
      weaknesses,
      patterns,
      recentForm: {
        trend: formTrend,
        summary: recentFormSummary,
        innings: last5,
      },
      splits: {
        battingFirstVsChasing: stats.battingFirstVsChasing,
        battingPhases: stats.battingPhases,
        bySeason: stats.bySeason,
        byCompetition: stats.byCompetition,
        vsOpponents: teamRows.slice(0, 10),
      },
      dataCoverage: {
        dateRange: coverage.dateRange,
        matchCount: stats.matches,
        datasetTotalMatches: coverage.matchCount,
        source: coverage.source,
        limitations: coverage.limitations,
      },
    };
  }

  async analyzeUpcomingMatch(matchId: number) {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      include: {
        team1: true,
        team2: true,
        venue: { select: { name: true, city: true, country: true } },
        competition: { select: { name: true } },
      },
    });
    if (!match) {
      throw new NotFoundException(`Match ${matchId} not found`);
    }

    const [t1FmtCount, t2FmtCount] = await Promise.all([
      this.prisma.match.count({
        where: {
          deliveries: { some: {} },
          format: { equals: match.format, mode: 'insensitive' },
          OR: [{ team1Id: match.team1Id }, { team2Id: match.team1Id }],
        },
      }),
      this.prisma.match.count({
        where: {
          deliveries: { some: {} },
          format: { equals: match.format, mode: 'insensitive' },
          OR: [{ team1Id: match.team2Id }, { team2Id: match.team2Id }],
        },
      }),
    ]);

    // Use format-specific window if both teams have >= 3 matches in that format, otherwise all-formats 1-year data
    const effectiveFormat = t1FmtCount >= 3 && t2FmtCount >= 3 ? match.format : undefined;
    const venueStr = match.venue ? `${match.venue.name}${match.venue.city ? `, ${match.venue.city}` : ''}` : 'TBD';
    const fixedPrompt = `Upcoming ${match.format} match (${match.competition?.name || 'Series'}) on ${match.matchDate.toISOString().slice(0, 10)} at ${venueStr}: Who has the statistical win-edge between ${match.team1.name} and ${match.team2.name} based on the last 1 year dataset, and why? Highlight key batters, bowlers, recent 5-match form, and any head-to-head or weather context.`;

    const result = await this.compareTeamsForMatch(match.team1, match.team2, effectiveFormat, fixedPrompt);
    return {
      matchId: match.id,
      matchFormat: match.format,
      effectiveAnalysisFormat: effectiveFormat || 'All Formats',
      scheduledDate: match.matchDate.toISOString().slice(0, 10),
      venue: venueStr,
      fixedPrompt,
      ...result,
    };
  }

  async askQuestion(
    rawQuestion: string,
    context?: {
      batterId?: number;
      bowlerId?: number;
      format?: string;
      matchId?: number;
      inningsId?: number;
      overNumber?: number;
      deliveryId?: string;
      venueId?: number;
    },
  ) {
    const question = (rawQuestion || '').trim();
    if (!question) {
      return {
        intent: 'empty',
        answer: 'Please enter a cricket analytics question.',
        supportingStats: [],
        dataCoverage: await this.getDatasetCoverage(),
      };
    }

    const lower = question.toLowerCase();
    const format = context?.format || this.extractFormat(question);
    const coverage = await this.getDatasetCoverage(format);

    // 1. Compare two players: "compare X and Y" / "compare X vs Y" / "X vs Y"
    const compareMatch =
      question.match(/compare\s+(.+?)\s+(?:and|vs\.?|versus|with)\s+(.+?)(?:\s+in\s+(?:t20i?|odi|test).*)?$/i) ||
      question.match(/^(.+?)\s+(?:vs\.?|versus)\s+(.+?)(?:\s+in\s+(?:t20i?|odi|test).*)?$/i);
    if (compareMatch) {
      const p1Query = compareMatch[1].replace(/\b(in|t20i?|odi|test)\b/gi, '').trim();
      const p2Query = compareMatch[2].replace(/\b(in|t20i?|odi|test)\b/gi, '').trim();
      const [p1, p2] = await Promise.all([this.findPlayerByQuery(p1Query), this.findPlayerByQuery(p2Query)]);

      if (p1 && p2 && p1.id !== p2.id) {
        const comparison = await this.playersService.comparePlayers([p1.id, p2.id], format);
        const [a, b] = comparison.players;
        const text = `Comparison${format ? ` (${format})` : ''}: ${a.player.fullName || a.player.name} has ${a.batting.runs} runs in ${a.batting.innings} innings (Avg ${a.batting.average ?? 'N/A'}, SR ${a.batting.strikeRate}) and ${a.bowling.wickets} wickets (Econ ${a.bowling.economy || 'N/A'}), while ${b.player.fullName || b.player.name} has ${b.batting.runs} runs in ${b.batting.innings} innings (Avg ${b.batting.average ?? 'N/A'}, SR ${b.batting.strikeRate}) and ${b.bowling.wickets} wickets (Econ ${b.bowling.economy || 'N/A'}).`;
        const narration = await this.aiProvider.narrate(text, { comparison: comparison.players });

        return {
          intent: 'compare_players',
          providerUsed: narration.providerUsed,
          answer: narration.text,
          supportingStats: comparison.players.map((p) => ({
            playerId: p.player.id,
            name: p.player.fullName || p.player.name,
            matches: p.matches,
            runs: p.batting.runs,
            battingAverage: p.batting.average,
            strikeRate: p.batting.strikeRate,
            wickets: p.bowling.wickets,
            economy: p.bowling.economy,
          })),
          dataCoverage: coverage,
        };
      }
    }

    // 1b. Team vs Team / "Who will win ... Team A or Team B"
    const teamCompareMatch =
      question.match(/(?:who will win|predict|compare|head to head|h2h).*?\s([a-zA-Z\s]{2,30}?)\s+(?:or|vs\.?|versus|and)\s+([a-zA-Z\s]{2,30}?)(?:\s+in\s+(?:t20i?|odi|test).*)?[?!.\s]*$/i) ||
      question.match(/^([a-zA-Z\s]{2,30}?)\s+(?:vs\.?|versus|or)\s+([a-zA-Z\s]{2,30}?)(?:\s+in\s+(?:t20i?|odi|test).*)?[?!.\s]*$/i);
    if (teamCompareMatch) {
      const stripNoise = (s: string) =>
        s
          .replace(/\b(according to|last|year|years|month|months|recent|record|stats|data|in|t20i?|odi|test|match|matches|between|will|win)\b/gi, ' ')
          .replace(/\s+/g, ' ')
          .trim();
      const t1 = await this.findTeamByQuery(stripNoise(teamCompareMatch[1]));
      const t2 = await this.findTeamByQuery(stripNoise(teamCompareMatch[2]));
      if (t1 && t2 && t1.id !== t2.id) {
        return this.compareTeamsForMatch(t1, t2, format, question);
      }
    }

    // 2. Best death-over economy
    if (/\bdeath\b/.test(lower) && (/\beconomy\b/.test(lower) || /\bbowler\b/.test(lower) || /\bbest\b/.test(lower))) {
      const targetFormat = format || 'T20';
      const deathStartOver = targetFormat === 'ODI' ? 40 : 15; // 0-indexed: 15 = over 16+, 40 = over 41+
      const minBalls = 30;
      const formatCov = await this.getDatasetCoverage(targetFormat);

      const rows = await this.prisma.$queryRaw<
        Array<{
          playerId: number;
          name: string;
          fullName: string | null;
          matches: bigint;
          legalBalls: bigint;
          runsConceded: bigint;
          wickets: bigint;
          economy: number;
        }>
      >(Prisma.sql`
        SELECT
          p.id AS "playerId",
          p.name,
          p.full_name AS "fullName",
          COUNT(DISTINCT d.match_id) AS "matches",
          SUM(CASE WHEN d.is_legal_delivery THEN 1 ELSE 0 END) AS "legalBalls",
          SUM(d.runs_batter + d.wide_runs + d.noball_runs) AS "runsConceded",
          SUM(CASE WHEN d.is_wicket AND d.player_out_id IS NOT NULL AND LOWER(COALESCE(d.wicket_kind, '')) NOT IN ('run out', 'retired hurt', 'retired out', 'retired not out', 'obstructing the field', 'handled the ball', 'timed out') THEN 1 ELSE 0 END) AS "wickets",
          ROUND((SUM(d.runs_batter + d.wide_runs + d.noball_runs)::numeric * 6.0) / NULLIF(SUM(CASE WHEN d.is_legal_delivery THEN 1 ELSE 0 END), 0), 2)::float AS "economy"
        FROM match_deliveries d
        JOIN matches m ON m.id = d.match_id
        JOIN players p ON p.id = d.bowler_id
        WHERE LOWER(m.format) = LOWER(${targetFormat})
          AND d.over_number >= ${deathStartOver}
        GROUP BY p.id, p.name, p.full_name
        HAVING SUM(CASE WHEN d.is_legal_delivery THEN 1 ELSE 0 END) >= ${minBalls}
        ORDER BY "economy" ASC, "wickets" DESC
        LIMIT 10
      `);

      const formatted = rows.map((r) => ({
        playerId: r.playerId,
        name: r.fullName || r.name,
        matches: Number(r.matches),
        legalBalls: Number(r.legalBalls),
        overs: `${Math.floor(Number(r.legalBalls) / 6)}.${Number(r.legalBalls) % 6}`,
        runsConceded: Number(r.runsConceded),
        wickets: Number(r.wickets),
        economy: Number(r.economy),
      }));

      const top = formatted[0];
      const text = top
        ? `In ${targetFormat} death overs (overs ${deathStartOver + 1}+, minimum ${minBalls} legal balls), ${top.name} has the best economy at ${top.economy} RPO (${top.runsConceded} runs in ${top.overs} overs, ${top.wickets} wickets across ${top.matches} matches).`
        : `No bowlers met the minimum ${minBalls} legal death-over balls threshold in ${targetFormat}.`;

      return {
        intent: 'best_death_economy',
        providerUsed: 'deterministic-analytics-engine',
        answer: text,
        supportingStats: formatted,
        dataCoverage: formatCov,
      };
    }

    // 3. Best batter while chasing
    if (/\bchas(?:e|ing)\b/.test(lower)) {
      const minInnings = 5;
      const formatClause = format ? Prisma.sql`AND LOWER(m.format) = LOWER(${format})` : Prisma.empty;
      const rows = await this.prisma.$queryRaw<
        Array<{
          playerId: number;
          name: string;
          fullName: string | null;
          innings: bigint;
          runs: bigint;
          balls: bigint;
          outs: bigint;
          average: number | null;
          strikeRate: number;
        }>
      >(Prisma.sql`
        SELECT
          p.id AS "playerId",
          p.name,
          p.full_name AS "fullName",
          COUNT(*) AS "innings",
          SUM(bs.runs) AS "runs",
          SUM(bs.balls_faced) AS "balls",
          SUM(CASE WHEN bs.is_out THEN 1 ELSE 0 END) AS "outs",
          CASE WHEN SUM(CASE WHEN bs.is_out THEN 1 ELSE 0 END) > 0
            THEN ROUND(SUM(bs.runs)::numeric / SUM(CASE WHEN bs.is_out THEN 1 ELSE 0 END), 2)::float
            ELSE NULL END AS "average",
          ROUND((SUM(bs.runs)::numeric * 100.0) / NULLIF(SUM(bs.balls_faced), 0), 2)::float AS "strikeRate"
        FROM batting_scorecards bs
        JOIN match_innings mi ON mi.id = bs.innings_id
        JOIN matches m ON m.id = bs.match_id
        JOIN players p ON p.id = bs.player_id
        WHERE mi.innings_number = 2
          AND LOWER(m.format) IN ('t20', 'odi')
          ${formatClause}
        GROUP BY p.id, p.name, p.full_name
        HAVING COUNT(*) >= ${minInnings}
        ORDER BY "runs" DESC, "average" DESC NULLS LAST
        LIMIT 10
      `);

      const formatted = rows.map((r) => ({
        playerId: r.playerId,
        name: r.fullName || r.name,
        innings: Number(r.innings),
        runs: Number(r.runs),
        balls: Number(r.balls),
        outs: Number(r.outs),
        average: r.average !== null ? Number(r.average) : null,
        strikeRate: Number(r.strikeRate || 0),
      }));

      const top = formatted[0];
      const text = top
        ? `Top chasing batter${format ? ` in ${format}` : ' (limited-overs 2nd innings)'} with min ${minInnings} innings: ${top.name} with ${top.runs} runs in ${top.innings} innings (Avg ${top.average ?? 'N/A'}, SR ${top.strikeRate}).`
        : `No batters met the minimum ${minInnings} chasing innings threshold.`;

      return {
        intent: 'best_chasing_batter',
        providerUsed: 'deterministic-analytics-engine',
        answer: text,
        supportingStats: formatted,
        dataCoverage: coverage,
      };
    }

    // 4. Improving recent form
    if (/\bimprov(?:ing|ed)\b/.test(lower) || /\brecent form\b/.test(lower) || /\bhot form\b/.test(lower)) {
      const formatClause = format ? Prisma.sql`AND LOWER(m.format) = LOWER(${format})` : Prisma.empty;
      const rows = await this.prisma.$queryRaw<
        Array<{
          playerId: number;
          name: string;
          fullName: string | null;
          totalInnings: bigint;
          recent5Runs: bigint;
          recent5Avg: number;
          priorAvg: number;
          avgDelta: number;
        }>
      >(Prisma.sql`
        WITH ranked AS (
          SELECT
            bs.player_id,
            bs.runs,
            bs.is_out,
            ROW_NUMBER() OVER (PARTITION BY bs.player_id ORDER BY m.match_date DESC, m.id DESC) AS rn,
            COUNT(*) OVER (PARTITION BY bs.player_id) AS total_inn
          FROM batting_scorecards bs
          JOIN matches m ON m.id = bs.match_id
          WHERE bs.balls_faced > 0 ${formatClause}
        )
        SELECT
          p.id AS "playerId",
          p.name,
          p.full_name AS "fullName",
          MAX(r.total_inn) AS "totalInnings",
          SUM(CASE WHEN r.rn <= 5 THEN r.runs ELSE 0 END) AS "recent5Runs",
          ROUND((SUM(CASE WHEN r.rn <= 5 THEN r.runs ELSE 0 END)::numeric) / NULLIF(SUM(CASE WHEN r.rn <= 5 AND r.is_out THEN 1 ELSE 0 END), 0), 2)::float AS "recent5Avg",
          ROUND((SUM(CASE WHEN r.rn > 5 THEN r.runs ELSE 0 END)::numeric) / NULLIF(SUM(CASE WHEN r.rn > 5 AND r.is_out THEN 1 ELSE 0 END), 0), 2)::float AS "priorAvg",
          ROUND(
            (SUM(CASE WHEN r.rn <= 5 THEN r.runs ELSE 0 END)::numeric) / NULLIF(SUM(CASE WHEN r.rn <= 5 AND r.is_out THEN 1 ELSE 0 END), 0)
            -
            (SUM(CASE WHEN r.rn > 5 THEN r.runs ELSE 0 END)::numeric) / NULLIF(SUM(CASE WHEN r.rn > 5 AND r.is_out THEN 1 ELSE 0 END), 0),
          2)::float AS "avgDelta"
        FROM ranked r
        JOIN players p ON p.id = r.player_id
        WHERE r.total_inn >= 10
        GROUP BY p.id, p.name, p.full_name
        HAVING SUM(CASE WHEN r.rn <= 5 AND r.is_out THEN 1 ELSE 0 END) >= 2
           AND SUM(CASE WHEN r.rn > 5 AND r.is_out THEN 1 ELSE 0 END) >= 3
        ORDER BY "avgDelta" DESC
        LIMIT 10
      `);

      const formatted = rows.map((r) => ({
        playerId: r.playerId,
        name: r.fullName || r.name,
        totalInnings: Number(r.totalInnings),
        recent5Runs: Number(r.recent5Runs),
        recent5Avg: Number(r.recent5Avg),
        priorAvg: Number(r.priorAvg),
        avgDelta: Number(r.avgDelta),
      }));

      const top = formatted[0];
      const text = top
        ? `Biggest form surge (min 10 innings, last 5 vs prior): ${top.name} improved by +${top.avgDelta} average (${top.recent5Avg} in last 5 innings with ${top.recent5Runs} runs vs ${top.priorAvg} previously).`
        : 'No players met the minimum innings criteria for form comparison.';

      return {
        intent: 'improving_form',
        providerUsed: 'deterministic-analytics-engine',
        answer: text,
        supportingStats: formatted,
        dataCoverage: coverage,
      };
    }

    // 5. Top run scorers (optionally in last N matches)
    if (/\bmost runs\b/.test(lower) || /\btop run\b/.test(lower) || /\bhighest run\b/.test(lower) || /\bleading run\b/.test(lower)) {
      const hasLastN = /\blast\s+\d+\s+(?:(?:t20i?|odi|test)\s+)?match/i.test(question);
      const nMatches = this.extractMatchLimit(question, 10);
      const formatClause = format ? Prisma.sql`AND LOWER(m.format) = LOWER(${format})` : Prisma.empty;

      if (hasLastN) {
        const rows = await this.prisma.$queryRaw<
          Array<{
            playerId: number;
            name: string;
            fullName: string | null;
            innings: bigint;
            runs: bigint;
            balls: bigint;
            strikeRate: number;
          }>
        >(Prisma.sql`
          WITH recent_matches AS (
            SELECT id, match_date
            FROM matches m
            WHERE EXISTS (SELECT 1 FROM batting_scorecards bs WHERE bs.match_id = m.id)
              ${formatClause}
            ORDER BY m.match_date DESC, m.id DESC
            LIMIT ${nMatches}
          )
          SELECT
            p.id AS "playerId",
            p.name,
            p.full_name AS "fullName",
            COUNT(*) AS "innings",
            SUM(bs.runs) AS "runs",
            SUM(bs.balls_faced) AS "balls",
            ROUND((SUM(bs.runs)::numeric * 100.0) / NULLIF(SUM(bs.balls_faced), 0), 2)::float AS "strikeRate"
          FROM batting_scorecards bs
          JOIN recent_matches rm ON rm.id = bs.match_id
          JOIN players p ON p.id = bs.player_id
          GROUP BY p.id, p.name, p.full_name
          ORDER BY "runs" DESC
          LIMIT 10
        `);

        const formatted = rows.map((r) => ({
          playerId: r.playerId,
          name: r.fullName || r.name,
          innings: Number(r.innings),
          runs: Number(r.runs),
          balls: Number(r.balls),
          strikeRate: Number(r.strikeRate || 0),
        }));
        const top = formatted[0];
        const text = top
          ? `Across the last ${nMatches} completed${format ? ` ${format}` : ''} matches in the database, ${top.name} scored the most runs: ${top.runs} runs in ${top.innings} innings (SR ${top.strikeRate}).`
          : `No batting records found in the last ${nMatches} matches.`;

        return {
          intent: 'top_runs_recent',
          providerUsed: 'deterministic-analytics-engine',
          answer: text,
          supportingStats: formatted,
          dataCoverage: { ...coverage, matchCount: nMatches },
        };
      }

      const topBatters = (await this.playersService.getTopPerformers('runs', format, 3, 10)) as Array<{
        playerId: number;
        playerName: string;
        innings: number;
        runs: number;
        average: number | null;
        strikeRate: number | null;
      }>;
      const top = topBatters[0];
      const text = top
        ? `Top run scorer${format ? ` in ${format}` : ''}: ${top.playerName} with ${top.runs} runs in ${top.innings} innings (Avg ${top.average ?? 'N/A'}, SR ${top.strikeRate ?? 'N/A'}).`
        : 'No batting records matched the filter.';

      return {
        intent: 'top_runs_overall',
        providerUsed: 'deterministic-analytics-engine',
        answer: text,
        supportingStats: topBatters,
        dataCoverage: coverage,
      };
    }

    // 6. Player vs opponent team: "<player> against <team>" / "<player> vs <team>"
    const vsTeamMatch = question.match(/(.+?)\s+(?:against|vs\.?|versus)\s+([a-zA-Z\s]+?)(?:\s+in\s+(?:t20i?|odi|test).*)?$/i);
    if (vsTeamMatch) {
      const leftClean = vsTeamMatch[1]
        .replace(/^(?:show|what is|how did|stats for|performance of)\s+/i, '')
        .replace(/'s\s+performance$/i, '')
        .trim();
      const rightClean = vsTeamMatch[2].replace(/\b(in|t20i?|odi|test)\b/gi, '').trim();
      const [player, team] = await Promise.all([this.findPlayerByQuery(leftClean), this.findTeamByQuery(rightClean)]);

      if (player && team) {
        const formatClause = format ? Prisma.sql`AND LOWER(m.format) = LOWER(${format})` : Prisma.empty;
        const rows = await this.prisma.$queryRaw<
          Array<{
            innings: bigint;
            runs: bigint;
            balls: bigint;
            outs: bigint;
            fours: bigint;
            sixes: bigint;
            highestScore: number;
          }>
        >(Prisma.sql`
          SELECT
            COUNT(*) AS "innings",
            COALESCE(SUM(bs.runs), 0) AS "runs",
            COALESCE(SUM(bs.balls_faced), 0) AS "balls",
            COALESCE(SUM(CASE WHEN bs.is_out THEN 1 ELSE 0 END), 0) AS "outs",
            COALESCE(SUM(bs.fours), 0) AS "fours",
            COALESCE(SUM(bs.sixes), 0) AS "sixes",
            COALESCE(MAX(bs.runs), 0) AS "highestScore"
          FROM batting_scorecards bs
          JOIN match_innings mi ON mi.id = bs.innings_id
          JOIN matches m ON m.id = bs.match_id
          WHERE bs.player_id = ${player.id}
            AND mi.bowling_team_id = ${team.id}
            ${formatClause}
        `);
        const r = rows[0];
        const innings = Number(r?.innings || 0);
        const runs = Number(r?.runs || 0);
        const balls = Number(r?.balls || 0);
        const outs = Number(r?.outs || 0);
        const avg = outs > 0 ? Number((runs / outs).toFixed(2)) : null;
        const sr = balls > 0 ? Number(((runs / balls) * 100).toFixed(2)) : 0;

        const pName = player.fullName || player.name;
        const text =
          innings > 0
            ? `${pName} against ${team.name}${format ? ` (${format})` : ''}: ${runs} runs in ${innings} innings off ${balls} balls (Avg ${avg ?? 'N/A'}, SR ${sr}, HS ${r.highestScore}).`
            : `No batting innings found for ${pName} against ${team.name}${format ? ` in ${format}` : ''} in the imported dataset.`;

        return {
          intent: 'player_vs_team',
          providerUsed: 'deterministic-analytics-engine',
          answer: text,
          supportingStats: [
            {
              playerId: player.id,
              player: pName,
              opponent: team.name,
              innings,
              runs,
              balls,
              outs,
              average: avg,
              strikeRate: sr,
              highestScore: Number(r?.highestScore || 0),
            },
          ],
          dataCoverage: coverage,
        };
      }
    }

    // 7. Single-player insight lookup (e.g., "Analyze Virat Kohli", "How is L Wolvaardt performing?")
    const candidateName = question
      .replace(/^(?:analyze|analyse|show|tell me about|how is|stats for|report for|form of|strengths of)\s+/i, '')
      .replace(/\b(in|t20i?|odi|test|recent form|stats|strengths|weaknesses|performance)\b/gi, '')
      .trim();
    const matchedPlayer = await this.findPlayerByQuery(candidateName);
    if (matchedPlayer) {
      const analysis = await this.analyzePlayer(matchedPlayer.id, format);
      return {
        intent: 'player_report',
        providerUsed: analysis.providerUsed,
        answer: analysis.summary,
        supportingStats: [
          {
            playerId: analysis.player.id,
            name: analysis.player.fullName || analysis.player.name,
            matches: analysis.dataCoverage.matchCount,
            strengths: analysis.strengths,
            weaknesses: analysis.weaknesses,
            recentForm: analysis.recentForm.summary,
          },
        ],
        dataCoverage: analysis.dataCoverage,
      };
    }

    // 7b. Grounded Venue & Pitch-Tendency Analytics
    const venueReply = await this.tryHandleVenueQuestion(question, format, coverage);
    if (venueReply) {
      return venueReply;
    }

    // 7c. Grounded Player vs Player Matchup Analytics
    const pvpReply = await this.tryHandlePvpQuestion(question, format, coverage, context);
    if (pvpReply) {
      return pvpReply;
    }

    // 7c-2. Grounded Bowling Intelligence Queries
    const bowlingReply = await this.tryHandleBowlingQuestion(question, format, coverage, context);
    if (bowlingReply) {
      return bowlingReply;
    }

    // 7c-3. Grounded Batting Intelligence Queries
    const battingReply = await this.tryHandleBattingQuestion(question, format, coverage, context);
    if (battingReply) {
      return battingReply;
    }

    // 7c-4. Grounded Ball-by-Ball Delivery Intelligence
    const bbbReply = await this.tryHandleBallByBallQuestion(question, coverage, context);
    if (bbbReply) {
      return bbbReply;
    }

    // 7c-5. Grounded Weather & Pitch Intelligence
    const weatherReply = await this.tryHandleWeatherOrPitchQuestion(question, coverage, context);
    if (weatherReply) {
      return weatherReply;
    }

    // 7d. General "best player" / "top player" query grounded in dataset leaders
    const ql = question.toLowerCase();
    if (ql.includes('best player') || ql.includes('top player') || ql.includes('best batter') || ql.includes('best bowler')) {
      const ov = await this.analyticsService.getDashboardOverview();
      const topBat = ov.topRunScorers?.[0];
      const topBowl = ov.topWicketTakers?.[0];
      if (topBat || topBowl) {
        const deterministic = `In the imported Cricsheet dataset (${coverage.dateRange.from} to ${coverage.dateRange.to}, ${coverage.matchCount} matches): leading run scorer is ${topBat?.playerName ?? 'N/A'} (${topBat?.runs ?? 0} runs in ${topBat?.innings ?? 0} innings) and leading wicket-taker is ${topBowl?.playerName ?? 'N/A'} (${topBowl?.wickets ?? 0} wickets in ${topBowl?.innings ?? 0} innings). Note: This reflects only imported matches, not all-time worldwide career rankings.`;
        const narrated = await this.aiProvider.narrate(deterministic, { topBatter: topBat, topBowler: topBowl }, question);
        return {
          intent: 'dataset_top_players',
          providerUsed: narrated.providerUsed,
          answer: narrated.text,
          supportingStats: [topBat, topBowl].filter(Boolean),
          dataCoverage: coverage,
        };
      }
    }

    // 8. Honest unsupported / ambiguous fallback
    return {
      intent: 'unsupported_or_ambiguous',
      providerUsed: 'deterministic-analytics-engine',
      answer:
        'Could not map your question to a verified player, team, or supported analytics query without guessing. Try asking about top run scorers in the last N matches, player comparisons ("Compare X and Y in T20"), death-over economy, chasing batters, improving recent form, or a specific player name.',
      supportingStats: [],
      dataCoverage: coverage,
    };
  }

  private async findPlayersInQuestion(question: string) {
    const cleaned = question
      .replace(/\?/g, ' ')
      .replace(/\b(how many runs did|score|against|vs|versus|which bowler has|dismissed|most often|in the imported dataset|compare|in t20|in odi|in test|what is the strike rate of|how does|change in death overs)\b/gi, '|');
    const parts = cleaned
      .split(/\||,|\band\b/i)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    const found: Array<{ id: number; name: string; fullName: string | null }> = [];
    const seen = new Set<number>();
    for (const part of parts) {
      const p = await this.findPlayerByQuery(part);
      if (p && !seen.has(p.id)) {
        seen.add(p.id);
        found.push(p);
      }
    }
    return found;
  }

  private async tryHandleWeatherOrPitchQuestion(
    question: string,
    coverage: DataCoverage,
    context?: { matchId?: number; venueId?: number },
  ) {
    const q = question.toLowerCase();
    const mentionsWeatherOrPitch = /\b(weather|rain|rainfall|temperature|humidity|wind|forecast|pitch|conditions)\b/.test(q);
    if (!mentionsWeatherOrPitch) return null;

    if (context?.matchId && /\bpitch\b/.test(q)) {
      const pitch = await this.weatherService.getMatchPitchIntelligence(context.matchId);
      const vRep = pitch.verifiedPitchReports[0];
      const tend = pitch.historicalVenueTendencies;
      const reportLine = vRep
        ? `Verified pitch report (${vRep.publisher ?? 'Source'}, ${vRep.reportDate.toISOString().slice(0, 10)}): Type ${vRep.pitchType ?? 'N/A'}, ${vRep.surfaceDescription ?? ''}`
        : 'No verified pitch report is available for this match (weather data cannot infer grass, soil, cracks, or moisture).';
      const tendLine = tend
        ? `Historical venue scoring pattern at ${pitch.venue?.name ?? 'venue'}: Avg 1st inn ${tend.avgFirstInningsScore ?? 'N/A'}, Avg 2nd inn ${tend.avgSecondInningsScore ?? 'N/A'}, Bat-first win ${tend.battingFirstWinPct ?? 'N/A'}%.`
        : '';
      return {
        intent: 'match_pitch_intelligence',
        providerUsed: 'deterministic-analytics-engine',
        answer: `${reportLine} ${tendLine}`.trim(),
        supportingStats: [pitch],
        dataCoverage: coverage,
      };
    }

    if (context?.matchId) {
      const mw = await this.weatherService.getMatchWeather(context.matchId);
      if (!mw.available || !mw.weather) {
        return {
          intent: 'match_weather_unavailable',
          providerUsed: 'deterministic-analytics-engine',
          answer: `${mw.message} (Venue: ${mw.venue?.name ?? 'Unknown'}, Match date: ${mw.matchDate}).`,
          supportingStats: [],
          dataCoverage: coverage,
        };
      }
      const w = mw.weather;
      const label = w.dataType === 'forecast' ? 'Open-Meteo Forecast' : 'Open-Meteo ERA5 Historical Reanalysis (modelled, not stadium sensor)';
      return {
        intent: 'match_weather_conditions',
        providerUsed: 'deterministic-analytics-engine',
        answer: `Weather for ${mw.teams} at ${mw.venue?.name ?? 'venue'} on ${mw.matchDate} (${label}, retrieved ${w.retrievedAt.toISOString().slice(0, 16)}Z): Avg Temp ${w.temperatureC ?? 'N/A'}°C, Humidity ${w.relativeHumidityPct ?? 'N/A'}%, Precipitation ${w.precipitationMm ?? 0} mm, Wind ${w.windSpeedKmh ?? 'N/A'} km/h.`,
        supportingStats: [mw.weather, mw.indicators],
        dataCoverage: coverage,
      };
    }

    if (context?.venueId) {
      if (/\bpitch|scoring\b/.test(q)) {
        const vp = await this.weatherService.getVenuePitchIntelligence(context.venueId);
        const tend = vp.historicalVenueTendencies;
        return {
          intent: 'venue_pitch_intelligence',
          providerUsed: 'deterministic-analytics-engine',
          answer: `Historical venue scoring pattern at ${vp.venue.name}: Avg 1st inn ${tend.avgFirstInningsScore ?? 'N/A'}, Avg 2nd inn ${tend.avgSecondInningsScore ?? 'N/A'}, Bat-first win ${tend.battingFirstWinPct ?? 'N/A'}%, Chasing win ${tend.chasingWinPct ?? 'N/A'}%. Verified pitch reports stored: ${vp.verifiedPitchReports.length}.`,
          supportingStats: [vp],
          dataCoverage: coverage,
        };
      }
      const vh = await this.weatherService.getVenueWeatherHistory(context.venueId);
      return {
        intent: 'venue_weather_history',
        providerUsed: 'deterministic-analytics-engine',
        answer: `Historical weather at ${vh.venue.name} (${vh.summary.totalRecords} matches, Open-Meteo ERA5 reanalysis): Avg Temp ${vh.summary.avgTempC ?? 'N/A'}°C, Avg Humidity ${vh.summary.avgHumidityPct ?? 'N/A'}%, Total Precip ${vh.summary.totalPrecipitationMm ?? 0} mm, Rainy matches (>=1mm): ${vh.summary.rainyMatches}.`,
        supportingStats: [vh.summary],
        dataCoverage: coverage,
      };
    }

    if (/\bforecast|upcoming\b/.test(q)) {
      const up = await this.weatherService.getUpcomingForecasts();
      const withForecast = up.data.filter((d) => d.forecastAvailable);
      return {
        intent: 'upcoming_weather_forecasts',
        providerUsed: 'deterministic-analytics-engine',
        answer: `Upcoming match forecasts: ${withForecast.length} of ${up.count} upcoming fixtures currently have Open-Meteo forecasts within the 16-day horizon.`,
        supportingStats: up.data.slice(0, 8),
        dataCoverage: coverage,
      };
    }

    return null;
  }

  private async tryHandleBallByBallQuestion(
    question: string,
    coverage: DataCoverage,
    context?: {
      matchId?: number;
      inningsId?: number;
      overNumber?: number;
      deliveryId?: string;
      venueId?: number;
    },
  ) {
    if (!context?.matchId || !context?.inningsId) return null;
    const q = question.toLowerCase();
    const { matchId, inningsId } = context;

    if (context.deliveryId && /\b(dismissal|delivery|ball|explain)\b/.test(q)) {
      const d = await this.ballByBallService.getSingleDelivery(matchId, inningsId, context.deliveryId);
      const wicketText = d.wicket
        ? `Wicket: ${d.wicket.playerOutName} ${d.wicket.kind}${d.wicket.fielderName !== 'Not available in source' ? ` (fielder: ${d.wicket.fielderName})` : ''} off ${d.bowler.name}.`
        : 'No wicket fell on this delivery.';
      return {
        intent: 'ball_by_ball_delivery_detail',
        providerUsed: 'deterministic-analytics-engine',
        answer: `Ball ${d.overBallNotation} (${d.battingTeam} vs ${d.bowlingTeam}): ${d.bowler.name} to ${d.batter.name} — ${d.runsTotal} run(s) (${d.runsBatter} batter, ${d.runsExtras} extras). Score: ${d.scoreText}. ${wicketText}`,
        supportingStats: [d],
        dataCoverage: coverage,
      };
    }

    if (context.overNumber && /\bover\b/.test(q)) {
      const ov = await this.ballByBallService.getOverDeliveries(matchId, inningsId, context.overNumber);
      const seq = ov.data.map((d) => `${d.overBallNotation}: ${d.runsTotal}${d.isWicket ? 'W' : ''}`).join(', ');
      return {
        intent: 'ball_by_ball_over_summary',
        providerUsed: 'deterministic-analytics-engine',
        answer: `Over ${context.overNumber} (${ov.battingTeam}): ${ov.overSummary.runs} runs, ${ov.overSummary.wickets} wicket(s), ${ov.overSummary.extras} extras across ${ov.overSummary.legalBalls} legal balls. Sequence: ${seq}.`,
        supportingStats: ov.data,
        dataCoverage: coverage,
      };
    }

    if (/\bwicket|wickets|dismissal\b/.test(q)) {
      const wkts = await this.ballByBallService.getDeliveries(matchId, inningsId, {
        wicketsOnly: 'true',
        page: 1,
        limit: 20,
      });
      const list = wkts.data
        .map((d) => `${d.overBallNotation} (${d.scoreText}): ${d.wicket?.playerOutName ?? d.batter.name} ${d.wicket?.kind ?? 'out'} b ${d.bowler.name}`)
        .join('; ');
      return {
        intent: 'ball_by_ball_wickets',
        providerUsed: 'deterministic-analytics-engine',
        answer:
          wkts.data.length > 0
            ? `${wkts.data.length} wicket(s) fell in this innings (${wkts.battingTeam}): ${list}.`
            : `No wickets fell in this innings (${wkts.battingTeam}).`,
        supportingStats: wkts.data,
        dataCoverage: coverage,
      };
    }

    if (/\bdot\b/.test(q)) {
      const dots = await this.prisma.$queryRaw<Array<{ bowlerName: string; dotBalls: bigint }>>(Prisma.sql`
        SELECT COALESCE(p.full_name, p.name) AS "bowlerName", COUNT(*) AS "dotBalls"
        FROM match_deliveries d
        JOIN players p ON p.id = d.bowler_id
        WHERE d.match_id = ${matchId} AND d.innings_id = ${inningsId} AND d.is_legal_delivery = true AND d.runs_total = 0
        GROUP BY p.id, p.name, p.full_name
        ORDER BY "dotBalls" DESC
        LIMIT 5
      `);
      const top = dots[0];
      return {
        intent: 'ball_by_ball_dot_balls',
        providerUsed: 'deterministic-analytics-engine',
        answer: top
          ? `${top.bowlerName} bowled the most dot balls in this innings (${Number(top.dotBalls)} legal dot balls).`
          : 'No legal dot balls recorded in this innings.',
        supportingStats: dots.map((r) => ({ bowlerName: r.bowlerName, dotBalls: Number(r.dotBalls) })),
        dataCoverage: coverage,
      };
    }

    const summary = await this.ballByBallService.getInningsSummary(matchId, inningsId);
    return {
      intent: 'ball_by_ball_innings_summary',
      providerUsed: 'deterministic-analytics-engine',
      answer: `${summary.battingTeam} scored ${summary.totalRuns}/${summary.totalWickets} in ${summary.oversBowled} overs (RR ${summary.runRate}). Boundaries: ${summary.totalBoundaries} (${summary.fours} fours, ${summary.sixes} sixes). Extras: ${summary.extras.total} (w ${summary.extras.wides}, nb ${summary.extras.noballs}, b ${summary.extras.byes}, lb ${summary.extras.legbyes}, pen ${summary.extras.penalty}).`,
      supportingStats: summary.wicketTimeline,
      dataCoverage: coverage,
    };
  }

  private async tryHandleBattingQuestion(
    question: string,
    format: string | undefined,
    coverage: DataCoverage,
    context?: { batterId?: number; bowlerId?: number; format?: string },
  ) {
    const q = question.toLowerCase();
    const mentionsBatting = /\b(batter|batters|batting|runs|average|strike rate|hundred|hundreds|century|centuries|fifties|powerplay|death|venue|venues|recent)\b/.test(q);
    if (!mentionsBatting) return null;

    const scopeNote = `Dataset: ${coverage.dateRange.from ?? 'N/A'} to ${coverage.dateRange.to ?? 'N/A'} (${coverage.matchCount} matches, format: ${format || 'ALL'}).`;

    if (/\b(most|top|highest|leading)\b.*\bruns?\b/.test(q)) {
      const res = await this.battingService.getRankingsList({ format, metric: 'runs', minBalls: 1, minInnings: 1, limit: 10 });
      const top = res.items[0];
      const deterministic = top
        ? `Top run scorer${format ? ` in ${format}` : ''}: ${top.playerName} with ${top.runs} runs in ${top.innings} innings (average ${top.average ?? 'N/A'}, strike rate ${top.strikeRate ?? 'N/A'}, highest ${top.highestScoreDisplay}). ${scopeNote}`
        : `No batting records matched. ${scopeNote}`;
      return {
        intent: 'batting_most_runs',
        providerUsed: 'deterministic-analytics-engine',
        answer: deterministic,
        supportingStats: res.items,
        dataCoverage: coverage,
      };
    }

    if (/\bbest\b.*\baverage\b/.test(q)) {
      const minBalls = format?.toUpperCase() === 'TEST' ? 120 : 60;
      const res = await this.battingService.getRankingsList({ format, metric: 'average', minBalls, minInnings: 5, limit: 10 });
      const top = res.items[0];
      const deterministic = top
        ? `Best batting average${format ? ` in ${format}` : ''} (min 5 innings, ${minBalls} balls): ${top.playerName} averaging ${top.average} (${top.runs} runs in ${top.innings} innings, SR ${top.strikeRate ?? 'N/A'}). ${scopeNote}`
        : `No batters met the qualification threshold. ${scopeNote}`;
      return {
        intent: 'batting_best_average',
        providerUsed: 'deterministic-analytics-engine',
        answer: deterministic,
        supportingStats: res.items,
        dataCoverage: coverage,
      };
    }

    if (/\b(best|highest)\b.*\bstrike rate\b/.test(q)) {
      const minBalls = format?.toUpperCase() === 'TEST' ? 120 : 60;
      const res = await this.battingService.getRankingsList({ format, metric: 'strikeRate', minBalls, minInnings: 5, limit: 10 });
      const top = res.items[0];
      const deterministic = top
        ? `Highest batting strike rate${format ? ` in ${format}` : ''} (min 5 innings, ${minBalls} balls): ${top.playerName} at ${top.strikeRate} (${top.runs} runs off ${top.ballsFaced} balls, avg ${top.average ?? 'N/A'}). ${scopeNote}`
        : `No batters met the qualification threshold. ${scopeNote}`;
      return {
        intent: 'batting_best_strike_rate',
        providerUsed: 'deterministic-analytics-engine',
        answer: deterministic,
        supportingStats: res.items,
        dataCoverage: coverage,
      };
    }

    if (/\bdeath\b/.test(q) && /\bbatter|batting\b/.test(q)) {
      const res = await this.battingService.getLeaderboard({ format, phase: 'death', minBalls: 25, minInnings: 2, page: 1, limit: 10 });
      const top = res.data[0];
      const deterministic = top
        ? `Best death-over batter${format ? ` in ${format}` : ''} (min 25 balls, 2 innings): ${top.playerName} with ${top.runs} runs off ${top.ballsFaced} balls (SR ${top.strikeRate ?? 'N/A'}). ${scopeNote}`
        : `No batters met the death-over qualification threshold. ${scopeNote}`;
      return {
        intent: 'batting_best_death',
        providerUsed: 'deterministic-analytics-engine',
        answer: deterministic,
        supportingStats: res.data,
        dataCoverage: coverage,
      };
    }

    if (context?.batterId && /\b(recent|form|last)\b/.test(q)) {
      const profile = await this.battingService.getBatterProfile(context.batterId, format);
      const name = profile.player.fullName || profile.player.name;
      const recent = profile.recentMatches.slice(0, 5);
      const runs = recent.reduce((s, m) => s + m.runs, 0);
      const balls = recent.reduce((s, m) => s + m.ballsFaced, 0);
      const deterministic = `${name} in last ${recent.length} innings${format ? ` (${format})` : ''}: ${runs} runs off ${balls} balls. Dataset totals: ${profile.careerSummary.runs} runs in ${profile.careerSummary.innings} innings (avg ${profile.careerSummary.average ?? 'N/A'}, SR ${profile.careerSummary.strikeRate ?? 'N/A'}). ${scopeNote}`;
      return {
        intent: 'batting_recent_form',
        providerUsed: 'deterministic-analytics-engine',
        answer: deterministic,
        supportingStats: recent,
        dataCoverage: coverage,
      };
    }

    if (/\bvenue|venues\b/.test(q) && /\bbatting\b/.test(q)) {
      const formatClause = format ? Prisma.sql`AND LOWER(m.format) = LOWER(${format})` : Prisma.empty;
      const rows = await this.prisma.$queryRaw<
        Array<{ venueName: string; matches: bigint; totalRuns: bigint; avgRunsPerInnings: number }>
      >(Prisma.sql`
        SELECT v.name AS "venueName", COUNT(DISTINCT mi.match_id) AS "matches", SUM(mi.total_runs) AS "totalRuns", ROUND(AVG(mi.total_runs)::numeric, 2)::float AS "avgRunsPerInnings"
        FROM match_innings mi
        JOIN matches m ON m.id = mi.match_id
        JOIN venues v ON v.id = m.venue_id
        WHERE 1=1 ${formatClause}
        GROUP BY v.id, v.name
        HAVING COUNT(DISTINCT mi.match_id) >= 5
        ORDER BY "avgRunsPerInnings" DESC
        LIMIT 8
      `);
      const top = rows[0];
      const deterministic = top
        ? `Strongest historical batting venue${format ? ` (${format})` : ''} (min 5 matches): ${top.venueName} averaging ${top.avgRunsPerInnings} runs per innings across ${Number(top.matches)} matches. ${scopeNote}`
        : `No venues met the minimum 5-match threshold. ${scopeNote}`;
      return {
        intent: 'batting_top_venues',
        providerUsed: 'deterministic-analytics-engine',
        answer: deterministic,
        supportingStats: rows.map((r) => ({ ...r, matches: Number(r.matches), totalRuns: Number(r.totalRuns) })),
        dataCoverage: coverage,
      };
    }

    return null;
  }

  private async tryHandleBowlingQuestion(
    question: string,
    format: string | undefined,
    coverage: DataCoverage,
    context?: { batterId?: number; bowlerId?: number; format?: string },
  ) {
    const q = question.toLowerCase();
    const mentionsBowling = /\b(bowler|bowlers|bowling|wicket|wickets|economy|maiden|maidens|powerplay|middle[- ]over)\b/.test(q);
    if (!mentionsBowling) return null;

    const scopeNote = `Dataset: ${coverage.dateRange.from ?? 'N/A'} to ${coverage.dateRange.to ?? 'N/A'} (${coverage.matchCount} matches, format: ${format || 'ALL'}).`;

    // A. Top wicket-taking bowlers
    if (/\b(top|most|highest|leading)\b.*\bwicket/.test(q)) {
      const res = await this.bowlingService.getRankingsList({ format, metric: 'wickets', minLegalBalls: 12, minInnings: 1, limit: 10 });
      const top = res.items[0];
      const deterministic = top
        ? `Top wicket-taking bowler${format ? ` in ${format}` : ''}: ${top.playerName} with ${top.wickets} wickets in ${top.innings} innings (${top.overs} overs, economy ${top.economy ?? 'N/A'}, average ${top.average ?? 'N/A'}). ${scopeNote}`
        : `No bowling records matched the criteria. ${scopeNote}`;
      const narrated = await this.aiProvider.narrate(deterministic, { leaders: res.items.slice(0, 5) }, question);
      return {
        intent: 'bowling_top_wickets',
        providerUsed: narrated.providerUsed,
        answer: narrated.text,
        supportingStats: res.items,
        dataCoverage: coverage,
      };
    }

    // B. Best economy in format or phase
    if (/\bbest\b.*\beconomy\b|\beconomical\b/.test(q)) {
      const phase = /\bpowerplay\b/.test(q) ? 'powerplay' : /\bmiddle\b/.test(q) ? 'middle' : undefined;
      if (phase) {
        const res = await this.bowlingService.getLeaderboard({ format, phase, minBalls: 30, minInnings: 2, sortBy: 'economy', sortOrder: 'asc', limit: 10 });
        const top = res.data[0];
        const deterministic = top
          ? `Best ${phase} economy${format ? ` in ${format}` : ''} (min 30 legal balls, 2 innings): ${top.playerName} at ${top.economy} RPO (${top.runsConceded} runs in ${top.overs} overs, ${top.wickets} wickets). ${scopeNote}`
          : `No bowlers met the minimum 30 legal balls in ${phase}. ${scopeNote}`;
        return {
          intent: `bowling_best_${phase}_economy`,
          providerUsed: 'deterministic-analytics-engine',
          answer: deterministic,
          supportingStats: res.data,
          dataCoverage: coverage,
        };
      }

      const minBalls = format?.toUpperCase() === 'TEST' ? 120 : 60;
      const res = await this.bowlingService.getRankingsList({ format, metric: 'economy', minLegalBalls: minBalls, minInnings: 3, limit: 10 });
      const top = res.items[0];
      const deterministic = top
        ? `Best bowling economy${format ? ` in ${format}` : ''} (min ${minBalls} legal balls, 3 innings): ${top.playerName} at ${top.economy} RPO (${top.runsConceded} runs in ${top.overs} overs, ${top.wickets} wickets). ${scopeNote}`
        : `No bowlers met the minimum ${minBalls} legal balls threshold. ${scopeNote}`;
      const narrated = await this.aiProvider.narrate(deterministic, { leaders: res.items.slice(0, 5) }, question);
      return {
        intent: 'bowling_best_economy',
        providerUsed: narrated.providerUsed,
        answer: narrated.text,
        supportingStats: res.items,
        dataCoverage: coverage,
      };
    }

    // C. Contextual bowler recent form or opponent record
    if (context?.bowlerId && /\b(recent|form|last)\b/.test(q)) {
      const profile = await this.bowlingService.getBowlerProfile(context.bowlerId, format);
      const name = profile.player.fullName || profile.player.name;
      const recent = profile.recentMatches.slice(0, 5);
      const wkts = recent.reduce((s, m) => s + m.wickets, 0);
      const runs = recent.reduce((s, m) => s + m.runsConceded, 0);
      const deterministic = `${name} in last ${recent.length} bowling innings${format ? ` (${format})` : ''}: ${wkts} wickets for ${runs} runs. Dataset totals: ${profile.careerSummary.wickets} wickets in ${profile.careerSummary.innings} innings (economy ${profile.careerSummary.economy ?? 'N/A'}). ${scopeNote}`;
      return {
        intent: 'bowling_recent_form',
        providerUsed: 'deterministic-analytics-engine',
        answer: deterministic,
        supportingStats: recent,
        dataCoverage: coverage,
      };
    }

    if (context?.bowlerId && /\b(opponent|against)\b/.test(q)) {
      const oppRes = await this.bowlingService.getBowlerOpponents(context.bowlerId, format);
      const top = oppRes.opponents[0];
      const deterministic = top
        ? `Top opponent record${format ? ` (${format})` : ''}: vs ${top.opponentName} — ${top.wickets} wickets in ${top.innings} innings (${top.overs} overs, ${top.runsConceded} runs, economy ${top.economy ?? 'N/A'}, best ${top.bestBowling}). ${scopeNote}`
        : `No opponent bowling records found. ${scopeNote}`;
      return {
        intent: 'bowling_opponent_record',
        providerUsed: 'deterministic-analytics-engine',
        answer: deterministic,
        supportingStats: oppRes.opponents.slice(0, 8),
        dataCoverage: coverage,
      };
    }

    return null;
  }

  private async tryHandlePvpQuestion(
    question: string,
    format: string | undefined,
    coverage: DataCoverage,
    context?: { batterId?: number; bowlerId?: number; format?: string },
  ) {
    const q = question.toLowerCase();

    // 0. If PvP page passed selected batterId & bowlerId and user asks a contextual comparison ("which is best player", "who is better", etc.)
    const isContextualCompare =
      Boolean(context?.batterId && context?.bowlerId) &&
      (q.includes('best') ||
        q.includes('better') ||
        q.includes('who wins') ||
        q.includes('edge') ||
        q.includes('compare') ||
        q.includes('matchup') ||
        q.includes('between'));

    if (isContextualCompare && context?.batterId && context?.bowlerId) {
      const [pvp, batStats, bowlStats] = await Promise.all([
        this.analyticsService.getPlayerVsPlayer(context.batterId, context.bowlerId, format),
        this.playersService.getStatistics(context.batterId, format),
        this.playersService.getStatistics(context.bowlerId, format),
      ]);
      const h2hLine =
        pvp.hasEncounters && pvp.summary
          ? `Direct head-to-head (${pvp.sampleSize.matchesCount} matches): ${pvp.batter.name} scored ${pvp.summary.runsScored} runs off ${pvp.summary.ballsFaced} balls (SR ${pvp.summary.strikeRate ?? 'N/A'}) with ${pvp.summary.dismissals} dismissal(s).`
          : `No direct ball-by-ball encounters were recorded between ${pvp.batter.name} and ${pvp.bowler.name} in the imported ${format || 'all-format'} dataset (${coverage.dateRange.from} to ${coverage.dateRange.to}).`;

      const b1Summary = `${pvp.batter.name}: ${batStats.batting.runs} runs in ${batStats.batting.innings} innings (Avg ${batStats.batting.average ?? 'N/A'}, SR ${batStats.batting.strikeRate ?? 'N/A'})`;
      const b2Summary = `${pvp.bowler.name}: ${bowlStats.bowling.wickets} wickets in ${bowlStats.bowling.innings} innings (Econ ${bowlStats.bowling.economy ?? 'N/A'}, Avg ${bowlStats.bowling.average ?? 'N/A'})`;
      const deterministic = `${h2hLine} Dataset form (${coverage.dateRange.from} to ${coverage.dateRange.to}): ${b1Summary}; ${b2Summary}. Because they play different primary roles (batter vs specialist bowler), compare them via direct head-to-head and role-specific impact rather than a single combined score.`;
      const narrated = await this.aiProvider.narrate(
        deterministic,
        {
          headToHead: pvp.hasEncounters ? pvp.summary : null,
          batterDatasetStats: batStats.batting,
          bowlerDatasetStats: bowlStats.bowling,
        },
        question,
      );
      return {
        intent: 'pvp_contextual_compare',
        providerUsed: narrated.providerUsed,
        answer: narrated.text,
        supportingStats: [
          { player: pvp.batter.name, role: 'Batter', runs: batStats.batting.runs, average: batStats.batting.average, strikeRate: batStats.batting.strikeRate },
          { player: pvp.bowler.name, role: 'Bowler', wickets: bowlStats.bowling.wickets, economy: bowlStats.bowling.economy, average: bowlStats.bowling.average },
        ],
        dataCoverage: coverage,
      };
    }

    const isPvpCue =
      q.includes('against') ||
      q.includes(' vs ') ||
      q.includes('dismissed') ||
      q.includes('matchup') ||
      q.includes('strike rate') ||
      q.includes('death overs') ||
      q.includes('how many runs');
    if (!isPvpCue) return null;

    const matchedPlayers = await this.findPlayersInQuestion(question);
    if (matchedPlayers.length === 0) return null;

    // 1. "Which bowler has dismissed <batter> most often?"
    if (matchedPlayers.length === 1 && (q.includes('dismiss') || q.includes('most often') || q.includes('bowler'))) {
      const batter = matchedPlayers[0];
      const rank = await this.analyticsService.getPlayerVsPlayerRankings({
        batterId: batter.id,
        format,
        minBalls: 6,
        metric: 'mostDismissals',
        limit: 5,
      });
      if (rank.rankings.length > 0) {
        const top = rank.rankings[0];
        const deterministic = `In imported ${format || 'all-format'} records (${coverage.dateRange.from} to ${coverage.dateRange.to}, min 6 balls), ${top.bowler_name} has dismissed ${batter.fullName || batter.name} ${top.dismissals} time(s) across ${top.matches} match(es) (${top.balls} balls, ${top.runs} runs, SR ${top.strike_rate ?? 'N/A'}). ${rank.disclaimer}`;
        const narrated = await this.aiProvider.narrate(deterministic, { rankings: rank.rankings }, question);
        return {
          intent: 'pvp_most_dismissed_by',
          providerUsed: narrated.providerUsed,
          answer: narrated.text,
          supportingStats: rank.rankings,
          dataCoverage: coverage,
        };
      }
    }

    // 2. Compare 1 batter vs 2 bowlers (when 3 players mentioned)
    if (matchedPlayers.length >= 3) {
      const [batter, bw1, bw2] = matchedPlayers;
      const cmp = await this.analyticsService.comparePlayerVsPlayer({
        batterId: batter.id,
        bowlerIds: [bw1.id, bw2.id],
        format,
      });
      const rows = cmp.comparisons.map((c) => ({
        batter: c.batter.name,
        bowler: c.bowler.name,
        matches: c.sampleSize.matchesCount,
        balls: c.summary?.ballsFaced ?? 0,
        runs: c.summary?.runsScored ?? 0,
        dismissals: c.summary?.dismissals ?? 0,
        strikeRate: c.summary?.strikeRate ?? null,
      }));
      const deterministic = `${batter.fullName || batter.name} in ${format || 'all formats'} (${coverage.dateRange.from} to ${coverage.dateRange.to}): vs ${bw1.name} -> ${rows[0].runs} runs off ${rows[0].balls} balls (${rows[0].dismissals} dismissals, SR ${rows[0].strikeRate ?? 'N/A'}); vs ${bw2.name} -> ${rows[1].runs} runs off ${rows[1].balls} balls (${rows[1].dismissals} dismissals, SR ${rows[1].strikeRate ?? 'N/A'}).`;
      const narrated = await this.aiProvider.narrate(deterministic, { comparisons: rows }, question);
      return {
        intent: 'pvp_compare',
        providerUsed: narrated.providerUsed,
        answer: narrated.text,
        supportingStats: rows,
        dataCoverage: coverage,
      };
    }

    // 3. Direct 1v1 batter vs bowler matchup (try both orders and pick whichever has deliveries)
    if (matchedPlayers.length >= 2) {
      const [p1, p2] = matchedPlayers;
      let res = await this.analyticsService.getPlayerVsPlayer(p1.id, p2.id, format);
      if (!res.hasEncounters) {
        const swapped = await this.analyticsService.getPlayerVsPlayer(p2.id, p1.id, format);
        if (swapped.hasEncounters) res = swapped;
      }
      if (!res.hasEncounters || !res.summary) {
        return {
          intent: 'pvp_no_encounters',
          providerUsed: 'deterministic-analytics-engine',
          answer: `No ball-by-ball encounters were found between ${p1.name} and ${p2.name} in the imported ${format || 'all-format'} dataset (${coverage.dateRange.from} to ${coverage.dateRange.to}).`,
          supportingStats: [],
          dataCoverage: coverage,
        };
      }
      const s = res.summary;
      const row = {
        batter: res.batter.fullName || res.batter.name,
        bowler: res.bowler.fullName || res.bowler.name,
        matches: res.sampleSize.matchesCount,
        ballsFaced: s.ballsFaced,
        runsScored: s.runsScored,
        strikeRate: s.strikeRate,
        dismissals: s.dismissals,
        dotBalls: s.dotBalls,
        fours: s.fours,
        sixes: s.sixes,
        bowlingEconomy: s.bowlingEconomy,
        phases: res.phases,
      };
      const deterministic = `${row.batter} vs ${row.bowler} in ${format || 'all imported formats'} (${res.sampleSize.matchesCount} matches, ${coverage.dateRange.from} to ${coverage.dateRange.to}): ${row.runsScored} runs off ${row.ballsFaced} balls (SR ${row.strikeRate ?? 'N/A'}), ${row.dismissals} bowler-credited dismissal(s), ${row.dotBalls} dots, ${row.fours}x4s, ${row.sixes}x6s, economy ${row.bowlingEconomy ?? 'N/A'}.`;
      const narrated = await this.aiProvider.narrate(deterministic, { matchup: row }, question);
      return {
        intent: 'pvp_matchup',
        providerUsed: narrated.providerUsed,
        answer: narrated.text,
        supportingStats: [row],
        dataCoverage: coverage,
      };
    }

    return null;
  }

  private async tryHandleVenueQuestion(question: string, format: string | undefined, coverage: DataCoverage) {
    const q = question.toLowerCase();
    const isVenueIntent =
      q.includes('venue') ||
      q.includes('ground') ||
      q.includes('stadium') ||
      q.includes('pitch') ||
      q.includes('first-innings') ||
      q.includes('first innings') ||
      q.includes('highest successful chase') ||
      q.includes('powerplay and death') ||
      q.includes('batting first');

    const venues = await this.prisma.venue.findMany({
      select: { id: true, name: true, city: true },
      orderBy: { name: 'asc' },
    });

    const matchedVenues = venues.filter((v) => {
      const short = v.name.split(',')[0].trim().toLowerCase();
      return (short.length >= 5 && q.includes(short)) || (v.city && v.city.length >= 4 && q.includes(v.city.toLowerCase()));
    });

    if (!isVenueIntent && matchedVenues.length === 0) {
      return null;
    }

    const effectiveFormat = format || 'T20';

    // Compare two venues
    if ((q.includes('compare') || q.includes(' vs ')) && matchedVenues.length >= 2) {
      const [v1, v2] = matchedVenues;
      const [s1, s2] = await Promise.all([
        this.venuesService.getStatistics(v1.id, { format: effectiveFormat }),
        this.venuesService.getStatistics(v2.id, { format: effectiveFormat }),
      ]);
      const rows = [
        {
          venue: v1.name,
          format: effectiveFormat,
          matches: s1.completedMatches,
          avg1stInn: s1.avgFirstInningsScore,
          avg2ndInn: s1.avgSecondInningsScore,
          batFirstWinPct: s1.battingFirstWinPct,
          chaseWinPct: s1.chasingWinPct,
          avgRR: s1.avgRunRate,
        },
        {
          venue: v2.name,
          format: effectiveFormat,
          matches: s2.completedMatches,
          avg1stInn: s2.avgFirstInningsScore,
          avg2ndInn: s2.avgSecondInningsScore,
          batFirstWinPct: s2.battingFirstWinPct,
          chaseWinPct: s2.chasingWinPct,
          avgRR: s2.avgRunRate,
        },
      ];
      const deterministic = `Historical ${effectiveFormat} comparison from PostgreSQL (${coverage.dateRange.from} to ${coverage.dateRange.to}): ${v1.name} (${s1.completedMatches} matches, avg 1st inn ${s1.avgFirstInningsScore ?? 'N/A'}, bat-1st win ${s1.battingFirstWinPct ?? 'N/A'}%) vs ${v2.name} (${s2.completedMatches} matches, avg 1st inn ${s2.avgFirstInningsScore ?? 'N/A'}, bat-1st win ${s2.battingFirstWinPct ?? 'N/A'}%). These are historical tendencies, not verified pitch inspection reports.`;
      const narrated = await this.aiProvider.narrate(deterministic, { comparison: rows, note: 'Historical venue stats only, not official pitch reports.' }, question);
      return {
        intent: 'venue_compare',
        providerUsed: narrated.providerUsed,
        answer: narrated.text,
        supportingStats: rows,
        dataCoverage: coverage,
      };
    }

    // Specific venue query
    if (matchedVenues.length >= 1) {
      const v = matchedVenues[0];
      const [stats, batting, teamPerf] = await Promise.all([
        this.venuesService.getStatistics(v.id, { format }),
        this.venuesService.getBattingAnalytics(v.id, { format }),
        this.venuesService.getTeamPerformance(v.id, { format }),
      ]);
      const topTeam = teamPerf.teams[0];
      const summaryRow = {
        venue: v.name,
        city: v.city,
        format: format || 'All imported formats',
        completedMatches: stats.completedMatches,
        avg1stInnings: stats.avgFirstInningsScore,
        avg2ndInnings: stats.avgSecondInningsScore,
        batFirstWins: stats.battingFirstWins,
        chasingWins: stats.chasingWins,
        batFirstWinPct: stats.battingFirstWinPct,
        chaseWinPct: stats.chasingWinPct,
        powerplayRR: batting.phases.powerplay.runRate,
        middleRR: batting.phases.middle.runRate,
        deathRR: batting.phases.death.runRate,
        bestTeam: topTeam ? `${topTeam.team.name} (${topTeam.wins}W/${topTeam.matchesPlayed}M)` : 'N/A',
      };
      const deterministic = `At ${v.name} (${stats.completedMatches} completed matches in imported dataset, ${coverage.dateRange.from} to ${coverage.dateRange.to}): avg 1st innings is ${stats.avgFirstInningsScore ?? 'N/A'}, avg 2nd innings is ${stats.avgSecondInningsScore ?? 'N/A'}. Batting first won ${stats.battingFirstWins} (${stats.battingFirstWinPct ?? 'N/A'}%) vs chasing ${stats.chasingWins} (${stats.chasingWinPct ?? 'N/A'}%). Phase run rates: Powerplay ${batting.phases.powerplay.runRate ?? 'N/A'}, Middle ${batting.phases.middle.runRate ?? 'N/A'}, Death ${batting.phases.death.runRate ?? 'N/A'}. Top team: ${summaryRow.bestTeam}. Note: Historical statistics only, not an official pitch report.`;
      const narrated = await this.aiProvider.narrate(deterministic, { venueStats: summaryRow }, question);
      return {
        intent: 'venue_analysis',
        providerUsed: narrated.providerUsed,
        answer: narrated.text,
        supportingStats: [summaryRow],
        dataCoverage: coverage,
      };
    }

    // Venue rankings query
    const metric = q.includes('chase')
      ? 'highestChase'
      : q.includes('most match') || q.includes('most played')
      ? 'matches'
      : q.includes('run rate')
      ? 'runRate'
      : 'avgScore';
    const rankings = await this.venuesService.getRankings({ format: effectiveFormat, metric, minMatches: 5, limit: 8 });
    const top = rankings.rankings[0];
    const deterministic = top
      ? `In imported ${effectiveFormat} records (${coverage.dateRange.from} to ${coverage.dateRange.to}, min 5 matches): ${top.name} leads for ${metric} (${metric === 'highestChase' ? top.highestChase : metric === 'matches' ? top.matchesPlayed : metric === 'runRate' ? top.avgRunRate : top.avgScore} across ${top.matchesPlayed} matches). ${rankings.disclaimer}`
      : `No venues met the minimum 5-match threshold for ${effectiveFormat}.`;
    const narrated = await this.aiProvider.narrate(deterministic, { rankings: rankings.rankings }, question);
    return {
      intent: 'venue_rankings',
      providerUsed: narrated.providerUsed,
      answer: narrated.text,
      supportingStats: rankings.rankings,
      dataCoverage: coverage,
    };
  }

  private async compareTeamsForMatch(
    t1: { id: number; name: string },
    t2: { id: number; name: string },
    format: string | undefined,
    question: string,
  ) {
    const coverage = await this.getDatasetCoverage(format);
    const formatWhere: Prisma.MatchWhereInput = {
      deliveries: { some: {} },
      ...(format ? { format: { equals: format, mode: 'insensitive' } } : {}),
    };
        const h2hMatches = await this.prisma.match.findMany({
          where: {
            ...formatWhere,
            OR: [
              { team1Id: t1.id, team2Id: t2.id },
              { team1Id: t2.id, team2Id: t1.id },
            ],
          },
          orderBy: { matchDate: 'desc' },
          select: { id: true, matchDate: true, format: true, winnerId: true, resultType: true },
        });

        const [t1Played, t1Won, t2Played, t2Won] = await Promise.all([
          this.prisma.match.count({
            where: { ...formatWhere, OR: [{ team1Id: t1.id }, { team2Id: t1.id }] },
          }),
          this.prisma.match.count({
            where: { ...formatWhere, winnerId: t1.id },
          }),
          this.prisma.match.count({
            where: { ...formatWhere, OR: [{ team1Id: t2.id }, { team2Id: t2.id }] },
          }),
          this.prisma.match.count({
            where: { ...formatWhere, winnerId: t2.id },
          }),
        ]);

        const formatClause = format ? Prisma.sql`AND LOWER(m.format) = LOWER(${format})` : Prisma.empty;
        const [topBatters, topBowlers, weatherRows, upcomingFixture] = await Promise.all([
          this.prisma.$queryRaw<
            Array<{ teamId: number; name: string; fullName: string | null; runs: bigint; innings: bigint; balls: bigint }>
          >(Prisma.sql`
            SELECT
              mi.batting_team_id AS "teamId",
              p.name,
              p.full_name AS "fullName",
              SUM(bs.runs) AS "runs",
              COUNT(*) AS "innings",
              SUM(bs.balls_faced) AS "balls"
            FROM batting_scorecards bs
            JOIN match_innings mi ON mi.id = bs.innings_id
            JOIN matches m ON m.id = bs.match_id
            JOIN players p ON p.id = bs.player_id
            WHERE mi.batting_team_id IN (${t1.id}, ${t2.id}) ${formatClause}
            GROUP BY mi.batting_team_id, p.id, p.name, p.full_name
            ORDER BY "runs" DESC
            LIMIT 30
          `),
          this.prisma.$queryRaw<
            Array<{ teamId: number; name: string; fullName: string | null; wickets: bigint; innings: bigint; runsConceded: bigint; legalBalls: bigint }>
          >(Prisma.sql`
            SELECT
              mi.bowling_team_id AS "teamId",
              p.name,
              p.full_name AS "fullName",
              SUM(bw.wickets) AS "wickets",
              COUNT(*) AS "innings",
              SUM(bw.runs_conceded) AS "runsConceded",
              SUM(bw.legal_balls) AS "legalBalls"
            FROM bowling_scorecards bw
            JOIN match_innings mi ON mi.id = bw.innings_id
            JOIN matches m ON m.id = bw.match_id
            JOIN players p ON p.id = bw.player_id
            WHERE mi.bowling_team_id IN (${t1.id}, ${t2.id}) ${formatClause}
            GROUP BY mi.bowling_team_id, p.id, p.name, p.full_name
            ORDER BY "wickets" DESC
            LIMIT 30
          `),
          this.prisma.$queryRaw<
            Array<{ weatherCount: bigint; avgTempC: number | null; avgHumidity: number | null; rainMatches: bigint }>
          >(Prisma.sql`
            SELECT
              COUNT(*) AS "weatherCount",
              ROUND(AVG(mw.temperature_c)::numeric, 1)::float AS "avgTempC",
              ROUND(AVG(mw.relative_humidity_pct)::numeric, 1)::float AS "avgHumidity",
              SUM(CASE WHEN COALESCE(mw.precipitation_mm, 0) > 0.5 THEN 1 ELSE 0 END) AS "rainMatches"
            FROM match_weather mw
            JOIN matches m ON m.id = mw.match_id
            WHERE (m.team1_id IN (${t1.id}, ${t2.id}) OR m.team2_id IN (${t1.id}, ${t2.id}))
              ${formatClause}
          `),
          this.prisma.match.findFirst({
            where: {
              deliveries: { none: {} },
              matchDate: { gte: new Date() },
              OR: [
                { team1Id: t1.id, team2Id: t2.id },
                { team1Id: t2.id, team2Id: t1.id },
              ],
            },
            orderBy: { matchDate: 'asc' },
            include: { venue: { select: { name: true, city: true } } },
          }),
        ]);

        const pickTeamPlayers = <T extends { teamId: number; name: string; fullName: string | null }>(rows: T[], tid: number) =>
          rows.filter((r) => Number(r.teamId) === tid).slice(0, 5);

        const t1BatterRows = pickTeamPlayers(topBatters, t1.id).map((r) => ({
          name: r.fullName || r.name,
          innings: Number(r.innings),
          runs: Number(r.runs),
          strikeRate: Number(r.balls) > 0 ? Number(((Number(r.runs) / Number(r.balls)) * 100).toFixed(1)) : 0,
        }));
        const t1BowlerRows = pickTeamPlayers(topBowlers, t1.id).map((r) => ({
          name: r.fullName || r.name,
          innings: Number(r.innings),
          wickets: Number(r.wickets),
          economy: Number(r.legalBalls) > 0 ? Number(((Number(r.runsConceded) * 6) / Number(r.legalBalls)).toFixed(2)) : 0,
        }));
        const t2BatterRows = pickTeamPlayers(topBatters, t2.id).map((r) => ({
          name: r.fullName || r.name,
          innings: Number(r.innings),
          runs: Number(r.runs),
          strikeRate: Number(r.balls) > 0 ? Number(((Number(r.runs) / Number(r.balls)) * 100).toFixed(1)) : 0,
        }));
        const t2BowlerRows = pickTeamPlayers(topBowlers, t2.id).map((r) => ({
          name: r.fullName || r.name,
          innings: Number(r.innings),
          wickets: Number(r.wickets),
          economy: Number(r.legalBalls) > 0 ? Number(((Number(r.runsConceded) * 6) / Number(r.legalBalls)).toFixed(2)) : 0,
        }));

        const t1Batters = t1BatterRows.slice(0, 3).map((r) => `${r.name} (${r.runs} runs)`);
        const t1Bowlers = t1BowlerRows.slice(0, 3).map((r) => `${r.name} (${r.wickets} wkts)`);
        const t2Batters = t2BatterRows.slice(0, 3).map((r) => `${r.name} (${r.runs} runs)`);
        const t2Bowlers = t2BowlerRows.slice(0, 3).map((r) => `${r.name} (${r.wickets} wkts)`);

        const [t1RecentRaw, t2RecentRaw] = await Promise.all([
          this.prisma.match.findMany({
            where: { ...formatWhere, OR: [{ team1Id: t1.id }, { team2Id: t1.id }] },
            orderBy: { matchDate: 'desc' },
            take: 5,
            include: {
              team1: { select: { id: true, name: true } },
              team2: { select: { id: true, name: true } },
              winner: { select: { id: true, name: true } },
              venue: { select: { name: true, city: true } },
            },
          }),
          this.prisma.match.findMany({
            where: { ...formatWhere, OR: [{ team1Id: t2.id }, { team2Id: t2.id }] },
            orderBy: { matchDate: 'desc' },
            take: 5,
            include: {
              team1: { select: { id: true, name: true } },
              team2: { select: { id: true, name: true } },
              winner: { select: { id: true, name: true } },
              venue: { select: { name: true, city: true } },
            },
          }),
        ]);

        const mapRecent = (rows: typeof t1RecentRaw, tid: number) =>
          rows.map((m) => ({
            matchId: m.id,
            date: m.matchDate.toISOString().slice(0, 10),
            format: m.format,
            opponent: m.team1Id === tid ? m.team2.name : m.team1.name,
            venue: m.venue?.name || null,
            outcome: m.winnerId === tid ? 'Won' : m.winnerId ? 'Lost' : m.resultType || 'No Result',
            winner: m.winner?.name || null,
          }));

        const t1Recent = mapRecent(t1RecentRaw, t1.id);
        const t2Recent = mapRecent(t2RecentRaw, t2.id);
        const t1RecentWinPct = t1Recent.length > 0 ? Number(((t1Recent.filter((r) => r.outcome === 'Won').length / t1Recent.length) * 100).toFixed(1)) : 0;
        const t2RecentWinPct = t2Recent.length > 0 ? Number(((t2Recent.filter((r) => r.outcome === 'Won').length / t2Recent.length) * 100).toFixed(1)) : 0;
        const w = weatherRows[0];
        const weatherCount = Number(w?.weatherCount || 0);

        const t1H2HWins = h2hMatches.filter((m) => m.winnerId === t1.id).length;
        const t2H2HWins = h2hMatches.filter((m) => m.winnerId === t2.id).length;
        const otherH2H = h2hMatches.length - t1H2HWins - t2H2HWins;
        const t1WinPct = t1Played > 0 ? Number(((t1Won / t1Played) * 100).toFixed(1)) : 0;
        const t2WinPct = t2Played > 0 ? Number(((t2Won / t2Played) * 100).toFixed(1)) : 0;
        const isPredictionQuestion = /\b(will win|predict|prediction|winner)\b/i.test(question);

        const predictionNote = isPredictionQuestion
          ? ' Note: No trained predictive ML model is active (INSUFFICIENT_TRAINING_DATA), so this is a verified historical comparison rather than a future match prediction.'
          : '';

        const baselineAnswer =
          (h2hMatches.length > 0
            ? `Historical comparison${format ? ` (${format})` : ''} (${coverage.dateRange.from} to ${coverage.dateRange.to}): In ${h2hMatches.length} head-to-head match(es), ${t1.name} won ${t1H2HWins}, ${t2.name} won ${t2H2HWins}${otherH2H > 0 ? `, and ${otherH2H} ended in tie/no-result` : ''}. Overall in this dataset: ${t1.name} has ${t1Won}/${t1Played} wins (${t1WinPct}%), while ${t2.name} has ${t2Won}/${t2Played} wins (${t2WinPct}%).`
            : `No direct head-to-head matches between ${t1.name} and ${t2.name}${format ? ` in ${format}` : ''} were found in the imported dataset (${coverage.dateRange.from} to ${coverage.dateRange.to}). Overall dataset form: ${t1.name} has ${t1Won}/${t1Played} wins (${t1WinPct}%) and ${t2.name} has ${t2Won}/${t2Played} wins (${t2WinPct}%).`) +
          (t1Batters.length ? ` ${t1.name} top batters: ${t1Batters.join(', ')}.` : '') +
          (t2Batters.length ? ` ${t2.name} top batters: ${t2Batters.join(', ')}.` : '') +
          (weatherCount > 0 ? ` Weather across ${weatherCount} recorded matches: avg ${w.avgTempC}°C, ${w.avgHumidity}% humidity, ${Number(w.rainMatches)} rain-affected.` : '') +
          predictionNote;

        const narration = await this.aiProvider.narrate(
          baselineAnswer,
          {
            teams: [t1.name, t2.name],
            dateRange: coverage.dateRange,
            headToHead: { matches: h2hMatches.length, [t1.name]: t1H2HWins, [t2.name]: t2H2HWins, other: otherH2H },
            overallForm: {
              [t1.name]: { matches: t1Played, wins: t1Won, winPct: t1WinPct, topBatters: t1Batters, topBowlers: t1Bowlers },
              [t2.name]: { matches: t2Played, wins: t2Won, winPct: t2WinPct, topBatters: t2Batters, topBowlers: t2Bowlers },
            },
            weatherSummary: weatherCount > 0 ? { recordedMatches: weatherCount, avgTempC: w.avgTempC, avgHumidity: w.avgHumidity, rainAffected: Number(w.rainMatches) } : 'No weather records for these matches',
            upcomingFixture: upcomingFixture ? { date: upcomingFixture.matchDate.toISOString().slice(0, 10), format: upcomingFixture.format, venue: upcomingFixture.venue?.name || null } : null,
          },
          question,
        );

        const totalWinPctSum = t1WinPct + t2WinPct;
        const t1FormEdgeShare = totalWinPctSum > 0 ? Number(((t1WinPct / totalWinPctSum) * 100).toFixed(1)) : 50;
        const t2FormEdgeShare = Number((100 - t1FormEdgeShare).toFixed(1));

        return {
          intent: 'team_head_to_head',
          providerUsed: narration.providerUsed,
          answer: narration.text,
          supportingStats: [
            {
              team: t1.name,
              h2hWins: t1H2HWins,
              h2hMatches: h2hMatches.length,
              datasetMatches: t1Played,
              datasetWins: t1Won,
              datasetWinPct: t1WinPct,
              recent5WinPct: t1RecentWinPct,
              topBatter: t1Batters[0] || 'N/A',
              topBowler: t1Bowlers[0] || 'N/A',
            },
            {
              team: t2.name,
              h2hWins: t2H2HWins,
              h2hMatches: h2hMatches.length,
              datasetMatches: t2Played,
              datasetWins: t2Won,
              datasetWinPct: t2WinPct,
              recent5WinPct: t2RecentWinPct,
              topBatter: t2Batters[0] || 'N/A',
              topBowler: t2Bowlers[0] || 'N/A',
            },
          ],
          teamComparison: {
            edgeChartLabel: 'Normalized Historical Win-Rate Share (Form Indicator, Not ML Prediction)',
            analysisScopeLabel: format
              ? `${format} Only (Format-Matched — More Accurate)`
              : 'All Formats Combined (Specify ODI / T20 / Test for format-specific accuracy)',
            teams: [
              {
                name: t1.name,
                formEdgeSharePct: t1FormEdgeShare,
                overallWinPct: t1WinPct,
                recent5WinPct: t1RecentWinPct,
                matches: t1Played,
                wins: t1Won,
                h2hWins: t1H2HWins,
                topBatters: t1BatterRows,
                topBowlers: t1BowlerRows,
                recentMatches: t1Recent,
              },
              {
                name: t2.name,
                formEdgeSharePct: t2FormEdgeShare,
                overallWinPct: t2WinPct,
                recent5WinPct: t2RecentWinPct,
                matches: t2Played,
                wins: t2Won,
                h2hWins: t2H2HWins,
                topBatters: t2BatterRows,
                topBowlers: t2BowlerRows,
                recentMatches: t2Recent,
              },
            ],
            weatherSummary:
              weatherCount > 0
                ? { recordedMatches: weatherCount, avgTempC: w.avgTempC, avgHumidity: w.avgHumidity, rainAffected: Number(w.rainMatches) }
                : null,
          },
          dataCoverage: coverage,
        };
  }

  getPredictionReadiness() {
    return {
      modelTrained: false,
      status: 'INSUFFICIENT_TRAINING_DATA',
      separatedFromHistoricalFacts: true,
      message:
        'Predictive models are strictly separated from historical Cricsheet analytics. No prediction model is active because a multi-year leak-free training/validation split has not yet been trained and evaluated on unseen matches.',
      leakageSafeguards: [
        'Use only pre-match / point-in-time rolling features strictly prior to matchDate.',
        'Enforce chronological train/validation/test splits (never random k-fold across future matches).',
        'Report out-of-sample Brier score / RMSE / accuracy on unseen holdout matches before enabling.',
      ],
      plannedModels: [
        { name: 'Match Outcome Probability', status: 'NOT_TRAINED', minimumRequiredMatches: 5000 },
        { name: 'Batter Expected Runs', status: 'NOT_TRAINED', minimumRequiredInnings: 20000 },
      ],
    };
  }

  async getIntelligenceSummary() {
    const providerStatus = await this.aiProvider.getStatus();
    const [rawRows, factRows, pitRows, sourceRows, lastResearch] = await Promise.all([
      this.prisma.$queryRaw<Array<{ cnt: bigint }>>`SELECT COUNT(*) AS cnt FROM ai_raw_evidence`,
      this.prisma.$queryRaw<Array<{ status: string; cnt: bigint }>>`
        SELECT verification_status AS status, COUNT(*) AS cnt
        FROM ai_verified_facts
        GROUP BY verification_status
      `,
      this.prisma.$queryRaw<Array<{ cnt: bigint }>>`
        SELECT COUNT(*) AS cnt
        FROM ai_verified_facts
        WHERE point_in_time_verified = true
      `,
      this.prisma.$queryRaw<Array<{ source_name: string; cnt: bigint }>>`
        SELECT source_name, COUNT(*) AS cnt
        FROM ai_raw_evidence
        GROUP BY source_name
        ORDER BY cnt DESC
      `,
      this.prisma.$queryRaw<Array<{ last_at: Date | null }>>`
        SELECT MAX(collected_at) AS last_at FROM ai_raw_evidence
      `,
    ]);

    const byStatus: Record<string, number> = {
      PENDING_REVIEW: 0,
      VERIFIED: 0,
      REJECTED: 0,
      CONFLICTED: 0,
      EXPIRED: 0,
    };
    let totalFacts = 0;
    for (const r of factRows) {
      const c = Number(r.cnt);
      byStatus[r.status] = c;
      totalFacts += c;
    }

    return {
      geminiStatus: {
        mode: providerStatus.mode,
        geminiConfigured: providerStatus.geminiConfigured,
        model: providerStatus.geminiModel,
        usage: providerStatus.usage,
        cacheEntries: providerStatus.cacheEntries,
        predictionAuthority: providerStatus.predictionAuthority,
      },
      evidence: {
        totalRawEvidence: Number(rawRows[0]?.cnt ?? 0),
        lastCollectedAt: lastResearch[0]?.last_at ? lastResearch[0].last_at.toISOString() : null,
        sources: sourceRows.map((s) => ({ sourceName: s.source_name, count: Number(s.cnt) })),
      },
      facts: {
        total: totalFacts,
        byStatus,
        pointInTimeVerified: Number(pitRows[0]?.cnt ?? 0),
      },
      models: {
        activePreMatchModel: 'v18.0-elo-player-ml',
        activeLiveT20Model: 'live-t20-chase-v1',
        geminiModifiesProbabilities: false,
      },
    };
  }
}
