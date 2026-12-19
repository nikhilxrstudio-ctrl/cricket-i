import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  classifyFreshness,
  computeCurrentRunRate,
  computeGatedLiveWinProbability,
  computeLivePhaseAnalytics,
  computePartnershipsFromDeliveries,
  computeRequiredRunRate,
  formatLegalBallsToOvers,
  getPhaseLabel,
  parseCricketOversToBalls,
} = require('../../../dist/modules/live-matches/live-cricket.utils.js');

test('1. Parses cricket over notation 17.3 as 105 legal balls (not decimal)', () => {
  assert.equal(parseCricketOversToBalls(17.3, 6), 105);
  assert.equal(parseCricketOversToBalls(0.0, 6), 0);
  assert.equal(parseCricketOversToBalls(19.5, 6), 119);
  assert.equal(formatLegalBallsToOvers(105, 6), '17.3');
});

test('2. Computes Current Run Rate accurately and returns null for 0 legal balls', () => {
  assert.equal(computeCurrentRunRate(156, 105, 6), 8.91);
  assert.equal(computeCurrentRunRate(5, 0, 6), null);
});

test('3. Computes Required Run Rate, runsNeeded, and ballsRemaining in chases', () => {
  const res = computeRequiredRunRate(180, 156, 105, 20, 6);
  assert.equal(res.runsNeeded, 24);
  assert.equal(res.ballsRemaining, 15);
  assert.equal(res.requiredRunRate, 9.6);
});

test('4. Handles target reached (RRR=0) and 0 balls remaining (RRR=null)', () => {
  assert.deepEqual(computeRequiredRunRate(150, 152, 110, 20, 6), {
    requiredRunRate: 0,
    runsNeeded: 0,
    ballsRemaining: 10,
  });
  assert.deepEqual(computeRequiredRunRate(180, 170, 120, 20, 6), {
    requiredRunRate: null,
    runsNeeded: 10,
    ballsRemaining: 0,
  });
});

test('5. Classifies data freshness accurately (FRESH, DELAYED, STALE, UNAVAILABLE)', () => {
  const now = 1_700_000_000_000;
  assert.equal(classifyFreshness(new Date(now - 20_000), 120, true, now), 'FRESH');
  assert.equal(classifyFreshness(new Date(now - 90_000), 120, true, now), 'DELAYED');
  assert.equal(classifyFreshness(new Date(now - 180_000), 120, true, now), 'STALE');
  assert.equal(classifyFreshness(null, 120, false, now), 'UNAVAILABLE');
});

test('6. Computes partnerships and fall of wickets while respecting wides/no-balls', () => {
  const { partnerships, fallOfWickets } = computePartnershipsFromDeliveries(
    [
      {
        overNumber: 0,
        deliveryNumber: 1,
        batterId: 1,
        nonStrikerId: 2,
        batterRuns: 4,
        extraRuns: 0,
        totalRuns: 4,
        wides: 0,
        noballs: 0,
        isWicket: false,
        batter: { id: 1, name: 'Batter A' },
        nonStriker: { id: 2, name: 'Batter B' },
      },
      {
        overNumber: 0,
        deliveryNumber: 2,
        batterId: 1,
        nonStrikerId: 2,
        batterRuns: 0,
        extraRuns: 1,
        totalRuns: 1,
        wides: 1,
        noballs: 0,
        isWicket: false,
        batter: { id: 1, name: 'Batter A' },
        nonStriker: { id: 2, name: 'Batter B' },
      },
      {
        overNumber: 0,
        deliveryNumber: 3,
        batterId: 1,
        nonStrikerId: 2,
        batterRuns: 0,
        extraRuns: 0,
        totalRuns: 0,
        wides: 0,
        noballs: 0,
        isWicket: true,
        dismissedPlayerId: 1,
        wicketType: 'bowled',
        batter: { id: 1, name: 'Batter A' },
        nonStriker: { id: 2, name: 'Batter B' },
        dismissedPlayer: { id: 1, name: 'Batter A' },
      },
      {
        overNumber: 0,
        deliveryNumber: 4,
        batterId: 3,
        nonStrikerId: 2,
        batterRuns: 6,
        extraRuns: 0,
        totalRuns: 6,
        wides: 0,
        noballs: 0,
        isWicket: false,
        batter: { id: 3, name: 'Batter C' },
        nonStriker: { id: 2, name: 'Batter B' },
      },
    ],
    6,
  );

  assert.equal(partnerships.length, 2);
  assert.equal(partnerships[0].runs, 5);
  assert.equal(partnerships[0].legalBalls, 2);
  assert.equal(partnerships[0].fallOfWicketOver, '0.2');
  assert.equal(partnerships[1].isUnbroken, true);
  assert.equal(partnerships[1].runs, 6);
  assert.equal(fallOfWickets.length, 1);
  assert.equal(fallOfWickets[0].score, 5);
});

test('7. Computes format-aware phases (T20, ODI) and dot/boundary percentages', () => {
  assert.equal(getPhaseLabel(0, 'T20'), 'Powerplay');
  assert.equal(getPhaseLabel(6, 'T20'), 'Middle');
  assert.equal(getPhaseLabel(15, 'T20'), 'Death');
  assert.equal(getPhaseLabel(8, 'ODI'), 'Powerplay');
  assert.equal(getPhaseLabel(25, 'ODI'), 'Middle');
  assert.equal(getPhaseLabel(42, 'ODI'), 'Death');

  const analytics = computeLivePhaseAnalytics(
    [
      { overNumber: 0, batterRuns: 4, totalRuns: 4, wides: 0, noballs: 0, isFour: true, isSix: false, isWicket: false },
      { overNumber: 0, batterRuns: 0, totalRuns: 0, wides: 0, noballs: 0, isFour: false, isSix: false, isWicket: false },
      { overNumber: 7, batterRuns: 6, totalRuns: 6, wides: 0, noballs: 0, isFour: false, isSix: true, isWicket: false },
    ],
    'T20',
    6,
  );
  assert.equal(analytics.dotBallPct, 33.3);
  assert.equal(analytics.boundaryPct, 100);
  assert.equal(analytics.phases.find((p) => p.phase === 'Powerplay')?.runs, 4);
  assert.equal(analytics.phases.find((p) => p.phase === 'Middle')?.runs, 6);
});

test('8. Gates live win probability: suppressed when not live, active on 2nd innings chase', () => {
  const suppressed = computeGatedLiveWinProbability({
    isLive: false,
    inningsNumber: 2,
    battingTeamName: 'Team A',
    bowlingTeamName: 'Team B',
    currentRuns: 100,
    wicketsLost: 2,
    legalBalls: 60,
    oversLimit: 20,
    targetRuns: 160,
  });
  assert.equal(suppressed.available, false);
  assert.equal(suppressed.battingTeamWinProb, null);

  const active = computeGatedLiveWinProbability({
    isLive: true,
    inningsNumber: 2,
    battingTeamName: 'Team A',
    bowlingTeamName: 'Team B',
    currentRuns: 140,
    wicketsLost: 2,
    legalBalls: 90,
    oversLimit: 20,
    targetRuns: 160,
  });
  assert.equal(active.available, true);
  assert.ok(active.battingTeamWinProb > 50);
  assert.ok(Math.abs(active.battingTeamWinProb + active.bowlingTeamWinProb - 100) < 0.2);
});
