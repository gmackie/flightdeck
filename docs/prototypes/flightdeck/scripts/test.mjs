import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const directory = join(root, 'tests');
const suites = readdirSync(directory).filter(name => /\.(?:cjs|mjs)$/.test(name)).sort();
if (!suites.length) throw new Error('No Flightdeck reference suites found');

for (const suite of suites) {
  process.stdout.write(`\nRunning ${suite}\n`);
  const result = spawnSync(process.execPath, [join(directory, suite)], {
    cwd: root,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}

process.stdout.write(`\n${suites.length} Flightdeck reference suites passed.\n`);
