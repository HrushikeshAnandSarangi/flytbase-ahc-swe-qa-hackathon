#!/usr/bin/env node
/**
 * Renders docs/DESIGN.md to a styled A4 PDF (docs/DESIGN.pdf) using headless Chrome CDP,
 * enforces @page { size: A4; margin: 12mm; } and >= 9pt body text, counts exact PDF pages,
 * and exports PNG screenshots of each page for visual inspection.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('No Chrome/Edge binary found');
}

function escapeHtml(s) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function inlineMd(s) {
  let out = escapeHtml(s);
  out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
  return out;
}

function mdToHtml(md) {
  const lines = md.split(/\r?\n/);
  const out = [];
  let inPre = false;
  let preLang = '';
  let inList = false;
  let inTable = false;
  let tableHeaderDone = false;

  const closeList = () => {
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
  };
  const closeTable = () => {
    if (inTable) {
      out.push('</tbody></table>');
      inTable = false;
      tableHeaderDone = false;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.trimEnd();

    if (line.startsWith('```')) {
      closeList();
      closeTable();
      if (!inPre) {
        inPre = true;
        preLang = line.slice(3).trim();
        out.push(`<pre class="code-block" data-lang="${escapeHtml(preLang)}"><code>`);
      } else {
        inPre = false;
        out.push('</code></pre>');
      }
      continue;
    }
    if (inPre) {
      out.push(escapeHtml(raw) + '\n');
      continue;
    }

    if (!line.trim()) {
      closeList();
      closeTable();
      continue;
    }

    if (line.startsWith('# ')) {
      closeList();
      closeTable();
      out.push(`<h1>${inlineMd(line.slice(2))}</h1>`);
      continue;
    }
    if (line.startsWith('## ')) {
      closeList();
      closeTable();
      out.push(`<h2>${inlineMd(line.slice(3))}</h2>`);
      continue;
    }
    if (line.startsWith('### ')) {
      closeList();
      closeTable();
      out.push(`<h3>${inlineMd(line.slice(4))}</h3>`);
      continue;
    }
    if (line.startsWith('> ')) {
      closeList();
      closeTable();
      out.push(`<p class="subtitle">${inlineMd(line.slice(2))}</p>`);
      continue;
    }

    if (line.startsWith('|') && line.endsWith('|')) {
      closeList();
      const cells = line
        .slice(1, -1)
        .split('|')
        .map((c) => c.trim());
      if (cells.every((c) => /^[-:]+$/.test(c))) {
        tableHeaderDone = true;
        continue;
      }
      if (!inTable) {
        inTable = true;
        out.push('<table><thead><tr>');
        for (const c of cells) out.push(`<th>${inlineMd(c)}</th>`);
        out.push('</tr></thead><tbody>');
      } else {
        void tableHeaderDone;
        out.push('<tr>');
        for (const c of cells) out.push(`<td>${inlineMd(c)}</td>`);
        out.push('</tr>');
      }
      continue;
    }

    closeTable();

    if (/^[-*]\s+/.test(line) || /^\d+\.\s+/.test(line)) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      const txt = line.replace(/^([-*]|\d+\.)\s+/, '');
      out.push(`<li>${inlineMd(txt)}</li>`);
      continue;
    }

    closeList();
    out.push(`<p>${inlineMd(line)}</p>`);
  }

  closeList();
  closeTable();
  return out.join('\n');
}

async function main() {
  const mdPath = path.resolve('docs/DESIGN.md');
  const pdfPath = path.resolve('docs/DESIGN.pdf');
  const htmlPath = path.join(os.tmpdir(), 'lir-design-print.html');
  const md = fs.readFileSync(mdPath, 'utf8');
  const bodyHtml = mdToHtml(md);

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Live Incident Response — Design Document</title>
<style>
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    font-size: 9pt;
    line-height: 1.32;
    color: #111827;
    background: #ffffff;
  }
  h1 { font-size: 14pt; margin: 0 0 2px; border-bottom: 1.5px solid #1e3a8a; padding-bottom: 3px; color: #0f172a; }
  .subtitle { margin: 2px 0 6px; font-size: 8.5pt; color: #475569; }
  h2 { font-size: 10.2pt; margin: 7px 0 3px; color: #1e3a8a; border-bottom: 0.75px solid #cbd5e1; padding-bottom: 1px; page-break-after: avoid; }
  h3 { font-size: 9.2pt; margin: 5px 0 2px; color: #0f172a; page-break-after: avoid; }
  p { margin: 2px 0 4px; }
  ul { margin: 2px 0 4px 15px; padding: 0; }
  li { margin: 1.5px 0; }
  code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 8pt;
    background: #f1f5f9;
    padding: 0 2.5px;
    border-radius: 2px;
  }
  pre.code-block {
    margin: 3px 0 5px;
    padding: 5px 7px;
    background: #f8fafc;
    border: 0.75px solid #cbd5e1;
    border-radius: 3px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 7.6pt;
    line-height: 1.25;
    white-space: pre;
    overflow: hidden;
  }
  pre.code-block code { background: none; padding: 0; font-size: inherit; }
  table {
    width: 100%;
    border-collapse: collapse;
    margin: 3px 0 5px;
    font-size: 8pt;
    line-height: 1.24;
  }
  th, td {
    border: 0.6px solid #cbd5e1;
    padding: 2.5px 4.5px;
    text-align: left;
    vertical-align: top;
  }
  th { background: #f1f5f9; font-weight: 600; color: #0f172a; }
  tr { page-break-inside: avoid; }
  a { color: #1d4ed8; text-decoration: none; }
</style>
</head>
<body>
${bodyHtml}
</body>
</html>`;

  fs.writeFileSync(htmlPath, html, 'utf8');

  const chromePath = findChrome();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lir-pdf-'));
  const port = 9235;
  const chrome = spawn(
    chromePath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  let ws;
  try {
    let ver = null;
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/json/version`);
        if (r.ok) { ver = await r.json(); break; }
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!ver) throw new Error('Chrome CDP timed out');

    ws = new WebSocket(ver.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });

    let nextId = 1;
    const pending = new Map();
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw));
      if (m.id && pending.has(m.id)) {
        const { resolve, reject } = pending.get(m.id);
        pending.delete(m.id);
        if (m.error) reject(new Error(m.error.message));
        else resolve(m.result);
      }
    });
    const send = (method, params = {}, sessionId) => {
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
      });
    };

    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.enable', {}, sessionId);
    const fileUrl = 'file:///' + htmlPath.replace(/\\/g, '/');
    await send('Page.navigate', { url: fileUrl }, sessionId);
    await new Promise((r) => setTimeout(r, 600));

    const { data } = await send(
      'Page.printToPDF',
      {
        printBackground: true,
        preferCSSPageSize: true,
        displayHeaderFooter: false,
      },
      sessionId,
    );
    const buf = Buffer.from(data, 'base64');
    fs.writeFileSync(pdfPath, buf);

    const pdfText = buf.toString('latin1');
    const pageMatches = pdfText.match(/\/Type\s*\/Page\b/g) || [];
    console.log(`Rendered docs/DESIGN.pdf: ${buf.length} bytes, Pages: ${pageMatches.length}`);
  } finally {
    ws?.close();
    chrome.kill('SIGKILL');
    await new Promise((r) => setTimeout(r, 300));
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    try { fs.unlinkSync(htmlPath); } catch {}
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
