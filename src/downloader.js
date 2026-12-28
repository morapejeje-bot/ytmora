import { execFile } from 'child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs';
import path from 'path';
import crypto from 'crypto';
import { promisify } from 'util';
import { tmpdir } from 'os';

const execFileAsync = promisify(execFile);

export const QUALITY_PRESETS = {
  '480': 480,
  '720': 720,
  '1080': 1080,
  '4k': 2160,
  best: null
};

function ytdlpRunner() {
  const candidates = [
    process.env.YTMORA_YTDLP,
    '/home/container/.local/bin/yt-dlp',
    process.env.HOME ? path.join(process.env.HOME, '.local/bin/yt-dlp') : null,
    '/usr/local/bin/yt-dlp',
    '/usr/bin/yt-dlp'
  ].filter(Boolean);

  for (const c of candidates) {
    if (existsSync(c)) return { cmd: c, prefix: [] };
  }
  return { cmd: 'python3', prefix: ['-m', 'yt_dlp'] };
}

export function normalizeTarget(input) {
  const s = String(input || '').trim();
  if (!s) return '';
  if (/^(https?:\/\/|ytsearch\d*:)/i.test(s)) return s;
  return `ytsearch5:${s}`;
}

function fmtDuration(sec) {
  if (!sec) return '?';
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const p = n => String(n).padStart(2, '0');
  return h ? `${p(h)}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
}

function fmtBytes(n) {
  if (!n) return '?';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0, v = Number(n);
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(1)}${u[i]}`;
}

function collectHeights(info) {
  const set = new Set();
  if (Array.isArray(info.entries)) {
    for (const e of info.entries) if (e) for (const h of collectHeights(e)) set.add(h);
  }
  for (const f of info.formats || []) if (f.height) set.add(f.height);
  return set;
}

async function runYtdlp(args) {
  const { cmd, prefix } = ytdlpRunner();
  try {
    const { stdout } = await execFileAsync(cmd, [...prefix, '--js-runtimes', 'node', ...args], {
      maxBuffer: 1024 * 1024 * 50,
      timeout: 15 * 60 * 1000
    });
    return stdout;
  } catch (e) {
    const msg = (e.stderr || e.message || String(e)).trim().slice(0, 500);
    throw new Error(msg);
  }
}

