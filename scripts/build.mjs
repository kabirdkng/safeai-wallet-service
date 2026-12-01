import { mkdir, writeFile } from 'node:fs/promises';

await mkdir('dist', { recursive: true });
await writeFile('dist/index.html', `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>SafeAI Wallet API</title>
  <style>
    body { max-width: 760px; margin: 4rem auto; padding: 0 1.25rem; font: 16px/1.6 system-ui, sans-serif; color: #17202a; }
    h1 { line-height: 1.15; } code { background: #f1f4f7; padding: .15rem .35rem; border-radius: 4px; }
    .status { padding: .8rem 1rem; border: 1px solid #ccd4dc; border-radius: 8px; }
  </style>
</head>
<body>
  <h1>SafeAI Wallet API</h1>
  <p>A small HTTP API for accounts and transfers in integer paise.</p>
  <p class="status">Health: <span id="health">checking</span></p>
  <h2>Endpoints</h2>
  <ul>
    <li><code>POST /api/accounts</code> — create an account</li>
    <li><code>GET /api/accounts/:id</code> — read its balance</li>
    <li><code>POST /api/accounts/:id/deposits</code> — deposit paise</li>
    <li><code>POST /api/transfers</code> — transfer paise</li>
    <li><code>GET /api/health</code> — service health</li>
  </ul>
  <p><a href="/api/health">Open the health endpoint</a></p>
  <script>
    fetch('/api/health').then(r => r.json()).then(v => {
      document.querySelector('#health').textContent = v.status || 'unavailable';
    }).catch(() => { document.querySelector('#health').textContent = 'unavailable'; });
  </script>
</body>
</html>\n`);
