import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { ValidationDedupService } from './validation-dedup.service';

@Injectable()
export class MatchLifecycleCollectorService {
  private readonly logger = new Logger(MatchLifecycleCollectorService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly dedup: ValidationDedupService,
  ) {}

  /**
   * Scans recently completed & upcoming matches from local PostgreSQL (Cricsheet/local authoritative records)
   * and tracks logical match identity & scorecard completeness inside ci_extracted_records.
   * Uses logical canonicalKey (match:<format>:<date>:<teamA>-vs-<teamB>) to prevent cross-source duplicates.
   */
  async collectRecentAndUpcomingMatches(limit = 25): Promise<{
    scanned: number;
    inserted: number;
    duplicatesPrevented: number;
    conflictsDetected: number;
    scorecardComplete: number;
    scorecardPending: number;
  }> {
    const source = await this.prisma.ciSource.findUnique({ where: { code: 'cricsheet' } });
    if (!source) {
      return { scanned: 0, inserted: 0, duplicatesPrevented: 0, conflictsDetected: 0, scorecardComplete: 0, scorecardPending: 0 };
    }

    const recentMatches = await this.prisma.match.findMany({
      include: {
        team1: { select: { name: true } },
        team2: { select: { name: true } },
        winner: { select: { name: true } },
        venue: { select: { name: true, country: true } },
        _count: {
          select: {
            innings: true,
            battingCards: true,
            bowlingCards: true,
            deliveries: true,
          },
        },
      },
      orderBy: [{ matchDate: 'desc' }, { id: 'desc' }],
      take: limit,
    });

    let inserted = 0;
    let dups = 0;
    let conflicts = 0;
    let scComplete = 0;
    let scPending = 0;

    for (const m of recentMatches) {
      const mDate = m.matchDate.toISOString().slice(0, 10);
      const tPair = [m.team1.name, m.team2.name]
        .map((n) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-'))
        .sort()
        .join('_vs_');
      const canonicalKey = `match:${m.format.toLowerCase()}:${mDate}:${tPair}`;

      const hasInnings = m._count.innings > 0;
      const hasScorecards = m._count.battingCards > 0 && m._count.bowlingCards > 0;
      const hasDeliveries = m._count.deliveries > 0;

      let completenessStatus = 'FIXTURE_DISCOVERED';
      if (m.lifecycleStatus === 'FINALIZED' && hasScorecards && hasDeliveries) {
        completenessStatus = 'SCORECARD_COMPLETE';
        scComplete += 1;
      } else if (m.lifecycleStatus === 'FINALIZED' && hasInnings) {
        completenessStatus = 'SCORECARD_PARTIAL';
        scPending += 1;
      } else if (m.lifecycleStatus !== 'SCHEDULED') {
        completenessStatus = 'SCORECARD_PENDING';
        scPending += 1;
      }

      const res = await this.dedup.ingestWithDedupAndConflictCheck({
        sourceId: source.id,
        canonicalKey,
        entityType: 'MATCH',
        externalId: m.externalMatchId,
        sourceUrl: m.sourceUrl ?? `local://matches/${m.id}`,
        eventDate: mDate,
        payload: {
          internalMatchId: m.id,
          format: m.format,
          matchDate: mDate,
          team1: m.team1.name,
          team2: m.team2.name,
          winner: m.winner?.name ?? null,
          venue: m.venue?.name ?? null,
          venueCountry: m.venue?.country ?? null,
          lifecycleStatus: m.lifecycleStatus,
          completenessStatus,
          inningsCount: m._count.innings,
          battingCardsCount: m._count.battingCards,
          bowlingCardsCount: m._count.bowlingCards,
          deliveriesCount: m._count.deliveries,
          playerOfMatch: m.playerOfMatch ?? null,
        },
        aiAssisted: false,
        confidenceScore: hasDeliveries ? 0.99 : hasScorecards ? 0.9 : 0.7,
      });

      if (res.outcome === 'INSERTED') inserted += 1;
      else if (res.outcome === 'DUPLICATE_PREVENTED') dups += 1;
      else if (res.outcome === 'CONFLICT_DETECTED') conflicts += 1;
    }

    await this.prisma.ciSource.update({
      where: { id: source.id },
      data: { lastSuccessAt: new Date(), lastErrorMessage: null },
    });

    this.logger.log(
      `Match collector OK: scanned=${recentMatches.length}, new=${inserted}, dups=${dups}, conflicts=${conflicts}, complete=${scComplete}, pending=${scPending}`,
    );

    return {
      scanned: recentMatches.length,
      inserted,
      duplicatesPrevented: dups,
      conflictsDetected: conflicts,
      scorecardComplete: scComplete,
      scorecardPending: scPending,
    };
  }

  /**
   * Task 17: Unified Upcoming Match Intelligence Record assembler.
   * Reuses existing canonical PostgreSQL tables (matches, teams, venues, match_weather,
   * cricket_news_match_links, match_lineups, player_team_history, ci_player_profile_facts)
   * with strict format isolation and zero fabricated lineups or pitch claims.
   */
  async getUpcomingMatchesIntelligence(limit = 20, matchId?: number) {
    const safeLimit = Math.min(100, Math.max(1, Number(limit) || 20));
    const now = new Date();
    const horizonEnd = new Date(now.getTime() + 16 * 24 * 60 * 60 * 1000);

    const where = matchId
      ? { id: matchId }
      : {
          lifecycleStatus: 'SCHEDULED',
          matchDate: { gte: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) },
        };

    const matches = await this.prisma.match.findMany({
      where,
      include: {
        source: { select: { code: true, name: true } },
        competition: { select: { id: true, name: true, format: true } },
        season: { select: { id: true, label: true } },
        venue: {
          select: {
            id: true,
            name: true,
            city: true,
            country: true,
            latitude: true,
            longitude: true,
            coordinateVerified: true,
            coordinateSource: true,
            timezone: true,
          },
        },
        team1: { select: { id: true, name: true, shortName: true, country: true } },
        team2: { select: { id: true, name: true, shortName: true, country: true } },
        weather: {
          select: {
            id: true,
            dataType: true,
            sourceName: true,
            datasetModel: true,
            temperatureC: true,
            tempMinC: true,
            tempMaxC: true,
            relativeHumidityPct: true,
            precipitationMm: true,
            precipProbPct: true,
            windSpeedKmh: true,
            coordinateConfidence: true,
            validAt: true,
            retrievedAt: true,
          },
        },
        _count: {
          select: {
            lineups: true,
            predictions: true,
          },
        },
      },
      orderBy: [{ matchDate: 'asc' }, { id: 'asc' }],
      take: matchId ? 1 : safeLimit,
    });

    const items = await Promise.all(
      matches.map(async (m) => {
        const recentFormFor = async (teamId: number) => {
          const rows = await this.prisma.$queryRawUnsafe<
            Array<{ id: number; match_date: Date; winner_id: number | null; result_type: string | null }>
          >(
            `SELECT id, match_date, winner_id, result_type
             FROM matches
             WHERE lifecycle_status = 'FINALIZED'
               AND UPPER(format) = UPPER($1)
               AND match_date < $2::date
               AND (team1_id = $3 OR team2_id = $3)
             ORDER BY match_date DESC, id DESC
             LIMIT 5`,
            m.format,
            m.matchDate.toISOString().slice(0, 10),
            teamId,
          );
          return rows.map((r) => ({
            matchId: r.id,
            date: r.match_date.toISOString().slice(0, 10),
            outcome:
              r.winner_id === teamId
                ? 'W'
                : r.winner_id !== null
                  ? 'L'
                  : r.result_type && /tie/i.test(r.result_type)
                    ? 'T'
                    : r.result_type && /draw/i.test(r.result_type)
                      ? 'D'
                      : 'NR',
          }));
        };

        const [t1Form, t2Form, squadCounts, venueHist, newsRows] = await Promise.all([
          recentFormFor(m.team1Id),
          recentFormFor(m.team2Id),
          this.prisma.$queryRawUnsafe<Array<{ team_id: number; players: number }>>(
            `SELECT team_id, COUNT(DISTINCT player_id)::int AS players
             FROM player_team_history
             WHERE team_id IN ($1, $2)
             GROUP BY team_id`,
            m.team1Id,
            m.team2Id,
          ),
          m.venueId
            ? this.prisma.$queryRawUnsafe<Array<{ matches: number; avg_inn1: number | null; avg_inn2: number | null }>>(
                `SELECT COUNT(DISTINCT m2.id)::int AS matches,
                        ROUND(AVG(CASE WHEN i.innings_number = 1 THEN i.total_runs END)::numeric, 1)::float AS avg_inn1,
                        ROUND(AVG(CASE WHEN i.innings_number = 2 THEN i.total_runs END)::numeric, 1)::float AS avg_inn2
                 FROM matches m2
                 LEFT JOIN match_innings i ON i.match_id = m2.id
                 WHERE m2.venue_id = $1
                   AND m2.lifecycle_status = 'FINALIZED'
                   AND UPPER(m2.format) = UPPER($2)
                   AND m2.match_date < $3::date`,
                m.venueId,
                m.format,
                m.matchDate.toISOString().slice(0, 10),
              )
            : Promise.resolve([]),
          this.prisma.$queryRawUnsafe<
            Array<{
              id: number;
              title: string;
              source_name: string;
              url: string;
              published_at: Date | null;
              relevance_category: string;
              impact_level: string;
            }>
          >(
            `SELECT n.id, n.title, n.source_name, n.url, n.published_at,
                    l.relevance_category, l.impact_level
             FROM cricket_news_match_links l
             JOIN cricket_news_items n ON n.id = l.news_id
             WHERE l.match_id = $1
             ORDER BY n.published_at DESC NULLS LAST, l.id DESC
             LIMIT 5`,
            m.id,
          ),
        ]);

        const squadMap = new Map(squadCounts.map((s) => [s.team_id, s.players]));
        const newsCount = newsRows.length;
        const w = m.weather[0] ?? null;
        const forecastAgeHours = w ? Math.round((now.getTime() - new Date(w.retrievedAt).getTime()) / 3_600_000) : null;
        const in16dHorizon = m.matchDate <= horizonEnd;
        const weatherStatus = !w
          ? m.venue?.coordinateVerified
            ? in16dHorizon
              ? 'MISSING_ELIGIBLE'
              : 'BEYOND_16D_HORIZON'
            : 'MISSING_VENUE_COORDS'
          : forecastAgeHours !== null && forecastAgeHours > 24
            ? 'STALE'
            : 'FRESH';

        const gaps: string[] = [];
        if (!m.venue?.coordinateVerified) gaps.push('venue_coordinates_unverified');
        if (!m.venue?.timezone) gaps.push('venue_timezone_missing');
        if (!m.lineupStatus) gaps.push('confirmed_playing_xi_unavailable');
        if (weatherStatus !== 'FRESH' && weatherStatus !== 'BEYOND_16D_HORIZON') gaps.push(`weather_${weatherStatus.toLowerCase()}`);
        if (newsCount === 0) gaps.push('no_linked_news');
        if (!m.competitionId) gaps.push('competition_unmapped');
        if (!m.seasonId) gaps.push('season_unmapped');

        const checks = [
          Boolean(m.venue?.coordinateVerified),
          t1Form.length > 0 && t2Form.length > 0,
          Boolean(m.competitionId),
          Boolean(m.seasonId),
          weatherStatus === 'FRESH',
          newsCount > 0,
          Boolean(m.lineupStatus),
        ];
        const completenessScorePct = Math.round((checks.filter(Boolean).length / checks.length) * 100);

        return {
          match: {
            id: m.id,
            externalMatchId: m.externalMatchId,
            source: m.source,
            format: m.format,
            matchDate: m.matchDate.toISOString().slice(0, 10),
            startDatetime: m.startDatetime?.toISOString() ?? null,
            lifecycleStatus: m.lifecycleStatus,
            matchStatus: m.matchStatus,
            competition: m.competition,
            season: m.season ? { id: m.season.id, name: m.season.label } : null,
            venue: m.venue,
            lastVerifiedAt: m.providerUpdatedAt?.toISOString() ?? null,
          },
          teams: {
            team1: {
              ...m.team1,
              formatRecentForm: t1Form,
              historicalSquadPlayers: squadMap.get(m.team1Id) ?? 0,
            },
            team2: {
              ...m.team2,
              formatRecentForm: t2Form,
              historicalSquadPlayers: squadMap.get(m.team2Id) ?? 0,
            },
          },
          playingXi: {
            status: m.lineupStatus ?? 'UNKNOWN',
            isConfirmed: m.lineupStatus === 'OFFICIALLY_CONFIRMED',
            historicalLineupRows: m._count.lineups,
            note: m.lineupStatus ? 'Source-backed status.' : 'No live confirmed-XI feed connected; never fabricated.',
          },
          news: {
            linkedCount: newsCount,
            recentItems: newsRows.map((n) => ({
              id: n.id,
              title: n.title,
              sourceName: n.source_name,
              url: n.url,
              publishedAt: n.published_at?.toISOString() ?? null,
              category: n.relevance_category,
              impactLevel: n.impact_level,
            })),
          },
          weather: {
            status: weatherStatus,
            in16dHorizon,
            ageHours: forecastAgeHours,
            commercialPermission: 'NON_COMMERCIAL',
            snapshot: w,
          },
          venueHistoricalContext: {
            format: m.format,
            finalizedMatchesBeforeDate: venueHist[0]?.matches ?? 0,
            avgInnings1Runs: venueHist[0]?.avg_inn1 ?? null,
            avgInnings2Runs: venueHist[0]?.avg_inn2 ?? null,
            physicalPitchReportAvailable: false,
            note: 'Historical scorecard averages only; no physical pitch traits inferred.',
          },
          intelligenceSummary: {
            completenessScorePct,
            predictionsCount: m._count.predictions,
            gaps,
          },
        };
      }),
    );

    return {
      capturedAt: now.toISOString(),
      environment: 'LOCAL_DEV_ONLY',
      count: items.length,
      items,
    };
  }

