#!/usr/bin/env node
import { getInfo, download } from '../src/downloader.js';
import { a2uiWidget } from '../src/a2ui.js';

const args = process.argv.slice(2);
const cmd = args[0];

function out(obj) {
  console.log(JSON.stringify(obj, null, 2));
}

if (!args.length || cmd === '-h' || cmd === '--help') {
  console.log(`ytmora "judul atau url"           Download default 1080p
ytmora -f 720 "judul atau url"     Pilih kualitas 480/720/1080/4k/best
ytmora -a "judul atau url"         Ekstrak audio MP3
ytmora info "judul atau url"       Info video (JSON)
ytmora a2ui-widget "judul/url"     Payload widget A2UI (JSON)
ytmora dl 720 "judul atau url"     Download kualitas tertentu`);
  process.exit(0);
}

if (cmd === '--version' || cmd === '-v') {
  out({ ok: true, version: '0.3.0' });
  process.exit(0);
}

async function main() {
  if (cmd === 'info') {
    const q = args.slice(1).join(' ').trim();
    const res = await getInfo(q);
    out(res);
    process.exit(res.ok ? 0 : 1);
  }
  if (cmd === 'a2ui-widget') {
    const rest = args.slice(1);
    const words = [];
    let prefix = '.';
    let command = 'ytmora';
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === '--prefix') { prefix = rest[++i] || '.'; continue; }
      if (rest[i] === '--cmd') { command = rest[++i] || 'ytmora'; continue; }
      if (rest[i] === '-f' || rest[i] === '--quality') { i++; continue; }
      words.push(rest[i]);
    }
    const res = await a2uiWidget(words.join(' ').trim(), { prefix, cmd: command });
    out(res);
    process.exit(res.ok ? 0 : 1);
  }
  if (cmd === 'dl') {
    const quality = args[1];
    const q = args.slice(2).join(' ').trim();
    const res = await download(q, { quality });
    out(res);
    process.exit(res.ok ? 0 : 2);
  }

  let quality = '1080';
  let audio = false;
  const words = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-f' || args[i] === '--quality') { quality = args[++i]; continue; }
    if (args[i] === '-a' || args[i] === '--audio') { audio = true; continue; }
    words.push(args[i]);
  }
  const q = words.join(' ').trim();
  if (!q) {
    console.error('Masukkan judul atau URL');
    process.exit(1);
  }
  const res = await download(q, { quality, audio });
  out(res);
  process.exit(res.ok ? 0 : 2);
}

main();
