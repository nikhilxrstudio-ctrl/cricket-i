export type FreshnessStatus = 'FRESH' | 'DELAYED' | 'STALE' | 'UNAVAILABLE';

export function parseCricketOversToBalls(overs: number, ballsPerOver = 6): number {
  if (!Number.isFinite(overs) || overs < 0) return 0;
  const wholeOvers = Math.floor(overs);
  const fracStr = overs.toFixed(1).split('.')[1] ?? '0';
  const ballsInOver = Math.min(ballsPerOver - 1, Math.max(0, Number(fracStr) || 0));
  return wholeOvers * ballsPerOver + ballsInOver;
}

export function formatLegalBallsToOvers(legalBalls: number, ballsPerOver = 6): string {
  if (!Number.isFinite(legalBalls) || legalBalls < 0) return '0.0';
  const completedOvers = Math.floor(legalBalls / ballsPerOver);
  const remainingBalls = legalBalls % ballsPerOver;
  return `${completedOvers}.${remainingBalls}`;
}

export function computeCurrentRunRate(
  runs: number,
  legalBalls: number,
  ballsPerOver = 6,
): number | null {
  if (!Number.isFinite(runs) || !Number.isFinite(legalBalls) || legalBalls <= 0) {
    return null;
  }
  return Number((runs / (legalBalls / ballsPerOver)).toFixed(2));
}

export function computeRequiredRunRate(
  targetRuns: number | null | undefined,
  currentRuns: number,
  legalBalls: number,
  oversLimit: number | null | undefined,
  ballsPerOver = 6,
): { requiredRunRate: number | null; runsNeeded: number | null; ballsRemaining: number | null } {
  if (
    targetRuns === null ||
    targetRuns === undefined ||
    !Number.isFinite(targetRuns) ||
    !oversLimit ||
    !Number.isFinite(oversLimit)
  ) {
    return { requiredRunRate: null, runsNeeded: null, ballsRemaining: null };
  }
  const totalBalls = oversLimit * ballsPerOver;
  const ballsRemaining = Math.max(0, totalBalls - legalBalls);
  const runsNeeded = Math.max(0, targetRuns - currentRuns);
  if (runsNeeded === 0) {
    return { requiredRunRate: 0, runsNeeded: 0, ballsRemaining };
  }
  if (ballsRemaining <= 0) {
    return { requiredRunRate: null, runsNeeded, ballsRemaining: 0 };
  }
  const rrr = Number((runsNeeded / (ballsRemaining / ballsPerOver)).toFixed(2));
  return { requiredRunRate: rrr, runsNeeded, ballsRemaining };
}

export function classifyFreshness(
  lastSyncAt: Date | string | null | undefined,
  staleAfterSeconds = 120,
  providerConfigured = true,
  nowMs = Date.now(),
): FreshnessStatus {
  if (!providerConfigured && !lastSyncAt) return 'UNAVAILABLE';
  if (!lastSyncAt) return 'UNAVAILABLE';
  const ts = typeof lastSyncAt === 'string' ? new Date(lastSyncAt).getTime() : lastSyncAt.getTime();
  if (!Number.isFinite(ts)) return 'UNAVAILABLE';
  const ageSec = Math.max(0, (nowMs - ts) / 1000);
  if (ageSec <= Math.max(30, staleAfterSeconds * 0.5)) return 'FRESH';
  if (ageSec <= staleAfterSeconds) return 'DELAYED';
  return 'STALE';
}

export interface DeliveryForPartnership {
  overNumber: number;
  deliveryNumber: number;
  batterId: number;
  nonStrikerId: number;
  batterRuns: number;
  extraRuns: number;
  totalRuns: number;
  wides: number;
  noballs: number;
  isWicket: boolean;
  dismissedPlayerId?: number | null;
  wicketType?: string | null;
  batter?: { id: number; name: string } | null;
  nonStriker?: { id: number; name: string } | null;
  dismissedPlayer?: { id: number; name: string } | null;
}

export interface PartnershipSummary {
  wicketNumber: number;
  batter1Id: number;
  batter1Name: string;
  batter2Id: number;
  batter2Name: string;
  runs: number;
  legalBalls: number;
  extras: number;
  batter1Runs: number;
  batter2Runs: number;
  isUnbroken: boolean;
  fallOfWicketScore: number | null;
  fallOfWicketOver: string | null;
  dismissedPlayerName: string | null;
  wicketType: string | null;
}

