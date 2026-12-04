// Stamp the published site's own script and data URLs with the commit, so browsers never mix a
// cached old file with a new one after an update.   node scripts/stamp.mjs _site <version>
// (From the sister tool's script, without its library and service-worker parts.)
//
// Every quoted string in the site's .js and .html files that is a whole site-relative path to a .js or .json
// file gets ?v=<version>, whatever uses it: import, fetch, getJSON, new Worker, src=. Library names
// (three, three/addons/...) and full URLs are left alone. test/test_site.mjs checks the result.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [dir, ver] = process.argv.slice(2);
// quotes include backticks: a template literal can name a file too
export const SITE_PATH = /(['"`])((?:\.{1,2}\/)*(?:[\w${}()-]+\/)*[\w${}()-]+\.(?:js|json))\1/g;
export const isLibrary = (p) => /^three(\/|$)/.test(p);
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));

if (dir && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {   // not when build_site.mjs imports the regex
  if (!ver) { console.error('usage: node scripts/stamp.mjs <site folder> <version>'); process.exit(1); }
  let n = 0;
  for (const f of walk(dir).filter((f) => /\.(js|html)$/.test(f))) {
    const s = fs.readFileSync(f, 'utf8');
    const t = s.replace(SITE_PATH, (m, q, p) => (isLibrary(p) ? m : `${q}${p}?v=${ver}${q}`));
    if (t !== s) { fs.writeFileSync(f, t); n++; }
  }
  console.log(`stamped ${n} files with ?v=${ver}`);
}
