// Bundles the extension, RED's core and its dependencies into dist/, and copies
// the prompts it reads. With --package, also makes a .vsix; with --install, installs it.
import { execSync } from 'node:child_process';
import { cpSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const here = dirname(fileURLToPath(import.meta.url));
await esbuild.build({
  entryPoints: [join(here, 'src', 'extension.js')],
  bundle: true, platform: 'node', target: 'node20', format: 'cjs',
  outfile: join(here, 'dist', 'extension.js'), external: ['vscode'], sourcemap: true, logLevel: 'warning',
});
cpSync(join(here, '..', 'prompts'), join(here, 'prompts'), { recursive: true });
console.log('built dist/extension.js');

if (process.argv.includes('--package') || process.argv.includes('--install')) {
  const { name, version } = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'));
  const file = `${name}-${version}.vsix`;
  execSync(`npx vsce package --no-dependencies --allow-missing-repository --skip-license --out ${file}`, { cwd: here, stdio: 'inherit' });
  if (process.argv.includes('--install')) execSync(`code --install-extension ${file} --force`, { cwd: here, stdio: 'inherit' });
}
