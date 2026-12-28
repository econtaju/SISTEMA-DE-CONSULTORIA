import fs from 'fs';
import path from 'path';
import { build } from 'esbuild';

const outDir = path.resolve(process.cwd(), 'cli/dist');
const outFile = path.join(outDir, 'consultoria.mjs');

fs.mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [path.resolve(process.cwd(), 'cli/consultoria.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  outfile: outFile,
  minify: false,
});

// Replace tsx shebang with standard Node.js shebang for standalone execution
let content = fs.readFileSync(outFile, 'utf8');
content = content.replace(/^(#!.*\r?\n)+/, '');
fs.writeFileSync(outFile, `#!/usr/bin/env node\n${content}`, 'utf8');
fs.chmodSync(outFile, 0o755);

console.log(`[CLI Build] Binário standalone gerado em: ${outFile}`);