  /**
   * Task 19: Unified live Data Health & Quality Monitoring snapshot.
   * Reuses existing PostgreSQL tables (zero duplicate schemas/services).
   */
  async getDataHealthSummary() {
    const now = new Date();
    const ageHours = (d: Date | string | null | undefined): number | null => {
      if (!d) return null;
      const dt = d instanceof Date ? d : new Date(d);
      if (isNaN(dt.getTime())) return null;
      return Number(((now.getTime() - dt.getTime()) / 3_600_000).toFixed(2));
    };

    const [
      countsRows,
      lifecycleRows,
      jobsRows,
      ciSources,
      dataSources,
      freshnessRows,
      dupEvalRows,
      missEvalRows,
      dupSchedRows,
      wxRows,
      playerCovRows,
    ] = await Promise.all([
      this.prisma.$queryRawUnsafe<Array<Record<string, number>>>(`
        SELECT
          (SELECT COUNT(*)::int FROM matches) AS matches,
          (SELECT COUNT(*)::int FROM matches WHERE lifecycle_status = 'SCHEDULED' AND match_date < CURRENT_DATE) AS past_dated_scheduled,
          (SELECT COUNT(DISTINCT match_id)::int FROM match_innings) AS matches_with_innings,
          (SELECT COUNT(DISTINCT match_id)::int FROM batting_scorecards) AS matches_with_batting,
          (SELECT COUNT(DISTINCT match_id)::int FROM match_deliveries) AS matches_with_deliveries,
          (SELECT COUNT(*)::int FROM matches WHERE competition_id IS NULL) AS unmapped_competitions,
          (SELECT COUNT(*)::int FROM matches WHERE season_id IS NULL) AS unmapped_seasons,
          (SELECT COUNT(*)::int FROM teams) AS teams,
          (SELECT COUNT(*)::int FROM teams WHERE country IS NOT NULL AND country <> '') AS teams_with_country,
          (SELECT COUNT(*)::int FROM venues) AS venues,
          (SELECT COUNT(*)::int FROM venues WHERE country IS NOT NULL AND country <> '') AS venues_with_country,
          (SELECT COUNT(*)::int FROM venues WHERE latitude IS NOT NULL AND longitude IS NOT NULL AND coordinate_verified = true) AS venues_with_coords,
          (SELECT COUNT(*)::int FROM venues WHERE timezone IS NOT NULL AND timezone <> '') AS venues_with_timezone,
          (SELECT COUNT(*)::int FROM ci_conflict_records WHERE resolution_status = 'OPEN') AS open_conflicts,
          (SELECT COUNT(*)::int FROM match_predictions) AS total_predictions,
          (SELECT COUNT(*)::int FROM prediction_evaluations) AS total_evaluations,
          (SELECT COUNT(*)::int FROM match_weather WHERE data_type = 'historical_reanalysis') AS weather_historical
      `),
      this.prisma.$queryRawUnsafe<Array<{ status: string; count: number }>>(
        `SELECT lifecycle_status AS status, COUNT(*)::int AS count FROM matches GROUP BY lifecycle_status ORDER BY count DESC`,
      ),
      this.prisma.$queryRawUnsafe<Array<{ status: string; count: number }>>(
        `SELECT status, COUNT(*)::int AS count FROM ci_research_jobs GROUP BY status ORDER BY status`,
      ),
      this.prisma.ciSource.findMany({
        orderBy: { code: 'asc' },
        select: {
          code: true,
          name: true,
          enabled: true,
          licenseName: true,
          commercialPermission: true,
          reliabilityStatus: true,
          lastSuccessAt: true,
          lastErrorAt: true,
          lastErrorMessage: true,
        },
      }),
      this.prisma.$queryRawUnsafe<
        Array<{ code: string; name: string; license_name: string; commercial_allowed: boolean; is_active: boolean; last_synced_at: Date | null; total_matches: number; scheduled_matches: number }>
      >(`
        SELECT ds.code, ds.name, ds.license_name, ds.commercial_allowed, ds.is_active, ds.last_synced_at,
               (SELECT COUNT(*)::int FROM matches m WHERE m.source_id = ds.id) AS total_matches,
               (SELECT COUNT(*)::int FROM matches m WHERE m.source_id = ds.id AND m.lifecycle_status = 'SCHEDULED') AS scheduled_matches
        FROM data_sources ds ORDER BY ds.code
      `),
      this.prisma.$queryRawUnsafe<Array<Record<string, Date | null>>>(`
        SELECT
          (SELECT MAX(retrieved_at) FROM match_weather WHERE data_type = 'forecast') AS last_wx_forecast,
          (SELECT MAX(finished_at) FROM ci_research_jobs WHERE job_type = 'RSS_DISCOVER' AND status = 'COMPLETED') AS last_rss,
          (SELECT MAX(finished_at) FROM ci_research_jobs WHERE job_type = 'MATCH_RESEARCH' AND status = 'COMPLETED') AS last_match_scan,
          (SELECT MAX(finished_at) FROM ci_research_jobs WHERE job_type = 'PLAYER_RESEARCH' AND status = 'COMPLETED') AS last_player_research,
          (SELECT MAX(finished_at) FROM ci_research_jobs WHERE job_type = 'WIKIDATA_GEO_ENRICH' AND status = 'COMPLETED') AS last_wikidata,
          (SELECT MAX(last_synced_at) FROM data_sources WHERE code = 'thesportsdb') AS last_fixture_sync
      `),
      this.prisma.$queryRawUnsafe<Array<{ cnt: number }>>(
        `SELECT COUNT(*)::int AS cnt FROM (SELECT prediction_id FROM prediction_evaluations GROUP BY prediction_id HAVING COUNT(*) > 1) s`,
      ),
      this.prisma.$queryRawUnsafe<Array<{ cnt: number }>>(
        `SELECT COUNT(*)::int AS cnt FROM match_predictions p JOIN matches m ON m.id = p.match_id LEFT JOIN prediction_evaluations e ON e.prediction_id = p.id WHERE m.winner_id IS NOT NULL AND e.id IS NULL`,
      ),
      this.prisma.$queryRawUnsafe<Array<{ cnt: number }>>(
        `SELECT COUNT(*)::int AS cnt FROM (SELECT match_date, format, LEAST(team1_id, team2_id), GREATEST(team1_id, team2_id) FROM matches WHERE lifecycle_status = 'SCHEDULED' GROUP BY match_date, format, LEAST(team1_id, team2_id), GREATEST(team1_id, team2_id) HAVING COUNT(*) > 1) s`,
      ),
      this.prisma.$queryRawUnsafe<Array<Record<string, number>>>(`
        SELECT
          (SELECT COUNT(*)::int FROM matches WHERE lifecycle_status = 'SCHEDULED') AS all_scheduled,
          (SELECT COUNT(*)::int FROM matches WHERE lifecycle_status = 'SCHEDULED' AND match_date >= CURRENT_DATE) AS genuine_future,
          (SELECT COUNT(*)::int FROM matches m JOIN venues v ON v.id = m.venue_id WHERE m.lifecycle_status = 'SCHEDULED' AND m.match_date BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL '16 days' AND v.latitude IS NOT NULL AND v.longitude IS NOT NULL AND v.coordinate_verified = true) AS horizon_16d_coord_ready,
          (SELECT COUNT(DISTINCT m.id)::int FROM matches m JOIN match_weather mw ON mw.match_id = m.id WHERE m.lifecycle_status = 'SCHEDULED' AND mw.data_type = 'forecast') AS forecast_unique_scheduled,
          (SELECT COUNT(DISTINCT m.id)::int FROM matches m JOIN match_weather mw ON mw.match_id = m.id WHERE m.lifecycle_status = 'SCHEDULED' AND mw.data_type = 'forecast' AND m.match_date BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL '16 days') AS forecast_16d_covered,
          (SELECT COUNT(DISTINCT m.id)::int FROM matches m JOIN match_weather mw ON mw.match_id = m.id WHERE m.lifecycle_status = 'SCHEDULED' AND mw.data_type = 'forecast' AND mw.retrieved_at >= NOW() - INTERVAL '24 hours') AS forecast_fresh_24h,
          (SELECT COUNT(DISTINCT m.id)::int FROM matches m JOIN match_weather mw ON mw.match_id = m.id WHERE m.lifecycle_status = 'SCHEDULED' AND mw.data_type = 'forecast' AND mw.retrieved_at < NOW() - INTERVAL '24 hours') AS forecast_stale_gt_24h
      `),
      this.prisma.$queryRawUnsafe<Array<{ total: number; complete: number; missing_all: number }>>(`
        SELECT
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE date_of_birth IS NOT NULL AND country IS NOT NULL AND country <> '' AND batting_style IS NOT NULL AND batting_style <> '' AND bowling_style IS NOT NULL AND bowling_style <> '' AND role IS NOT NULL AND role <> '')::int AS complete,
          COUNT(*) FILTER (WHERE date_of_birth IS NULL AND (country IS NULL OR country = '') AND (batting_style IS NULL OR batting_style = '') AND (bowling_style IS NULL OR bowling_style = '') AND (role IS NULL OR role = ''))::int AS missing_all
        FROM players
      `),
    ]);

    const c = countsRows[0] || {};
    const f = freshnessRows[0] || {};
    const w = wxRows[0] || {};
    const p = playerCovRows[0] || { total: 0, complete: 0, missing_all: 0 };
    const jobsByStatus = Object.fromEntries(jobsRows.map((r) => [r.status, r.count]));
    const totalJobs = jobsRows.reduce((a, r) => a + r.count, 0);

    const makePolicy = (dataset: string, expectedIntervalHours: number, maxAcceptableAgeHours: number, lastRefresh: Date | null | undefined, source: string, blocked = false) => {
      const a = ageHours(lastRefresh ?? null);
      const status = blocked || !lastRefresh ? (blocked ? 'BLOCKED' : 'UNKNOWN') : a !== null && a <= maxAcceptableAgeHours ? 'HEALTHY' : 'STALE';
      return { dataset, expectedIntervalHours, maxAcceptableAgeHours, lastRefresh: lastRefresh ? new Date(lastRefresh).toISOString() : null, ageHours: a, source, status };
    };

    const freshnessPolicies = [
      makePolicy('upcoming_fixtures', 6, 24, f.last_fixture_sync, 'thesportsdb (eventsday.php)'),
      makePolicy('weather_forecasts_16d', 6, 24, f.last_wx_forecast, 'open_meteo_free (NON_COMMERCIAL)'),
      makePolicy('cricket_news_rss', 0.5, 4, f.last_rss, 'bbc_sport_cricket_rss'),
      makePolicy('match_lifecycle_scan', 0.17, 2, f.last_match_scan, 'cricsheet (local)'),
      makePolicy('player_profile_research', 1, 24, f.last_player_research, 'wikipedia_cricket_api'),
      makePolicy('venue_team_geo_wikidata', 1.5, 48, f.last_wikidata, 'wikidata_entity_api'),
      makePolicy('confirmed_playing_xi', 0.25, 1, null, 'NONE (no permitted feed)', true),
    ];

    const healthyCount = freshnessPolicies.filter((x) => x.status === 'HEALTHY').length;
    const staleCount = freshnessPolicies.filter((x) => x.status === 'STALE').length;
    const blockedCount = freshnessPolicies.filter((x) => x.status === 'BLOCKED').length;

    const pct = (num: number, den: number) => (den > 0 ? Number(((num / den) * 100).toFixed(2)) : 0);

    return {
      capturedAt: now.toISOString(),
      environment: 'LOCAL_DEV_ONLY',
      overallStatus: staleCount > 0 ? 'WARNING' : blockedCount > 0 ? 'PARTIAL' : 'HEALTHY',
      summary: {
        healthyPolicies: healthyCount,
        stalePolicies: staleCount,
        blockedPolicies: blockedCount,
        totalPolicies: freshnessPolicies.length,
        openConflicts: c.open_conflicts ?? 0,
        pastDatedScheduled: c.past_dated_scheduled ?? 0,
        duplicateScheduledPairs: dupSchedRows[0]?.cnt ?? 0,
      },
      freshnessPolicies,
      coverage: [
        { domain: 'matches_with_innings', covered: c.matches_with_innings, denominator: c.matches, pct: pct(c.matches_with_innings, c.matches) },
        { domain: 'matches_with_batting_cards', covered: c.matches_with_batting, denominator: c.matches, pct: pct(c.matches_with_batting, c.matches) },
        { domain: 'matches_with_deliveries', covered: c.matches_with_deliveries, denominator: c.matches, pct: pct(c.matches_with_deliveries, c.matches) },
        { domain: 'matches_mapped_competition', covered: c.matches - c.unmapped_competitions, denominator: c.matches, pct: pct(c.matches - c.unmapped_competitions, c.matches) },
        { domain: 'matches_mapped_season', covered: c.matches - c.unmapped_seasons, denominator: c.matches, pct: pct(c.matches - c.unmapped_seasons, c.matches) },
        { domain: 'players_complete_core', covered: p.complete, denominator: p.total, pct: pct(p.complete, p.total) },
        { domain: 'teams_with_country', covered: c.teams_with_country, denominator: c.teams, pct: pct(c.teams_with_country, c.teams) },
        { domain: 'venues_with_country', covered: c.venues_with_country, denominator: c.venues, pct: pct(c.venues_with_country, c.venues) },
        { domain: 'venues_with_verified_coords', covered: c.venues_with_coords, denominator: c.venues, pct: pct(c.venues_with_coords, c.venues) },
        { domain: 'venues_with_timezone', covered: c.venues_with_timezone, denominator: c.venues, pct: pct(c.venues_with_timezone, c.venues) },
        { domain: 'matches_historical_weather', covered: c.weather_historical, denominator: c.matches, pct: pct(c.weather_historical, c.matches) },
      ],
      weatherCohorts: w,
      matchLifecycle: lifecycleRows,
      scheduler: { totalJobs, byStatus: jobsByStatus },
      sources: { ciSources, dataSources },
      predictionIntegrity: {
        totalPredictions: c.total_predictions ?? 0,
        totalEvaluations: c.total_evaluations ?? 0,
        duplicateEvaluations: dupEvalRows[0]?.cnt ?? 0,
        missingEvaluations: missEvalRows[0]?.cnt ?? 0,
        status: (dupEvalRows[0]?.cnt ?? 0) === 0 && (missEvalRows[0]?.cnt ?? 0) === 0 ? 'HEALTHY' : 'WARNING',
      },
    };
  }

