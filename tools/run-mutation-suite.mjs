#!/usr/bin/env node
/**
 * Part 2 Mutation-Guided Catching Suite Runner.
 * Runs the blind Gherkin test system (tools/test-system.mjs) against:
 *   1. Healthy build (all bug flags OFF) -> asserts 0 false alarms
 *   2. Each switchable bug flag ON one at a time -> asserts caught with evidence
 *
 * Writes results to docs/MUTATION_REPORT.md.
 *
 * Usage:
 *   node tools/run-mutation-suite.mjs --url http://localhost:5173 --api http://localhost:4000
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

function runBlindSuite() {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ['tools/test-system.mjs', '--url', APP_URL, '--api', API_URL, '--json'],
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
  const rows = [];

  try {
    await fetch(`${API_URL}/api/debug/reset-incidents`, { method: 'POST' }).catch(() => undefined);
    // 1. Clean / healthy run (must pass 100%, 0 false alarms)
    await setFlags(clearPatch);
    const clean = await runBlindSuite();
    if (!clean.parsed || !clean.parsed.ok) {
      throw new Error(`Healthy baseline failed (false alarm!): ${JSON.stringify(clean.parsed?.firstFailure ?? clean.err ?? clean.out)}`);
    }
    rows.push({
      target: '(clean build — all OFF)',
      expected: 'HEALTHY',
      actual: 'HEALTHY',
      ok: true,
      scenario: `${clean.parsed.passed}/${clean.parsed.scenariosTotal} scenarios passed`,
      evidence: '0 false alarms',
      durationMs: clean.parsed.durationMs,
    });
    console.log(`PASS [clean] ${clean.parsed.passed}/${clean.parsed.scenariosTotal} in ${clean.parsed.durationMs} ms (0 false alarms)`);

    // 2. Mutated runs — one bug flag active at a time
    for (const flagName of names) {
      await setFlags({ ...clearPatch, [flagName]: true });
      const run = await runBlindSuite();
      const caught = Boolean(run.parsed && !run.parsed.ok);
      const failure = run.parsed?.firstFailure;
      const evidence = failure?.error ?? run.err ?? 'not caught';
      const scenario = failure ? `${failure.tags?.join(' ')} ${failure.name}` : 'all passed';
      rows.push({
        target: flagName,
        expected: 'CAUGHT',
        actual: caught ? 'CAUGHT' : 'MISSED',
        ok: caught,
        scenario,
        evidence,
        durationMs: run.parsed?.durationMs ?? 0,
      });
      console.log(`${caught ? 'CAUGHT' : 'MISSED'} [${flagName}] (${run.parsed?.durationMs ?? 0} ms) -> ${evidence}`);
    }
  } finally {
    await setFlags(clearPatch).catch(() => undefined);
    await fetch(`${API_URL}/api/control/fault`, { method: 'DELETE' }).catch(() => undefined);
  }

  const cleanOk = rows[0]?.ok === true;
  const mutRows = rows.slice(1);
  const caughtCount = mutRows.filter((r) => r.ok).length;
  const totalMs = rows.reduce((acc, r) => acc + r.durationMs, 0);

  const md = [
    '# Part 2 Mutation & Blind Test Report',
    '',
    `> Generated on ${new Date().toISOString()} by \`tools/run-mutation-suite.mjs\` running blind Gherkin scenarios (\`tests/e2e/incident.feature\`) via headless Chrome CDP.`,
    '',
    `- **Healthy build:** ${cleanOk ? 'PASS (0 false alarms)' : 'FAIL'}`,
    `- **Injected bugs caught:** \`${caughtCount} / ${mutRows.length}\` (${Math.round((caughtCount / mutRows.length) * 100)}%)`,
    `- **Total suite runtime:** \`${(totalMs / 1000).toFixed(1)} s\` across ${rows.length} full browser runs`,
    '',
    '| Bug Flag / Run | Outcome | Detecting Scenario | Evidence Captured | Runtime |',
    '|---|---|---|---|---|',
    ...rows.map(
      (r) =>
        `| \`${r.target}\` | ${r.actual} | ${r.scenario.replace(/\|/g, '\\|')} | ${String(r.evidence).replace(/\n/g, ' ').replace(/\|/g, '\\|')} | \`${r.durationMs} ms\` |`,
    ),
    '',
  ].join('\n');

  fs.writeFileSync(path.resolve('docs/MUTATION_REPORT.md'), md, 'utf8');
  console.log(`\nWrote docs/MUTATION_REPORT.md (${caughtCount}/${mutRows.length} caught, 0 false alarms, ${(totalMs / 1000).toFixed(1)}s total)`);

  if (!cleanOk || caughtCount !== mutRows.length) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
