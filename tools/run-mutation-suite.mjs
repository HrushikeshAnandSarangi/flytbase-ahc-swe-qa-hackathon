#!/usr/bin/env node
/**
 * Part 2 Mutation-Guided Catching Suite Runner.
 * Runs the blind Gherkin test system (tools/test-system.mjs) against:
 *   1. Clean build (--repeat-clean N, default 1) -> asserts 0 false alarms
 *   2. Each switchable bug flag ON one at a time -> measures caught vs missed
 *
 * Writes results to docs/MUTATION_REPORT.md.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function arg(name, fallback) {
  const idx = process.argv.indexOf(name);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const APP_URL = arg('--url', 'http://localhost:5173').replace(/\/$/, '');
const API_URL = arg('--api', 'http://localhost:4000').replace(/\/$/, '');
const CLEAN_REPEATS = Math.max(1, Number(arg('--repeat-clean', '1')) || 1);

const HELD_OUT_FLAGS = new Set(['delivered_count_off_by_one', 'unavailable_badge_as_live']);

async function setFlags(patch) {
  const res = await fetch(`${API_URL}/api/debug/flags`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ flags: patch }),
  });
  if (!res.ok) throw new Error(`POST /api/debug/flags failed: ${res.status}`);
  return res.json();
}

async function getFlags() {
  const res = await fetch(`${API_URL}/api/flags`);
  if (!res.ok) throw new Error(`GET /api/flags failed: ${res.status}`);
  return (await res.json()).flags;
}

function runBlindSuite(failFast = false) {
  return new Promise((resolve) => {
    const args = ['tools/test-system.mjs', '--url', APP_URL, '--api', API_URL, '--json'];
    if (failFast) args.push('--fail-fast');
    const child = spawn(
      process.execPath,
      args,
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += String(d); });
    child.stderr.on('data', (d) => { err += String(d); });
    child.on('close', (code) => {
      try {
        const parsed = JSON.parse(out);
        resolve({ code, parsed, err });
      } catch {
        resolve({ code, parsed: null, out, err });
      }
    });
  });
}

async function main() {
  const initialFlags = await getFlags();
  const names = Object.keys(initialFlags);
  if (names.length === 0) throw new Error('No bug flags registered on backend');

  const clearPatch = Object.fromEntries(names.map((n) => [n, false]));
  const cleanRuns = [];
  const rows = [];

  try {
    await fetch(`${API_URL}/api/debug/reset-incidents`, { method: 'POST' }).catch(() => undefined);
    await setFlags(clearPatch);

    // 1. Clean repeatability runs
    for (let i = 1; i <= CLEAN_REPEATS; i++) {
      const clean = await runBlindSuite();
      const passed = Boolean(clean.parsed && clean.parsed.ok);
      cleanRuns.push({
        run: i,
        ok: passed,
        passed: clean.parsed?.passed ?? 0,
        total: clean.parsed?.scenariosTotal ?? 0,
        durationMs: clean.parsed?.durationMs ?? 0,
        error: clean.parsed?.firstFailure?.error ?? null,
      });
      console.log(`${passed ? 'PASS' : 'FAIL'} [clean #${i}/${CLEAN_REPEATS}] ${clean.parsed?.passed ?? 0}/${clean.parsed?.scenariosTotal ?? 0} in ${clean.parsed?.durationMs ?? 0} ms`);
    }

    const cleanPassedCount = cleanRuns.filter((r) => r.ok).length;
    const cleanTotalMs = cleanRuns.reduce((s, r) => s + r.durationMs, 0);
    rows.push({
      target: `(clean build × ${CLEAN_REPEATS})`,
      heldOut: false,
      actual: `${cleanPassedCount}/${CLEAN_REPEATS} HEALTHY`,
      ok: cleanPassedCount === CLEAN_REPEATS,
      scenario: `${cleanRuns[0]?.total ?? 8} scenarios/run`,
      evidence: `${CLEAN_REPEATS - cleanPassedCount} false alarms across ${CLEAN_REPEATS} runs`,
      durationMs: Math.round(cleanTotalMs / CLEAN_REPEATS),
    });

    // 2. Mutated runs — one bug flag active at a time
    for (const flagName of names) {
      await fetch(`${API_URL}/api/debug/reset-incidents`, { method: 'POST' }).catch(() => undefined);
      await setFlags({ ...clearPatch, [flagName]: true });
      const run = await runBlindSuite(true);
      const caught = Boolean(run.parsed && !run.parsed.ok);
      const failure = run.parsed?.firstFailure;
      const evidence = caught ? (failure?.error ?? run.err ?? 'failed') : 'All 8 scenarios passed (not detected by current oracles)';
      const scenario = failure ? `${failure.tags?.join(' ')} ${failure.name}` : 'All passed';
      const isHeldOut = HELD_OUT_FLAGS.has(flagName);
      rows.push({
        target: flagName,
        heldOut: isHeldOut,
        actual: caught ? 'CAUGHT' : 'MISSED',
        ok: caught,
        scenario,
        evidence,
        durationMs: run.parsed?.durationMs ?? 0,
      });
      console.log(`${caught ? 'CAUGHT' : 'MISSED'} [${flagName}${isHeldOut ? ' (held-out)' : ''}] (${run.parsed?.durationMs ?? 0} ms) -> ${evidence}`);
    }
  } finally {
    await setFlags(clearPatch).catch(() => undefined);
    await fetch(`${API_URL}/api/control/fault`, { method: 'DELETE' }).catch(() => undefined);
  }

  const cleanPass = cleanRuns.filter((r) => r.ok).length;
  const mutRows = rows.slice(1);
  const coDesignedRows = mutRows.filter((r) => !r.heldOut);
  const heldOutRows = mutRows.filter((r) => r.heldOut);
  const coCaught = coDesignedRows.filter((r) => r.ok).length;
  const heldCaught = heldOutRows.filter((r) => r.ok).length;
  const totalCaught = mutRows.filter((r) => r.ok).length;
  const totalMs = cleanRuns.reduce((s, r) => s + r.durationMs, 0) + mutRows.reduce((s, r) => s + r.durationMs, 0);

  const md = [
    '# Part 2 Mutation & Blind Test Report',
    '',
    `> Generated on ${new Date().toISOString()} by \`tools/run-mutation-suite.mjs\` running blind Gherkin scenarios (\`tests/e2e/incident.feature\`) via headless Chrome CDP.`,
    '',
    `- **Healthy build repeatability:** \`${cleanPass} / ${CLEAN_REPEATS}\` runs passed (\`${CLEAN_REPEATS - cleanPass}\` false alarms)`,
    `- **Co-designed bugs caught:** \`${coCaught} / ${coDesignedRows.length}\``,
    `- **Held-out probe bugs caught (without changing scenarios):** \`${heldCaught} / ${heldOutRows.length}\``,
    `- **Overall bugs caught:** \`${totalCaught} / ${mutRows.length}\` (${Math.round((totalCaught / mutRows.length) * 100)}%)`,
    `- **Total suite runtime:** \`${(totalMs / 1000).toFixed(1)} s\` across ${cleanRuns.length + mutRows.length} full Chrome runs`,
    '',
    '| Bug Flag / Run | Type | Outcome | Detecting Scenario | Evidence Captured | Avg/Run Time |',
    '|---|---|---|---|---|---|',
    ...rows.map(
      (r) =>
        `| \`${r.target}\` | ${r.target.startsWith('(') ? 'Baseline' : r.heldOut ? 'Held-out' : 'Co-designed'} | ${r.actual} | ${r.scenario.replace(/\|/g, '\\|')} | ${String(r.evidence).replace(/\n/g, ' ').replace(/\|/g, '\\|')} | \`${r.durationMs} ms\` |`,
    ),
    '',
  ].join('\n');

  fs.writeFileSync(path.resolve('docs/MUTATION_REPORT.md'), md, 'utf8');
  console.log(`\nWrote docs/MUTATION_REPORT.md (clean=${cleanPass}/${CLEAN_REPEATS}, co-designed=${coCaught}/${coDesignedRows.length}, held-out=${heldCaught}/${heldOutRows.length})`);

  // Only fail exit code if clean baseline had false alarms or co-designed bugs were missed
  if (cleanPass !== CLEAN_REPEATS || coCaught !== coDesignedRows.length) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
