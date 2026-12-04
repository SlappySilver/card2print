// The one list of commands that builds the published site and checks it. The GitHub workflow and a person run
// exactly this:   node scripts/build_site.mjs [site folder, default _site]
// Needs playwright-core and Chrome for the last step (PLAYWRIGHT_DIR on a PC, npm install on GitHub; CHROME names Chrome).
// The checks print their NOT RUN lines; the last line says how many there were.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { SITE_PATH, isLibrary } from './stamp.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, '_site'));
// What the page needs, derived: index.html, then every own .js/.json file named in the scripts it loads (imports, fetches,
// workers), followed through the whole import graph. Anything named but missing fails the build, naming the file.
const seen = new Set(['index.html']), missing = [];
for (const f of seen) {
  if (!fs.existsSync(path.join(ROOT, f))) { missing.push(f); continue; }
  if (!/\.(js|html)$/.test(f)) continue;
  for (const m of fs.readFileSync(path.join(ROOT, f), 'utf8').matchAll(SITE_PATH)) {
    if (isLibrary(m[2])) continue;
    seen.add(path.posix.normalize(path.posix.join(path.posix.dirname(f), m[2])));
  }
}
const SITE_FILES = [...seen];
if (missing.length) { console.log(`BUILD FAILED: the page asks for file(s) that do not exist: ${missing.join(', ')}`); process.exit(1); }

if (OUT === ROOT || ROOT.startsWith(OUT + path.sep)) throw new Error(`refusing to empty ${OUT}: it holds the project`);
const sha = process.env.GITHUB_SHA?.slice(0, 7) || spawnSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim() || 'dev';

const notRun = [];
function run(what, args) {
  console.log(`\n== ${what}: node ${args.join(' ')}`);
  const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
  process.stdout.write(r.stdout || ''); process.stderr.write(r.stderr || '');
  for (const l of (r.stdout || '').split('\n')) if (l.startsWith('NOT RUN')) notRun.push(l.trim());
  if (r.status !== 0) { console.log(`\nBUILD FAILED at: ${what} (exit ${r.status})`); process.exit(1); }
}

fs.rmSync(OUT, { recursive: true, force: true });
for (const f of SITE_FILES) { fs.mkdirSync(path.dirname(path.join(OUT, f)), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f)); }
fs.writeFileSync(path.join(OUT, '.nojekyll'), '');   // GitHub's Jekyll step must not skip anything
console.log(`site folder ${OUT}: ${SITE_FILES.length} files + .nojekyll: ${SITE_FILES.join(' ')}, version ${sha}`);

run('stamp own addresses with the commit', ['scripts/stamp.mjs', OUT, sha]);
for (const t of ['test_flat', 'test_relief', 'test_layered', 'test_swapplan']) run(`print parts: ${t}`, [`test/${t}.mjs`]);
run('built site in headless Chrome (stamps, pins, search, picture, three downloads)', ['test/test_site.mjs', OUT]);
console.log(`BUILD OK: ${OUT} (version ${sha}); ${notRun.length} NOT RUN`);
