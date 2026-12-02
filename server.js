'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const PORT = parseInt(process.env.PORT, 10) || 3000;
const ROOT = __dirname;
const PUBLIC = new Set(['index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'service-worker.js']);
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8'
};
const SECURITY = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
};
function send(res, code, headers, body) {
  res.writeHead(code, Object.assign({}, SECURITY, headers));
  res.end(body);
}
const server = http.createServer((req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { Allow: 'GET, HEAD' }, 'Method Not Allowed');
    let p;
    try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch (e) { return send(res, 400, {}, 'Bad Request'); }
    if (p.includes('\0')) return send(res, 400, {}, 'Bad Request');
    // Application routes (hash routing is used client-side, so "/" is the only HTML route).
    if (p === '/' || p === '/index.html') p = '/index.html';
    else if (!path.extname(p)) p = '/index.html'; // extensionless route -> app shell
    const rel = path.normalize(p).replace(/^[\\/]+/, '');
    const allowed = PUBLIC.has(rel) || /^icons[\\/][\w.-]+\.png$/.test(rel);
    if (!allowed) return send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Not Found');
    const file = path.join(ROOT, rel);
    fs.readFile(file, (err, data) => {
      if (err) return send(res, err.code === 'ENOENT' ? 404 : 500, { 'Content-Type': 'text/plain; charset=utf-8' }, err.code === 'ENOENT' ? 'Not Found' : 'Server Error');
      const h = { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' };
      // Service worker and shell must always revalidate so updates are picked up.
      h['Cache-Control'] = rel === 'service-worker.js' || rel === 'index.html' || rel === 'manifest.webmanifest' ? 'no-cache' : 'public, max-age=0, must-revalidate';
      if (rel === 'service-worker.js') h['Service-Worker-Allowed'] = '/';
      send(res, 200, h, req.method === 'HEAD' ? undefined : data);
    });
  } catch (e) {
    send(res, 500, { 'Content-Type': 'text/plain; charset=utf-8' }, 'Server Error');
  }
});
server.on('error', (e) => { console.error('Server error:', e.message); process.exit(1); });
server.listen(PORT, () => console.log(`TikTok Execution OS running at http://localhost:${PORT}`));
