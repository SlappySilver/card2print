// Serves this folder (or `root`) on 127.0.0.1 (default port 8123; PORT=0 picks a free one). `node serve.mjs`, or import { serve }.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.png': 'image/png' };

export function serve(port = 8123, root = ROOT, prefix = '/') {   // prefix: serve only under it, like a project site on GitHub Pages
  const srv = http.createServer((req, res) => {
    const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (!u.startsWith(prefix)) { res.writeHead(404).end('not found'); return; }
    const p = path.join(root, u.slice(prefix.length - 1).replace(/\/$/, '/index.html'));
    if (!p.startsWith(root) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' }).end(fs.readFileSync(p));
  });
  return new Promise((ok) => srv.listen(port, '127.0.0.1', () => ok(srv)));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const srv = await serve(+(process.env.PORT ?? 8123));
  console.log(`Card2Print at http://127.0.0.1:${srv.address().port}/`);
}
