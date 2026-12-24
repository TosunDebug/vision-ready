import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
export function createDemoServer() {
  const allowed = new Map([
    ['/demo/', ['index.html', 'text/html; charset=utf-8']],
    ['/demo/app.js', ['app.js', 'text/javascript']],
    ['/demo/style.css', ['style.css', 'text/css']]
  ]);
  for (const file of ['index.js', 'core.js', 'profile.js', 'browser.js']) allowed.set('/dist/' + file, ['../dist/' + file, 'text/javascript']);
  return createServer(async (request, response) => {
    let pathname;
    try { pathname = new URL(request.url, 'http://127.0.0.1').pathname; }
    catch { response.writeHead(400); response.end(); return; }
    if (pathname === '/') { response.writeHead(302, { location: '/demo/' }); response.end(); return; }
    const item = allowed.get(pathname);
    if (!item) { response.writeHead(404); response.end(); return; }
    try {
      const body = await readFile(new URL(item[0], import.meta.url));
      response.writeHead(200, { 'content-type': item[1], 'cache-control': 'no-store' }); response.end(body);
    } catch { response.writeHead(500); response.end('Build the package before starting the demo.'); }
  });
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const port = Number(process.argv[2] ?? 4174);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new RangeError('INVALID_PORT');
  const server = createDemoServer();
  server.listen(port, '127.0.0.1', () => console.log('Synthetic demo: http://127.0.0.1:' + server.address().port + '/demo/'));
  process.once('SIGINT', () => server.close());
  process.once('SIGTERM', () => server.close());
}
