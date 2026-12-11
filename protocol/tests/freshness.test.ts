import { describe, expect, it } from 'vitest';
import {
  classifyFreshness,
  FRESHNESS,
  worstFreshness,
  type FreshnessInput,
  type FreshnessState,
} from '../src/index';

const BASE_NOW = 1_700_000_100_000;

function baseInput(overrides: Partial<FreshnessInput> = {}): FreshnessInput {
  return {
    now: BASE_NOW,
    viewerConnected: true,
    sourceLinkUp: true,
    hasSource: true,
    everReceived: true,
    firstExpectedAt: BASE_NOW - 30_000,
    lastUpdateTs: BASE_NOW - 500,
    lastSrcTs: BASE_NOW - 600,
    lastGwTs: BASE_NOW - 500,
    rule: FRESHNESS.dronePosition,
    ...overrides,
  };
}

describe('classifyFreshness', () => {
  const cases: Array<{ name: string; input: Partial<FreshnessInput>; expected: FreshnessState }> = [
    // Precedence: disconnected overrides everything
    {
      name: 'viewer disconnected overrides live',
      input: { viewerConnected: false },
      expected: 'disconnected',
    },
    {
      name: 'viewer disconnected overrides unavailable',
      input: { viewerConnected: false, hasSource: false },
      expected: 'disconnected',
    },
    {
      name: 'viewer disconnected overrides stale',
      input: { viewerConnected: false, lastUpdateTs: BASE_NOW - 60_000 },
      expected: 'disconnected',
    },
    {
      name: 'source link down returns disconnected',
      input: { sourceLinkUp: false },
      expected: 'disconnected',
    },
    {
      name: 'source link down overrides no source',
      input: { sourceLinkUp: false, hasSource: false },
      expected: 'disconnected',
    },

    // Precedence: unavailable
    {
      name: 'hasSource=false returns unavailable',
      input: { hasSource: false },
      expected: 'unavailable',
    },
    {
      name: 'hasSource=false overrides stale timestamps',
      input: { hasSource: false, lastUpdateTs: BASE_NOW - 20_000 },
      expected: 'unavailable',
    },
    {
      name: 'participant never shared location returns unavailable immediately (grace=0)',
      input: {
        everReceived: false,
        lastUpdateTs: null,
        lastSrcTs: null,
        lastGwTs: null,
        firstExpectedAt: BASE_NOW - 100,
        rule: FRESHNESS.participantLocation,
      },
      expected: 'unavailable',
    },
    {
      name: 'drone never received after grace period returns unavailable',
      input: {
        everReceived: false,
        lastUpdateTs: null,
        lastSrcTs: null,
        lastGwTs: null,
        firstExpectedAt: BASE_NOW - 10_000,
      },
      expected: 'unavailable',
    },
    {
      name: 'drone never received well after grace period returns unavailable',
      input: {
        everReceived: false,
        lastUpdateTs: null,
        lastSrcTs: null,
        lastGwTs: null,
        firstExpectedAt: BASE_NOW - 25_000,
      },
      expected: 'unavailable',
    },
    {
      name: 'drone never received before grace and <= stale threshold is delayed (not live or unavailable)',
      input: {
        everReceived: false,
        lastUpdateTs: null,
        lastSrcTs: null,
        lastGwTs: null,
        firstExpectedAt: BASE_NOW - 2_000,
      },
      expected: 'delayed',
    },
    {
      name: 'drone never received between stale threshold and grace period is stale',
      input: {
        everReceived: false,
        lastUpdateTs: null,
        lastSrcTs: null,
        lastGwTs: null,
        firstExpectedAt: BASE_NOW - 7_000,
      },
      expected: 'stale',
    },
    {
      name: 'drone never received with null firstExpectedAt is unavailable',
      input: {
        everReceived: false,
        lastUpdateTs: null,
        lastSrcTs: null,
        lastGwTs: null,
        firstExpectedAt: null,
      },
      expected: 'unavailable',
    },

    // Stale thresholds & boundaries
    {
      name: 'drone position exactly at stale threshold (5000ms) is still live',
      input: { lastUpdateTs: BASE_NOW - 5000, lastGwTs: BASE_NOW - 5000, lastSrcTs: BASE_NOW - 5100 },
      expected: 'live',
    },
    {
      name: 'drone position 1ms past stale threshold (5001ms) is stale',
      input: { lastUpdateTs: BASE_NOW - 5001, lastGwTs: BASE_NOW - 5001, lastSrcTs: BASE_NOW - 5100 },
      expected: 'stale',
    },
    {
      name: 'participant location at 15000ms is live',
      input: {
        lastUpdateTs: BASE_NOW - 15_000,
        lastGwTs: BASE_NOW - 15_000,
        lastSrcTs: BASE_NOW - 15_100,
        rule: FRESHNESS.participantLocation,
      },
      expected: 'live',
    },
    {
      name: 'participant location at 15001ms is stale',
      input: {
        lastUpdateTs: BASE_NOW - 15_001,
        lastGwTs: BASE_NOW - 15_001,
        lastSrcTs: BASE_NOW - 15_100,
        rule: FRESHNESS.participantLocation,
      },
      expected: 'stale',
    },

    // Retained replay never advances lastUpdateTs -> old origGwTs stays stale
    {
      name: 'retained replay on fresh client with old origGwTs is stale',
      input: {
        lastUpdateTs: null,
        lastGwTs: BASE_NOW - 9000,
        lastSrcTs: BASE_NOW - 9100,
      },
      expected: 'stale',
    },
    {
      name: 'retained replay does not mask stale lastUpdateTs even if replay arrived recently',
      input: {
        lastUpdateTs: BASE_NOW - 12_000,
        lastGwTs: BASE_NOW - 12_000,
        lastSrcTs: BASE_NOW - 12_100,
      },
      expected: 'stale',
    },

    // Delayed lag thresholds & boundaries
    {
      name: 'drone position lag exactly at 2000ms is live',
      input: { lastUpdateTs: BASE_NOW - 100, lastGwTs: BASE_NOW - 100, lastSrcTs: BASE_NOW - 2100 },
      expected: 'live',
    },
    {
      name: 'drone position lag at 2001ms is delayed',
      input: { lastUpdateTs: BASE_NOW - 100, lastGwTs: BASE_NOW - 100, lastSrcTs: BASE_NOW - 2101 },
      expected: 'delayed',
    },
    {
      name: 'stale beats delayed when both gap and lag exceed thresholds',
      input: { lastUpdateTs: BASE_NOW - 6000, lastGwTs: BASE_NOW - 6000, lastSrcTs: BASE_NOW - 12_000 },
      expected: 'stale',
    },
    {
      name: 'participant location lag at 6000ms is live',
      input: {
        lastUpdateTs: BASE_NOW - 500,
        lastGwTs: BASE_NOW - 500,
        lastSrcTs: BASE_NOW - 6500,
        rule: FRESHNESS.participantLocation,
      },
      expected: 'live',
    },
    {
      name: 'participant location lag at 6001ms is delayed',
      input: {
        lastUpdateTs: BASE_NOW - 500,
        lastGwTs: BASE_NOW - 500,
        lastSrcTs: BASE_NOW - 6501,
        rule: FRESHNESS.participantLocation,
      },
      expected: 'delayed',
    },

    // Video rules
    {
      name: 'video live when fps >= 10 and frame recent',
      input: {
        lastUpdateTs: BASE_NOW - 200,
        lastGwTs: BASE_NOW - 200,
        lastSrcTs: null,
        videoFps: 24,
        rule: FRESHNESS.video,
      },
      expected: 'live',
    },
    {
      name: 'video delayed when fps < 10',
      input: {
        lastUpdateTs: BASE_NOW - 200,
        lastGwTs: BASE_NOW - 200,
        lastSrcTs: null,
        videoFps: 3,
        rule: FRESHNESS.video,
      },
      expected: 'delayed',
    },
    {
      name: 'video delayed when fps exactly 9.9',
      input: {
        lastUpdateTs: BASE_NOW - 200,
        lastGwTs: BASE_NOW - 200,
        lastSrcTs: null,
        videoFps: 9.9,
        rule: FRESHNESS.video,
      },
      expected: 'delayed',
    },
    {
      name: 'video live when fps exactly 10',
      input: {
        lastUpdateTs: BASE_NOW - 200,
        lastGwTs: BASE_NOW - 200,
        lastSrcTs: null,
        videoFps: 10,
        rule: FRESHNESS.video,
      },
      expected: 'live',
    },
    {
      name: 'video delayed when buffered lag > 1500ms',
      input: {
        lastUpdateTs: BASE_NOW - 200,
        lastGwTs: BASE_NOW - 200,
        lastSrcTs: null,
        videoFps: 30,
        videoBufferedLagMs: 1800,
        rule: FRESHNESS.video,
      },
      expected: 'delayed',
    },
    {
      name: 'video stale when no frame for > 3000ms (even if fps was previously 30)',
      input: {
        lastUpdateTs: BASE_NOW - 3001,
        lastGwTs: BASE_NOW - 3001,
        lastSrcTs: null,
        videoFps: 30,
        rule: FRESHNESS.video,
      },
      expected: 'stale',
    },

    // Clock offset correction (client uses server-corrected now)
    {
      name: 'clock-offset-corrected now keeps valid recent sample live',
      input: {
        now: BASE_NOW + 60_000,
        lastUpdateTs: BASE_NOW + 59_500,
        lastGwTs: BASE_NOW + 59_500,
        lastSrcTs: BASE_NOW + 59_400,
      },
      expected: 'live',
    },
    {
      name: 'payload without srcTs falls back cleanly with lagMs=null',
      input: {
        lastUpdateTs: BASE_NOW - 500,
        lastGwTs: BASE_NOW - 500,
        lastSrcTs: null,
        rule: FRESHNESS.droneTelemetry,
      },
      expected: 'live',
    },
  ];

  for (const tc of cases) {
    it(tc.name, () => {
      const res = classifyFreshness(baseInput(tc.input));
      expect(res.state).toBe(tc.expected);
      expect(res.reason.length).toBeGreaterThan(0);
    });
  }

  it('picks the worst freshness across multiple sources', () => {
    const live = classifyFreshness(baseInput());
    const delayed = classifyFreshness(baseInput({ lastSrcTs: BASE_NOW - 4000 }));
    const stale = classifyFreshness(baseInput({ lastUpdateTs: BASE_NOW - 7000, lastGwTs: BASE_NOW - 7000 }));
    const disconnected = classifyFreshness(baseInput({ viewerConnected: false }));

    expect(worstFreshness([live, delayed]).state).toBe('delayed');
    expect(worstFreshness([live, stale, delayed]).state).toBe('stale');
    expect(worstFreshness([stale, disconnected]).state).toBe('disconnected');
    expect(worstFreshness([]).state).toBe('unavailable');
  });
});
