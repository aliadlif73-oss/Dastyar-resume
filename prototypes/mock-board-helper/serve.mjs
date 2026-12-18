import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const fixtures = new Map([
  ['/', ['index.html','text/html']],
  ['/demo.mjs', ['demo.mjs','text/javascript']],
  ['/sample.mjs', ['sample.mjs','text/javascript']],
]);
export function fixtureServer() {
  return createServer(async (req,res) => {
    const asset = fixtures.get(req.url);
    if (req.method !== 'GET' || !asset) return res.writeHead(404).end();
    const [file,mime] = asset;
    try {
      const content = await readFile(new URL(file,import.meta.url));
      res.writeHead(200, {
        'Content-Type': `${mime}; charset=utf-8`,
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'none'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
        'Cache-Control':'no-store',
        'X-Content-Type-Options':'nosniff',
      }).end(content);
    } catch {res.writeHead(500).end();}
  });
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const port = Number(process.env.PORT ?? 4100);
  fixtureServer().listen(port,'127.0.0.1',() => console.log(`http://127.0.0.1:${port}/`));
}