  /**
   * Task 20: Deterministic Research Priority Queue computed live from real DB gaps.
   * Transparent rules; never invents facts or overrides validation.
   */
  async getResearchPriorityQueue() {
    const now = new Date();
    const [g] = await this.prisma.$queryRawUnsafe<Array<Record<string, number>>>(`
      SELECT
        (SELECT COUNT(*)::int FROM players WHERE date_of_birth IS NULL AND (country IS NULL OR country = '') AND (batting_style IS NULL OR batting_style = '') AND (bowling_style IS NULL OR bowling_style = '') AND (role IS NULL OR role = '')) AS players_missing_all,
        (SELECT COUNT(*)::int FROM players) AS players_total,
        (SELECT COUNT(*)::int FROM matches WHERE lifecycle_status = 'SCHEDULED') AS scheduled_total,
        (SELECT COUNT(*)::int FROM matches WHERE lifecycle_status = 'SCHEDULED' AND match_date >= CURRENT_DATE) AS scheduled_future,
        (SELECT COUNT(*)::int FROM matches WHERE lifecycle_status = 'SCHEDULED' AND match_date < CURRENT_DATE) AS scheduled_past,
        (SELECT COUNT(*)::int FROM matches WHERE lifecycle_status IN ('FINAL_SCORECARD_PENDING', 'COMPLETED_PENDING_DETAILS')) AS pending_scorecards,
        (SELECT COUNT(*)::int FROM venues WHERE timezone IS NULL OR timezone = '') AS venues_missing_tz,
        (SELECT COUNT(*)::int FROM venues WHERE latitude IS NULL OR longitude IS NULL OR coordinate_verified = false) AS venues_missing_coords,
        (SELECT COUNT(*)::int FROM matches WHERE competition_id IS NULL) AS unmapped_comp,
        (SELECT COUNT(*)::int FROM matches WHERE season_id IS NULL) AS unmapped_season,
        (SELECT COUNT(*)::int FROM ci_conflict_records WHERE resolution_status = 'OPEN') AS open_conflicts,
        (SELECT COUNT(*)::int FROM ci_research_jobs WHERE status = 'FAILED') AS failed_jobs,
        (SELECT COUNT(*)::int FROM ci_research_jobs WHERE status = 'RUNNING' AND started_at < NOW() - INTERVAL '10 minutes') AS stale_running_jobs,
        (SELECT COUNT(*)::int FROM matches m JOIN venues v ON v.id = m.venue_id WHERE m.lifecycle_status = 'SCHEDULED' AND m.match_date BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL '16 days' AND v.latitude IS NOT NULL AND v.longitude IS NOT NULL AND v.coordinate_verified = true AND NOT EXISTS (SELECT 1 FROM match_weather mw WHERE mw.match_id = m.id AND mw.data_type = 'forecast')) AS missing_16d_wx
    `);

    const queue = [
      {
        rank: 1,
        entityType: 'PLAYER',
        missingInfo: 'Core attributes (DOB, country, batting/bowling style, role)',
        gapCount: g.players_missing_all,
        denominator: g.players_total,
        priorityScore: 95,
        reason: 'Largest coverage gap impacting player-level intelligence & future prediction readiness',
        sourceSelected: 'wikipedia_cricket_api + wikidata_entity_api',
        commercialPermission: 'PERMITTED',
        status: 'ACTIVE_AUTO',
        retryEligible: true,
      },
      {
        rank: 2,
        entityType: 'FIXTURE_SOURCE',
        missingInfo: 'Second independent upcoming fixture provider',
        gapCount: g.scheduled_total,
        denominator: g.scheduled_total,
        priorityScore: 92,
        reason: 'Single-source reliance on thesportsdb eventsday.php',
        sourceSelected: 'NONE (permitted free API unavailable)',
        commercialPermission: 'UNKNOWN',
        status: 'BLOCKED',
        retryEligible: false,
      },
      {
        rank: 3,
        entityType: 'LINEUP_XI',
        missingInfo: 'Confirmed playing XI & official injury announcements',
        gapCount: g.scheduled_future,
        denominator: g.scheduled_future,
        priorityScore: 90,
        reason: 'Critical pre-match signal; historical lineups never substituted',
        sourceSelected: 'NONE (permitted free feed unavailable)',
        commercialPermission: 'UNKNOWN',
        status: 'BLOCKED',
        retryEligible: false,
      },
      {
        rank: 4,
        entityType: 'MATCH_SCORECARD',
        missingInfo: 'Pending post-match scorecards & ball-by-ball (incl. #237)',
        gapCount: g.pending_scorecards,
        denominator: g.pending_scorecards,
        priorityScore: 88,
        reason: 'Required to finalize stats, matchups & Incident #237 details',
        sourceSelected: 'Cricsheet / future permitted feed',
        commercialPermission: 'PERMITTED',
        status: 'PARTIAL',
        retryEligible: true,
      },
      {
        rank: 5,
        entityType: 'WEATHER_FORECAST',
        missingInfo: 'Missing 16d coord-ready upcoming forecasts',
        gapCount: g.missing_16d_wx,
        denominator: 17,
        priorityScore: g.missing_16d_wx > 0 ? 84 : 40,
        reason: 'Open-Meteo 16d forecast horizon for eligible venues',
        sourceSelected: 'open_meteo_free',
        commercialPermission: 'NON_COMMERCIAL',
        status: g.missing_16d_wx > 0 ? 'RETRY_ELIGIBLE' : 'HEALTHY',
        retryEligible: g.missing_16d_wx > 0,
      },
      {
        rank: 6,
        entityType: 'VENUE_GEO',
        missingInfo: 'Missing venue timezones / unverified coordinates',
        gapCount: g.venues_missing_tz,
        denominator: g.venues_missing_coords + g.venues_missing_tz,
        priorityScore: 76,
        reason: 'Expands weather forecast & local-start-time eligibility',
        sourceSelected: 'wikidata_entity_api',
        commercialPermission: 'PERMITTED',
        status: 'ACTIVE_AUTO',
        retryEligible: true,
      },
      {
        rank: 7,
        entityType: 'COMPETITION_SEASON',
        missingInfo: 'Unmapped competition_id & season_id rows',
        gapCount: g.unmapped_comp + g.unmapped_season,
        denominator: g.unmapped_comp + g.unmapped_season,
        priorityScore: 65,
        reason: 'Improves competition/season-level analytics without merging sponsor names',
        sourceSelected: 'cricsheet / verified registry',
        commercialPermission: 'PERMITTED',
        status: 'OPEN',
        retryEligible: true,
      },
      {
        rank: 8,
        entityType: 'NEWS_CONFLICT',
        missingInfo: 'Open source headline conflict (BBC RSS e-237265)',
        gapCount: g.open_conflicts,
        denominator: g.open_conflicts,
        priorityScore: 55,
        reason: 'Preserved for transparent provenance review',
        sourceSelected: 'bbc_sport_cricket_rss',
        commercialPermission: 'PERMISSION_REQUIRED',
        status: g.open_conflicts > 0 ? 'OPEN' : 'HEALTHY',
        retryEligible: false,
      },
      {
        rank: 9,
        entityType: 'FIXTURE_ANOMALY',
        missingInfo: 'Past-dated SCHEDULED fixture (id=23774)',
        gapCount: g.scheduled_past,
        denominator: g.scheduled_total,
        priorityScore: 45,
        reason: 'Excluded from genuine upcoming API/UI pending authoritative status',
        sourceSelected: 'thesportsdb (manual review)',
        commercialPermission: 'NON_COMMERCIAL',
        status: 'EXCLUDED_FROM_UPCOMING',
        retryEligible: false,
      },
    ].sort((a, b) => b.priorityScore - a.priorityScore);

    return {
      capturedAt: now.toISOString(),
      environment: 'LOCAL_DEV_ONLY',
      staleRunningJobsDetected: g.stale_running_jobs,
      historicalFailedJobs: g.failed_jobs,
      queue,
    };
  }

