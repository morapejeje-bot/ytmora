import crypto from 'crypto';
import { QUALITY_PRESETS, getInfo } from './downloader.js';

export function buildA2UIWidget(info, opts = {}) {
  const prefix = opts.prefix || '.';
  const cmd = opts.cmd || 'ytmora';
  const uuid = crypto.randomUUID();
  const imageUrl = opts.image || info.thumbnail || 'https://c.termai.cc/i178/fBd.jpg';

  const title = `🎬 ${info.title}`;
  const subtitle = info.channel || '';
  const body = info.fallback_text || '';
  const fields = [
    { label: 'Kualitas', value: (info.available_qualities || []).join(', ') || '?' },
    { label: 'Durasi', value: info.duration || '?' },
    { label: 'Tipe', value: info.type || 'video' }
  ];
  const fieldsText = fields.map(f => `${f.label}: ${f.value}`).join('\n');

  const components = [
    { id: 'root', component: 'Column', children: ['card_1'] },
    { id: 'image_0', component: 'Image', url: imageUrl, variant: 'header', fit: 'cover' },
    { id: 'text_title', component: 'Text', text: title, variant: 'body' },
    { id: 'text_subtitle', component: 'Text', text: subtitle, variant: 'caption' },
    { id: 'text_body', component: 'Text', text: body, variant: 'caption' },
    { id: 'divider_1', component: 'Divider' },
    { id: 'text_fields', component: 'Text', text: fieldsText, variant: 'body' },
    {
      id: 'column_2',
      component: 'Column',
      children: ['image_0', 'text_title', 'text_subtitle', 'text_body', 'divider_1', 'text_fields']
    },
    { id: 'card_1', component: 'Card', child: 'column_2' }
  ];

  const a2uiData = {
    version: 'v0.9',
    createSurface: {
      surfaceId: `starcore-widget=${uuid}`,
      catalogId: 'https://a2ui.org/specification/v0_9/catalogs/basic/catalog.json',
      components
    }
  };

  const widget = {
    uuid,
    data: JSON.stringify(a2uiData),
    type: 'im_a2ui'
  };

  const url = info.webpage_url || opts.url;
  const rows = [];
  for (const q of info.available_qualities || []) {
    if (q in QUALITY_PRESETS || q.startsWith('best')) {
      const label = q.startsWith('best') ? 'best' : q;
      rows.push({
        header: '',
        title: `Download ${q}`,
        description: `Kualitas ${q}`,
        id: `${prefix}${cmd} dl ${label} ${url}`
      });
    }
  }
  rows.push({
    header: '',
    title: 'Audio MP3',
    description: 'Ekstrak audio MP3',
    id: `${prefix}${cmd} audio ${url}`
  });

  return {
    ok: true,
    kind: 'ytmora_a2ui_widget',
    widget,
    sections: [{ title: 'Pilih Kualitas Download', rows }],
    body,
    image: imageUrl,
    url,
    choices: rows,
    raw: info
  };
}

export async function a2uiWidget(url, opts = {}) {
  const info = await getInfo(url);
  if (!info.ok) return { ok: false, error: info.error };
  return buildA2UIWidget(info, opts);
}
