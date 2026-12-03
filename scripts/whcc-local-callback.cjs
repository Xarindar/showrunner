const { readFileSync } = require('node:fs');
const { createServer } = require('node:https');
const { request } = require('node:http');

const [keyPath, certPath] = process.argv.slice(2);
if (!keyPath || !certPath) throw new Error('Usage: node scripts/whcc-local-callback.cjs <TLS key> <TLS certificate>');

createServer({ key: readFileSync(keyPath), cert: readFileSync(certPath) }, (req, res) => {
  const url = new URL(req.url, 'https://127.0.0.1:3443');
  if (req.method !== 'GET' || url.pathname !== '/api/prints/editor-return') {
    res.writeHead(404).end();
    return;
  }

  const upstream = request({ hostname: 'localhost', port: 3100, path: url.pathname + url.search, method: 'GET' }, response => {
    res.writeHead(response.statusCode, response.headers);
    response.pipe(res);
  });
  upstream.on('error', () => res.writeHead(502).end('The local Showrunner server is unavailable.'));
  upstream.end();
}).listen(3443, '127.0.0.1', () => console.log('WHCC callback listening at https://127.0.0.1:3443'));