export function computePartnershipsFromDeliveries(
  deliveries: DeliveryForPartnership[],
  ballsPerOver = 6,
): { partnerships: PartnershipSummary[]; fallOfWickets: Array<Record<string, unknown>> } {
  if (deliveries.length === 0) {
    return { partnerships: [], fallOfWickets: [] };
  }

  const partnerships: PartnershipSummary[] = [];
  const fallOfWickets: Array<Record<string, unknown>> = [];

  let cumulativeRuns = 0;
  let cumulativeLegalBalls = 0;
  let wicketCounter = 0;

  let current: PartnershipSummary | null = null;

  for (const d of deliveries) {
    const isLegal = (d.wides ?? 0) === 0 && (d.noballs ?? 0) === 0;
    if (isLegal) cumulativeLegalBalls += 1;
    cumulativeRuns += d.totalRuns;

    if (!current) {
      current = {
        wicketNumber: wicketCounter + 1,
        batter1Id: d.batterId,
        batter1Name: d.batter?.name ?? `Player #${d.batterId}`,
        batter2Id: d.nonStrikerId,
        batter2Name: d.nonStriker?.name ?? `Player #${d.nonStrikerId}`,
        runs: 0,
        legalBalls: 0,
        extras: 0,
        batter1Runs: 0,
        batter2Runs: 0,
        isUnbroken: true,
        fallOfWicketScore: null,
        fallOfWicketOver: null,
        dismissedPlayerName: null,
        wicketType: null,
      };
    }

    current.runs += d.totalRuns;
    current.extras += d.extraRuns;
    if (isLegal) current.legalBalls += 1;
    if (d.batterId === current.batter1Id) current.batter1Runs += d.batterRuns;
    else if (d.batterId === current.batter2Id) current.batter2Runs += d.batterRuns;

    if (d.isWicket) {
      wicketCounter += 1;
      const overLabel = formatLegalBallsToOvers(cumulativeLegalBalls, ballsPerOver);
      const dismissedName =
        d.dismissedPlayer?.name ??
        (d.dismissedPlayerId === d.batterId
          ? d.batter?.name
          : d.dismissedPlayerId === d.nonStrikerId
            ? d.nonStriker?.name
            : null) ??
        null;

      current.isUnbroken = false;
      current.fallOfWicketScore = cumulativeRuns;
      current.fallOfWicketOver = overLabel;
      current.dismissedPlayerName = dismissedName;
      current.wicketType = d.wicketType ?? null;

      partnerships.push(current);
      fallOfWickets.push({
        wicketNumber: wicketCounter,
        score: cumulativeRuns,
        over: overLabel,
        dismissedPlayerId: d.dismissedPlayerId ?? null,
        dismissedPlayerName: dismissedName,
        wicketType: d.wicketType ?? null,
      });
      current = null;
    }
  }

  if (current) {
    partnerships.push(current);
  }

  return { partnerships, fallOfWickets };
}

export function getPhaseLabel(overNumber: number, format: string): 'Powerplay' | 'Middle' | 'Death' {
  const f = (format || '').toUpperCase();
  const over1Based = overNumber + 1;
  if (f.includes('ODI')) {
    if (over1Based <= 10) return 'Powerplay';
    if (over1Based <= 40) return 'Middle';
    return 'Death';
  }
  if (f.includes('TEST')) {
    if (over1Based <= 30) return 'Powerplay';
    if (over1Based <= 60) return 'Middle';
    return 'Death';
  }
  // T20 / IT20 / IPL default
  if (over1Based <= 6) return 'Powerplay';
  if (over1Based <= 15) return 'Middle';
  return 'Death';
}

export interface LivePhaseStat {
  phase: 'Powerplay' | 'Middle' | 'Death';
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number | null;
  fours: number;
  sixes: number;
  dotBalls: number;
}

