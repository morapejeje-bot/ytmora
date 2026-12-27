import youtubeDl from 'youtube-dl-exec';
import { existsSync, mkdirSync } from 'fs';
import path from 'path';

export const QUALITY_PRESETS = {
  '480': 480,
  '720': 720,
  '1080': 1080,
  '4k': 2160,
  best: null
};

export function normalizeTarget(input) {
  const s = String(input || '').trim();
  if (!s) return '';
  if (/^(https?:\/\/|ytsearch\d*:)/i.test(s)) return s;
  return `ytsearch1:${s}`;
}

function fmtDuration(s) {
  if (!s) return '?';
  s = Math.floor(s);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const p = n => String(n).padStart(2, '0');
  return h ? `${p(h)}:${p(m)}:${p(sec)}` : `${p(m)}:${p(sec)}`;
}

function fmtBytes(n) {
  if (!n) return '?';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = Number(n);
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(1)}${u[i]}`;
}

function collectHeights(info) {
  const set = new Set();
  if (Array.isArray(info.entries)) {
    for (const e of info.entries) {
      if (e) for (const h of collectHeights(e)) set.add(h);
    }
  }
  for (const f of info.formats || []) {
    if (f.height) set.add(f.height);
  }
  return set;
}

export async function getInfo(urlOrQuery) {
  const target = normalizeTarget(urlOrQuery);
  if (!target) return { ok: false, error: 'Query/URL kosong' };

  try {
    const isSearch = /^ytsearch/i.test(target);
    const raw = await youtubeDl(target, {
      dumpSingleJson: true,
      skipDownload: true,
      noWarnings: true,
      noCallHome: true,
      noCheckCertificates: true,
      ...(isSearch ? { noPlaylist: true } : {})
    });

    const info = isSearch && Array.isArray(raw.entries) && raw.entries[0] ? raw.entries[0] : raw;

    const isPlaylist = !isSearch && !!info.entries && ['playlist', 'multi_video'].includes(info._type);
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
      webpage_url: info.webpage_url || urlOrQuery,
      is_playlist: isPlaylist,
      entry_count: isPlaylist ? entries.length : 1,
      entries,
      max_height: maxh,
      available_qualities: available,
      subtitles: subs,
      fallback_text: fallbackLines.join('\n'),
      query: isSearch ? urlOrQuery : undefined
    };
  } catch (e) {
    return { ok: false, error: String(e.message || e).slice(0, 400) };
  }
}

export async function download(urlOrQuery, opts = {}) {
  const target = normalizeTarget(urlOrQuery);
  if (!target) return { ok: false, total: 0, success: [], failed: ['Query/URL kosong'] };

  const quality = String(opts.quality || '1080');
  const audio = !!opts.audio;
  const audioFormat = opts.audioFormat || 'mp3';
  const mergeFormat = opts.mergeFormat || 'mp4';
  const outDir = opts.output || path.join(process.cwd(), 'downloads');
  const playlist = !!opts.playlist;
  const isSearch = /^ytsearch/i.test(target);

  mkdirSync(outDir, { recursive: true });

  let format;
  if (audio) {
    format = 'bestaudio/best';
  } else {
    const h = QUALITY_PRESETS[quality] ?? 1080;
    format = h === null
      ? 'bestvideo+bestaudio/best'
      : `bestvideo[height<=${h}]+bestaudio/best[height<=${h}]/bestvideo+bestaudio/best`;
  }

  const flags = {
    format,
    mergeOutputFormat: mergeFormat,
    output: playlist && !isSearch
      ? `${outDir}/%(playlist_index)s - %(title)s.%(ext)s`
      : `${outDir}/%(title)s.%(ext)s`,
    printJson: true,
    noWarnings: true,
    noProgress: true,
    retries: 10,
    fragmentRetries: 10,
    socketTimeout: 15,
    ignoreErrors: true,
    ...(playlist && !isSearch ? { yesPlaylist: true } : {}),
    ...(isSearch ? { noPlaylist: true } : {})
  };

  if (audio) {
    flags.extractAudio = true;
    flags.audioFormat = audioFormat;
    flags.audioQuality = '0';
  }
  if (opts.subs) {
    flags.writeSubs = true;
    flags.writeAutoSubs = true;
    flags.subLangs = opts.subLangs || 'en';
    flags.embedSubs = true;
  }
  if (opts.thumbnail) {
    flags.writeThumbnail = true;
    flags.embedThumbnail = true;
  }
  if (opts.metadata) flags.embedMetadata = true;
  if (opts.sponsorblock) flags.sponsorblockRemove = opts.sponsorblock;
  if (opts.aria2c) flags.externalDownloader = 'aria2c';
  if (opts.cookies) flags.cookies = opts.cookies;

  try {
    const rawInfo = await youtubeDl(target, flags);
    const info = isSearch && Array.isArray(rawInfo.entries) && rawInfo.entries[0] ? rawInfo.entries[0] : rawInfo;
    const list = Array.isArray(info.entries) ? info.entries : [info];
    const success = [];
    const failed = [];

    for (const e of list) {
      if (!e) continue;
      let filepath = e.requested_downloads?.[0]?.filepath || e._filename || null;
      if (!filepath && e.title && e.ext) {
        const cand = path.join(outDir, `${e.title}.${e.ext}`);
        if (existsSync(cand)) filepath = cand;
      }
      success.push({
        id: e.id,
        title: e.title || '?',
        channel: e.channel || e.uploader || null,
        quality: e.height ? `${e.height}p` : 'audio',
        height: e.height || null,
        duration: fmtDuration(e.duration),
        duration_seconds: e.duration || null,
        size: fmtBytes(e.filesize || e.filesize_approx),
        size_bytes: e.filesize || e.filesize_approx || null,
        filepath,
        webpage_url: e.webpage_url || null
      });
    }

    return {
      ok: success.length > 0,
      total: list.length,
      success_count: success.length,
      failed_count: failed.length,
      success,
      failed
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