  /**
   * Task 20: Research Performance & Source Contribution Ledger aggregated
   * directly from existing ci_research_jobs (zero duplicate tables).
   */
  async getResearchPerformanceLedger() {
    const byJobType = await this.prisma.$queryRawUnsafe<
      Array<{
        job_type: string;
        total_runs: number;
        completed: number;
        failed: number;
        running: number;
        collected: number;
        validated: number;
        duplicates_prevented: number;
        conflicts_detected: number;
        avg_duration_ms: number | null;
      }>
    >(`
      SELECT job_type,
             COUNT(*)::int AS total_runs,
             COUNT(*) FILTER (WHERE status = 'COMPLETED')::int AS completed,
             COUNT(*) FILTER (WHERE status = 'FAILED')::int AS failed,
             COUNT(*) FILTER (WHERE status = 'RUNNING')::int AS running,
             COALESCE(SUM(records_collected), 0)::int AS collected,
             COALESCE(SUM(records_validated), 0)::int AS validated,
             COALESCE(SUM(duplicates_prevented), 0)::int AS duplicates_prevented,
             COALESCE(SUM(conflicts_detected), 0)::int AS conflicts_detected,
             ROUND(AVG(duration_ms) FILTER (WHERE duration_ms IS NOT NULL AND duration_ms < 600000))::int AS avg_duration_ms
      FROM ci_research_jobs
      GROUP BY job_type
      ORDER BY total_runs DESC
    `);

    const totals = byJobType.reduce(
      (acc, r) => ({
        totalRuns: acc.totalRuns + r.total_runs,
        completed: acc.completed + r.completed,
        failed: acc.failed + r.failed,
        running: acc.running + r.running,
        collected: acc.collected + r.collected,
        validated: acc.validated + r.validated,
        duplicatesPrevented: acc.duplicatesPrevented + r.duplicates_prevented,
        conflictsDetected: acc.conflictsDetected + r.conflicts_detected,
      }),
      { totalRuns: 0, completed: 0, failed: 0, running: 0, collected: 0, validated: 0, duplicatesPrevented: 0, conflictsDetected: 0 },
    );

    return {
      capturedAt: new Date().toISOString(),
      environment: 'LOCAL_DEV_ONLY',
      totals: {
        ...totals,
        successRatePct: totals.totalRuns > 0 ? Number(((totals.completed / totals.totalRuns) * 100).toFixed(2)) : 0,
        failureRatePct: totals.totalRuns > 0 ? Number(((totals.failed / totals.totalRuns) * 100).toFixed(2)) : 0,
      },
      byJobType,
    };
  }