export function computeLivePhaseAnalytics(
  deliveries: Array<{
    overNumber: number;
    batterRuns: number;
    totalRuns: number;
    wides: number;
    noballs: number;
    isFour: boolean;
    isSix: boolean;
    isWicket: boolean;
  }>,
  format: string,
  ballsPerOver = 6,
) {
  const buckets = new Map<'Powerplay' | 'Middle' | 'Death', LivePhaseStat>();
  for (const phase of ['Powerplay', 'Middle', 'Death'] as const) {
    buckets.set(phase, {
      phase,
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      overs: '0.0',
      runRate: null,
      fours: 0,
      sixes: 0,
      dotBalls: 0,
    });
  }

  let totalLegalBalls = 0;
  let totalDots = 0;
  let totalBoundaryRuns = 0;
  let totalRuns = 0;

  for (const d of deliveries) {
    const phase = getPhaseLabel(d.overNumber, format);
    const b = buckets.get(phase)!;
    const isLegal = (d.wides ?? 0) === 0 && (d.noballs ?? 0) === 0;
    b.runs += d.totalRuns;
    totalRuns += d.totalRuns;
    if (d.isWicket) b.wickets += 1;
    if (d.isFour) {
      b.fours += 1;
      totalBoundaryRuns += 4;
    }
    if (d.isSix) {
      b.sixes += 1;
      totalBoundaryRuns += 6;
    }
    if (isLegal) {
      b.legalBalls += 1;
      totalLegalBalls += 1;
      if (d.totalRuns === 0) {
        b.dotBalls += 1;
        totalDots += 1;
      }
    }
  }

  const phases = Array.from(buckets.values()).map((b) => ({
    ...b,
    overs: formatLegalBallsToOvers(b.legalBalls, ballsPerOver),
    runRate: computeCurrentRunRate(b.runs, b.legalBalls, ballsPerOver),
  }));

  const dotBallPct = totalLegalBalls > 0 ? Number(((totalDots / totalLegalBalls) * 100).toFixed(1)) : null;
  const boundaryPct = totalRuns > 0 ? Number(((totalBoundaryRuns / totalRuns) * 100).toFixed(1)) : null;

  return { phases, dotBallPct, boundaryPct, totalLegalBalls, totalRuns };
}

export function computeGatedLiveWinProbability(params: {
  isLive: boolean;
  inningsNumber: number | null;
  battingTeamName: string | null;
  bowlingTeamName: string | null;
  currentRuns: number;
  wicketsLost: number;
  legalBalls: number;
  oversLimit: number | null;
  targetRuns: number | null;
  ballsPerOver?: number;
}): {
  available: boolean;
  modelLabel: string;
  battingTeamWinProb: number | null;
  bowlingTeamWinProb: number | null;
  reason: string;
} {
  const bpo = params.ballsPerOver ?? 6;
  if (!params.isLive) {
    return {
      available: false,
      modelLabel: 'Suppressed — Match Not Live',
      battingTeamWinProb: null,
      bowlingTeamWinProb: null,
      reason: 'Live win probability is only computed while a match is actively in play with verified state.',
    };
  }
  if (!params.oversLimit || params.oversLimit <= 0) {
    return {
      available: false,
      modelLabel: 'Suppressed — Unlimited / Missing Overs Context',
      battingTeamWinProb: null,
      bowlingTeamWinProb: null,
      reason: 'Overs limit is required for the limited-overs in-play chase model.',
    };
  }

  if (params.inningsNumber === 2 && params.targetRuns && params.targetRuns > 0) {
    const totalBalls = params.oversLimit * bpo;
    const ballsRemaining = Math.max(0, totalBalls - params.legalBalls);
    const runsNeeded = Math.max(0, params.targetRuns - params.currentRuns);
    const wicketsInHand = Math.max(0, 10 - params.wicketsLost);

    if (runsNeeded === 0) {
      return {
        available: true,
        modelLabel: 'In-Play Logistic Chase Model (Target Reached)',
        battingTeamWinProb: 100,
        bowlingTeamWinProb: 0,
        reason: 'Target achieved by chasing side.',
      };
    }
    if (wicketsInHand === 0 || ballsRemaining === 0) {
      return {
        available: true,
        modelLabel: 'In-Play Logistic Chase Model (Innings Concluded)',
        battingTeamWinProb: 0,
        bowlingTeamWinProb: 100,
        reason: 'Chasing side has no wickets or balls remaining.',
      };
    }

    const crr = computeCurrentRunRate(params.currentRuns, Math.max(1, params.legalBalls), bpo) ?? 0;
    const rrr = runsNeeded / (ballsRemaining / bpo);
    // Transparent logistic heuristic combining RRR vs CRR differential and wickets-in-hand
    const z = (crr - rrr) * 0.45 + (wicketsInHand - 5) * 0.25;
    const batProb = Number((100 / (1 + Math.exp(-z))).toFixed(1));
    const bowlProb = Number((100 - batProb).toFixed(1));
    return {
      available: true,
      modelLabel: 'Provisional In-Play Logistic Chase Model',
      battingTeamWinProb: batProb,
      bowlingTeamWinProb: bowlProb,
      reason: `Calculated from CRR (${crr.toFixed(2)}), RRR (${rrr.toFixed(2)}), ${runsNeeded} needed off ${ballsRemaining} balls, ${wicketsInHand} wickets in hand.`,
    };
  }

  return {
    available: false,
    modelLabel: 'Suppressed — 1st Innings / No Target Yet',
    battingTeamWinProb: null,
    bowlingTeamWinProb: null,
    reason: 'In-play chase win probability requires 2nd innings target context; see pre-match prediction for baseline probabilities.',
  };
}
