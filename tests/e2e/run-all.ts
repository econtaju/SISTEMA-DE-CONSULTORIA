import { spawnSync } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';

interface TierSpec {
  id: string;
  label: string;
  file: string;
  expectedCount: number;
}

const TIERS: TierSpec[] = [
  {
    id: 'Tier 1',
    label: 'Feature Coverage (A1..A6)',
    file: 'tests/e2e/tier1-feature-coverage.test.ts',
    expectedCount: 33,
  },
  {
    id: 'Tier 2',
    label: 'Boundary & Corner Cases (A1..A6)',
    file: 'tests/e2e/tier2-boundary-corner.test.ts',
    expectedCount: 32,
  },
  {
    id: 'Tier 3',
    label: 'Cross-Feature Pairwise Combinations',
    file: 'tests/e2e/tier3-pairwise-combinations.test.ts',
    expectedCount: 10,
  },
  {
    id: 'Tier 4',
    label: 'Real-World E2E Scenarios',
    file: 'tests/e2e/tier4-real-world-scenarios.test.ts',
    expectedCount: 6,
  },
];

const mode = process.env.E2E_SERVER_MODE === 'production' ? 'production' : 'dev';
const tsxBin = path.join(process.cwd(), 'node_modules', '.bin', 'tsx');

console.log(`\n=== SISTEMA-DE-CONSULTORIA E2E Suite (mode: ${mode}) ===\n`);

const results: { id: string; label: string; expected: number; status: number }[] = [];
let overallExit = 0;

for (const tier of TIERS) {
  console.log(`\n--- Running ${tier.id}: ${tier.label} (${tier.expectedCount} tests) ---`);
  const res = spawnSync(tsxBin, ['--test', tier.file], {
    cwd: process.cwd(),
    stdio: 'inherit',
    env: {
      ...process.env,
      E2E_SERVER_MODE: mode,
    },
  });
  const code = res.status ?? 1;
  results.push({ id: tier.id, label: tier.label, expected: tier.expectedCount, status: code });
  if (code !== 0) overallExit = 1;
}

console.log('\n=== E2E Tier Summary ===');
for (const r of results) {
  console.log(
    `  ${r.status === 0 ? 'PASS' : 'FAIL'} | ${r.id} (${r.expected} tests) — ${r.label}`
  );
}
console.log(`Total expected test cases: ${TIERS.reduce((acc, t) => acc + t.expectedCount, 0)}`);
process.exit(overallExit);