  /**
   * Task 22: Live separated Prediction Performance, Calibration & Error Analysis.
   * Strict cohort separation — NEVER mixes historical backtest, older models, and prospective V18.
   */
  async getPredictionPerformanceSummary() {
    const evalRows = await this.prisma.$queryRawUnsafe<
      Array<{
        eval_id: number;
        prediction_id: number;
        match_id: number;
        format: string;
        prediction_stage: string;
        correct_outcome: boolean;
        log_loss: number;
        brier_score: number;
        model_version: string;
        p1: number;
        p2: number;
        venue_id: number | null;
        coordinate_verified: boolean | null;
        lifecycle_status: string;
        toss_winner_id: number | null;
      }>
    >(`
      SELECT e.id AS eval_id, e.prediction_id, e.match_id, e.format, e.prediction_stage,
             e.correct_outcome, e.log_loss, e.brier_score,
             p.model_version, p.team_a_win_probability AS p1, p.team_b_win_probability AS p2,
             m.venue_id, v.coordinate_verified, m.lifecycle_status, m.toss_winner_id
      FROM prediction_evaluations e
      JOIN match_predictions p ON p.id = e.prediction_id
      JOIN matches m ON m.id = e.match_id
      LEFT JOIN venues v ON v.id = m.venue_id
      ORDER BY m.match_date ASC, e.id ASC
    `);

    const wilson = (k: number, n: number): [number, number] | null => {
      if (n <= 0) return null;
      const z = 1.95996;
      const p = k / n;
      const denom = 1 + (z * z) / n;
      const center = (p + (z * z) / (2 * n)) / denom;
      const half = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / denom;
      return [Number((Math.max(0, center - half) * 100).toFixed(2)), Number((Math.min(1, center + half) * 100).toFixed(2))];
    };

    const withConf = evalRows.map((r) => {
      let a = Number(r.p1);
      let b = Number(r.p2);
      if (a > 1 || b > 1) {
        a /= 100;
        b /= 100;
      }
      return { ...r, conf: Math.max(a, b) };
    });

    const summarize = (rows: typeof withConf) => {
      const n = rows.length;
      if (n === 0) return { n: 0, correct: 0, incorrect: 0, accuracyPct: 0, wilson95CiPct: null, logLoss: null, brierScore: null, ece: null, sampleLabel: 'NO_DATA', bins: [] };
      const correct = rows.filter((r) => r.correct_outcome).length;
      const logLoss = Number((rows.reduce((s, r) => s + Number(r.log_loss), 0) / n).toFixed(5));
      const brierScore = Number((rows.reduce((s, r) => s + Number(r.brier_score), 0) / n).toFixed(5));
      const edges: Array<[number, number]> = [[0.5, 0.55], [0.55, 0.6], [0.6, 0.65], [0.65, 0.7], [0.7, 0.75], [0.75, 0.8], [0.8, 1.01]];
      let ece = 0;
      const bins = edges.map(([lo, hi]) => {
        const br = rows.filter((r) => r.conf >= lo && r.conf < hi);
        const bn = br.length;
        if (bn === 0) return { bin: `${Math.round(lo * 100)}-${Math.min(100, Math.round(hi * 100))}%`, n: 0, meanPredPct: null, actualWinPct: null };
        const mp = br.reduce((s, r) => s + r.conf, 0) / bn;
        const aw = br.filter((r) => r.correct_outcome).length / bn;
        ece += (bn / n) * Math.abs(aw - mp);
        return { bin: `${Math.round(lo * 100)}-${Math.min(100, Math.round(hi * 100))}%`, n: bn, meanPredPct: Number((mp * 100).toFixed(2)), actualWinPct: Number((aw * 100).toFixed(2)) };
      });
      return {
        n,
        correct,
        incorrect: n - correct,
        accuracyPct: Number(((correct / n) * 100).toFixed(2)),
        wilson95CiPct: wilson(correct, n),
        logLoss,
        brierScore,
        ece: Number(ece.toFixed(5)),
        sampleLabel: n < 100 ? 'INSUFFICIENT_SAMPLE' : 'OK',
        bins,
      };
    };

    const errorCounts: Record<string, number> = {};
    for (const r of withConf) {
      if (r.correct_outcome) continue;
      let cat = 'UNCLASSIFIED_MATCH_VARIANCE';
      if (r.conf >= 0.7) cat = 'OVERCONFIDENT_PROBABILITY';
      else if (r.venue_id === null || !r.coordinate_verified) cat = 'MISSING_OR_UNVERIFIED_VENUE';
      else if (r.lifecycle_status !== 'FINALIZED') cat = 'INCOMPLETE_POST_MATCH_DETAILS';
      else if (r.toss_winner_id === null) cat = 'PRE_TOSS_UNCERTAINTY';
      errorCounts[cat] = (errorCounts[cat] ?? 0) + 1;
    }

    const [ledger] = await this.prisma.$queryRawUnsafe<Array<Record<string, number>>>(`
      SELECT
        (SELECT COUNT(*)::int FROM match_predictions) AS total_predictions,
        (SELECT COUNT(*)::int FROM prediction_evaluations) AS total_evaluations,
        (SELECT COUNT(*)::int FROM (SELECT prediction_id FROM prediction_evaluations GROUP BY prediction_id HAVING COUNT(*) > 1) s) AS duplicate_evaluations,
        (SELECT COUNT(*)::int FROM match_predictions p JOIN matches m ON m.id = p.match_id LEFT JOIN prediction_evaluations e ON e.prediction_id = p.id WHERE m.winner_id IS NOT NULL AND e.id IS NULL) AS missing_evaluations,
        (SELECT COUNT(*)::int FROM match_predictions p JOIN matches m ON m.id = p.match_id WHERE m.winner_id IS NULL) AS pending_predictions
    `);

    const backtest = withConf.filter((r) => r.model_version === 'v1.0-backtest-pre-match');
    const v18Prosp = withConf.filter((r) => r.model_version === 'v18.0-elo-player-ml');
    const olderProsp = withConf.filter((r) => r.model_version !== 'v1.0-backtest-pre-match' && r.model_version !== 'v18.0-elo-player-ml');

    return {
      capturedAt: new Date().toISOString(),
      environment: 'LOCAL_DEV_ONLY',
      market: 'MATCH_WINNER_ONLY',
      calibrationExperimentStatus: 'BLOCKED_INSUFFICIENT_PROSPECTIVE_SAMPLE',
      ledger,
      cohorts: {
        HISTORICAL_HOLDOUT_REF_TASK7: { n: 6571, accuracyPct: 67.55, logLoss: 0.58925, brierScore: 0.20341, ece: 0.01915, label: 'HISTORICAL HOLDOUT' },
        PROSPECTIVE_LIVE_V18: { ...summarize(v18Prosp), label: 'PROSPECTIVE LIVE' },
        HISTORICAL_BACKTEST_V1: { ...summarize(backtest), label: 'BACKTEST / REPLAY' },
        OLDER_PROSPECTIVE_MODELS: { ...summarize(olderProsp), label: 'OLDER MODELS' },
      },
      errorAnalysis: {
        totalIncorrect: withConf.filter((r) => !r.correct_outcome).length,
        countsByCategory: errorCounts,
      },
    };
  }
}
