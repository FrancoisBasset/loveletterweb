import { createServer } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { createLocalDB } from './local-db.mjs';
import './build.mjs';

const { default: site } = await import('../dist/server/index.js');
const { values } = parseArgs({ options: { host: { type: 'string' }, port: { type: 'string' } }, strict: false });
mkdirSync('.sites-runtime', { recursive: true });
const env = { DB: createLocalDB('.sites-runtime/preview.sqlite') };
const port = Number(values.port || process.env.PORT || 5173);
createServer(async (req, res) => {
  try {
    const origin = (req.headers['x-forwarded-proto'] || 'http') + '://' + (req.headers['x-forwarded-host'] || req.headers.host);
    const url = new URL(req.url, origin);
    if (url.pathname === '/tests/browser-session.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(readFileSync(new URL('../tests/browser-session.html', import.meta.url)));
      return;
    }
    const request = new Request(url, {
      method: req.method, headers: req.headers,
      ...(['GET', 'HEAD'].includes(req.method) ? {} : { body: req, duplex: 'half' }),
    });
    const response = await site.fetch(request, env);
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (error) {
    console.error(error.message);
    res.writeHead(500).end('Erreur du serveur local.');
  }
}).listen(port, typeof values.host === 'string' ? values.host : '0.0.0.0', () => console.log('Love Letter · port ' + port));
