import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';

const root = process.cwd();
const outDir = join(root, '.next', 'test-dist');
const tscBin = join(root, 'node_modules', 'typescript', 'bin', 'tsc');

rmSync(outDir, { recursive: true, force: true });

execFileSync(
  process.execPath,
  [
    tscBin,
    '--target',
    'ES2022',
    '--module',
    'commonjs',
    '--moduleResolution',
    'node',
    '--esModuleInterop',
    '--strict',
    '--skipLibCheck',
    '--rootDir',
    join(root, 'src'),
    '--outDir',
    outDir,
    join(root, 'src', 'lib', '__tests__', 'analytics.test.ts'),
  ],
  { stdio: 'inherit' }
);

execFileSync(
  process.execPath,
  ['--test', join(outDir, 'lib', '__tests__', 'analytics.test.js')],
  { stdio: 'inherit' }
);