async function resolveSearch(query) {
  const rawOut = await runYtdlp([
    '--flat-playlist',
    '--dump-single-json',
    '--no-warnings',
    '--no-call-home',
    '--no-check-certificates',
    `ytsearch5:${query}`
  ]);
  const raw = JSON.parse(rawOut);
  const entries = Array.isArray(raw.entries) ? raw.entries : [];
  const vid = entries.find(e => {
    const u = e.url || e.webpage_url || '';
    return /watch\?v=|youtu\.be\//.test(u) && !u.includes('list=');
  }) || entries.find(e => e.ie_key === 'Youtube' && e.id);

  if (!vid) throw new Error(`Video tidak ditemukan untuk: ${query}`);
  if (/^https?:\/\//.test(vid.url || '')) return vid.url;
  return `https://www.youtube.com/watch?v=${vid.id}`;
}

export function detectKind(buf) {
  if (!buf || buf.length < 12) return 'invalid';
  const head = buf.subarray(0, 12);
  const ascii = head.toString('latin1');

  if (ascii.startsWith('ID3')) return 'mp3';
  if (head[0] === 0xff && (head[1] & 0xe0) === 0xe0) return 'mp3';
  if (ascii.slice(4, 8) === 'ftyp') return 'mp4';
  if (ascii.startsWith('OggS')) return 'ogg';
  if (ascii.startsWith('RIFF')) return 'wav';
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return 'webm';
  if (ascii.startsWith('fLaC')) return 'flac';

  const start = buf.subarray(0, 200).toString('utf8').trimStart();
  if (start.startsWith('<') || start.startsWith('{')) return 'text';

  return 'unknown';
}

export async function ensureMp3(buffer) {
  const kind = detectKind(buffer);
  if (kind === 'invalid' || kind === 'text') {
    const hint = kind === 'text' ? buffer.subarray(0, 120).toString('utf8').replace(/\s+/g, ' ') : '';
    throw new Error(`file audio bukan audio (link expired/diblok). ${hint}`.trim());
  }

  const id = crypto.randomBytes(6).toString('hex');
  const inPath = path.join(tmpdir(), `ytm_${id}.${kind === 'unknown' ? 'bin' : kind}`);
  const outPath = path.join(tmpdir(), `ytm_${id}.mp3`);

  try {
    writeFileSync(inPath, buffer);
    await execFileAsync('ffmpeg', [
      '-y', '-i', inPath,
      '-vn', '-map_metadata', '-1',
      '-c:a', 'libmp3lame',
      '-b:a', '128k',
      '-ar', '44100',
      '-ac', '2',
      outPath
    ], { maxBuffer: 1024 * 1024 * 20 });

    if (!existsSync(outPath)) throw new Error('hasil konversi tidak ada');
    const out = readFileSync(outPath);
    if (out.length < 5000) throw new Error('hasil konversi terlalu kecil / rusak');
    return out;
  } finally {
    rmSync(inPath, { force: true });
    rmSync(outPath, { force: true });
  }
}

export async function convertVideoToWaMp4(inputPath, outDir) {
  const outPath = path.join(outDir, `wa_${Date.now()}_${crypto.randomBytes(3).toString('hex')}.mp4`);
  await execFileAsync('ffmpeg', [
    '-y', '-i', inputPath,
    '-map', '0:v:0',
    '-map', '0:a?',
    '-c:v', 'libx264',
    '-preset', 'veryfast',
    '-crf', '24',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '128k',
    '-movflags', '+faststart',
    outPath
  ], { maxBuffer: 1024 * 1024 * 50, timeout: 10 * 60 * 1000 });
  return outPath;
}

export async function getInfo(urlOrQuery) {
  let target = String(urlOrQuery || '').trim();
  if (!target) return { ok: false, error: 'Query/URL kosong' };

  try {
    const isUrl = /^https?:\/\//i.test(target);
    if (!isUrl) {
      target = await resolveSearch(target);
    }

    const args = [
      '--dump-single-json',
      '--skip-download',
      '--no-warnings',
      '--no-call-home',
      '--no-check-certificates',
      '--no-playlist',
      target
    ];

    const out = await runYtdlp(args);
    const info = JSON.parse(out);

    const isPlaylist = !!info.entries && ['playlist', 'multi_video'].includes(info._type);
    const heights = [...collectHeights(info)].sort((a, b) => a - b);
    const maxh = heights.length ? Math.max(...heights) : 0;

    const available = [];
    for (const [k, v] of Object.entries(QUALITY_PRESETS)) {
      if (v === null) available.push(maxh ? `best (max ${maxh}p)` : 'best');
      else if (maxh >= v) available.push(k);
    }

    const entries = [];
    if (isPlaylist) {
      (info.entries || []).forEach((e, i) => {
        if (!e) return;
        entries.push({
          index: i + 1,
          id: e.id,
          title: e.title || '?',
          duration: fmtDuration(e.duration),
          duration_seconds: e.duration || null,
          webpage_url: e.webpage_url || e.url || null
        });
      });
    }

    const title = info.title || '?';
    const channel = info.channel || info.uploader || '?';
    const duration = fmtDuration(info.duration);
    const views = info.view_count || 0;
    const upload_date = info.upload_date || '?';
    const thumbnail = info.thumbnail || null;
    const subs = Object.keys(info.subtitles || {});

    const fallbackLines = [
      `🎬 ${title}`,
      `Channel: ${channel}`,
      `Durasi: ${duration}`
    ];
    if (isPlaylist) fallbackLines.push(`Playlist: ${entries.length} item`);
    else {
      fallbackLines.push(`Views: ${views.toLocaleString('id-ID')}`);
      fallbackLines.push(`Upload: ${upload_date}`);
    }
    fallbackLines.push(`Kualitas tersedia: ${available.join(', ') || '?'}`);

    return {
      ok: true,
      type: isPlaylist ? 'playlist' : 'video',
      title,
      channel,
      duration,
      duration_seconds: info.duration || null,
      views,
      upload_date,
      thumbnail,
      webpage_url: info.webpage_url || target,
      is_playlist: isPlaylist,
      entry_count: isPlaylist ? entries.length : 1,
      entries,
      max_height: maxh,
      available_qualities: available,
      subtitles: subs,
      fallback_text: fallbackLines.join('\n')
    };
  } catch (e) {
    return { ok: false, error: String(e.message || e).slice(0, 400) };
  }
}

export async function download(urlOrQuery, opts = {}) {
  let target = String(urlOrQuery || '').trim();
  if (!target) return { ok: false, total: 0, success: [], failed: ['Query/URL kosong'] };

  const quality = String(opts.quality || '1080');
  const audio = !!opts.audio;
  const outDir = opts.output || path.join(process.cwd(), 'downloads');

  try {
    const isUrl = /^https?:\/\//i.test(target);
    if (!isUrl) {
      target = await resolveSearch(target);
    }

    mkdirSync(outDir, { recursive: true });
    const tag = `ytm_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

    let format;
    if (audio) {
      format = 'bestaudio/best';
    } else {
      const h = quality === 'best' ? null : (QUALITY_PRESETS[quality] ?? 1080);
      format = h === null
        ? 'bestvideo[vcodec^=avc1]+bestaudio[ext=m4a]/bestvideo+bestaudio/best'
        : `bestvideo[height<=${h}][vcodec^=avc1]+bestaudio[ext=m4a]/bestvideo[height<=${h}]+bestaudio/best[height<=${h}]/best`;
    }

    const args = [
      '-f', format,
      '--no-playlist',
      '--no-warnings',
      '--no-progress',
      '--no-call-home',
      '--no-check-certificates',
      '-o', `${outDir}/${tag}_%(title).60s.%(ext)s`,
      '--print-json'
    ];

    if (!audio) args.push('--merge-output-format', 'mp4');
    args.push(target);

    const out = await runYtdlp(args);
    const lines = out.split(/\r?\n/).filter(l => l.trim().startsWith('{'));
    if (!lines.length) return { ok: false, total: 0, success: [], failed: ['Tidak ada output JSON dari yt-dlp'] };

    const info = JSON.parse(lines[lines.length - 1]);
    let filepath = info.requested_downloads?.[0]?.filepath || info._filename || null;

    if (!filepath || !existsSync(filepath)) {
      const candidates = readdirSync(outDir)
        .filter(f => f.startsWith(tag) && !f.endsWith('.part'))
        .map(f => ({ f, full: path.join(outDir, f), t: statSync(path.join(outDir, f)).mtimeMs }))
        .sort((a, b) => b.t - a.t);
      filepath = candidates[0]?.full || null;
    }

    if (!filepath || !existsSync(filepath)) {
      return { ok: false, total: 0, success: [], failed: ['File hasil download tidak ditemukan'] };
    }

    const rawPath = filepath;
    if (opts.prepare !== false) {
      if (audio) {
        const mp3Buf = await ensureMp3(readFileSync(rawPath));
        const mp3Path = path.join(outDir, `${tag}_wa.mp3`);
        writeFileSync(mp3Path, mp3Buf);
        rmSync(rawPath, { force: true });
        filepath = mp3Path;
      } else {
        const waPath = await convertVideoToWaMp4(rawPath, outDir);
        rmSync(rawPath, { force: true });
        filepath = waPath;
      }
    }

    const stat = statSync(filepath);
    const item = {
      id: info.id,
      title: info.title || '?',
      channel: info.channel || info.uploader || null,
      quality: audio ? 'audio' : (info.height ? `${info.height}p` : (quality === 'best' ? `${info.height || '?'}p` : `${quality}p`)),
      height: info.height || null,
      duration: fmtDuration(info.duration),
      duration_seconds: info.duration || null,
      size: fmtBytes(stat.size),
      size_bytes: stat.size,
      filepath,
      raw_filepath: rawPath,
      webpage_url: info.webpage_url || target
    };

    return {
      ok: true,
      total: 1,
      success_count: 1,
      failed_count: 0,
      success: [item],
      failed: []
    };
  } catch (e) {
    return {
      ok: false,
      total: 0,
      success_count: 0,
      failed_count: 1,
      success: [],
      failed: [String(e.message || e).slice(0, 400)]
    };
  }
}
