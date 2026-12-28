/**
 * utils/viewonce-cache.js
 * كاش وسائط «عرض مرة واحدة» (صورة / فيديو / صوت) بصيغة ESM لأمر «شوف».
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { downloadMediaMessage } from '@whiskeysockets/baileys';

const CACHE_DIR = path.resolve(process.cwd(), 'database', 'viewonce-cache');
const TTL_MS = 7 * 24 * 60 * 60 * 1000;   // أسبوع
const MAX_ITEMS = 400;
const MAX_BYTES = 64 * 1024 * 1024;        // 64MB
const DOWNLOAD_TIMEOUT = 45000;
const RECENT_KEEP_MS = 10 * 60 * 1000;
const PRUNE_EVERY = 25;

const MEDIA_TYPES = ['imageMessage', 'videoMessage', 'audioMessage'];
const WRAPPERS = [
  'viewOnceMessage',
  'viewOnceMessageV2',
  'viewOnceMessageV2Extension',
  'viewOnceMessageV3',
  'viewOnceMessageV4',
  'ephemeralMessage',
  'documentWithCaptionMessage',
  'editedMessage',
  'associatedChildMessage'
];

const quietLogger = {
  info() {}, debug() {}, warn() {}, trace() {}, error() {},
  child() { return this; }
};

const mem = globalThis.__voDiskMem || (globalThis.__voDiskMem = new Map());
const waiters = globalThis.__voDiskWaiters || (globalThis.__voDiskWaiters = new Map());
const recent = globalThis.__voDiskRecent || (globalThis.__voDiskRecent = new Map());
let storeCount = 0;

export function withTimeout(promise, ms, label = 'timeout') {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout:' + label)), ms);
    timer.unref?.();
  });
  return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimeout(timer));
}

function fileKey(id) {
  return crypto.createHash('sha1').update(String(id)).digest('hex');
}

function ensureDir() {
  try { fs.mkdirSync(CACHE_DIR, { recursive: true }); } catch {}
}

function slimMedia(media) {
  const out = {};
  if (!media || typeof media !== 'object') return out;
  for (const k of ['caption', 'mimetype', 'ptt', 'seconds', 'viewOnce', 'isViewOnce', 'fileName', 'pageCount', 'fileLength']) {
    const v = media[k];
    if (v !== undefined && (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')) {
      out[k] = v;
    }
  }
  return out;
}

function trimMemory() {
  const now = Date.now();
  for (const [k, rec] of mem) {
    if (!rec || now - rec.ts > TTL_MS) mem.delete(k);
  }
  while (mem.size > MAX_ITEMS) {
    const oldest = mem.keys().next().value;
    if (oldest === undefined) break;
    mem.delete(oldest);
  }
  for (const [k, t] of recent) {
    if (now - t > RECENT_KEEP_MS) recent.delete(k);
  }
}

function pruneDisk() {
  try {
    ensureDir();
    const now = Date.now();
    for (const f of fs.readdirSync(CACHE_DIR)) {
      if (!f.endsWith('.json')) continue;
      const full = path.join(CACHE_DIR, f);
      try {
        const meta = JSON.parse(fs.readFileSync(full, 'utf8'));
        if (!meta || now - Number(meta.ts || 0) > TTL_MS) {
          fs.rmSync(full, { force: true });
          fs.rmSync(full.replace(/\.json$/, '.bin'), { force: true });
        }
      } catch {
        fs.rmSync(full, { force: true });
      }
    }
  } catch {}
}

function notifyWaiters(id, rec) {
  const set = waiters.get(id);
  if (!set) return;
  waiters.delete(id);
  for (const resolve of set) {
    try { resolve(rec); } catch {}
  }
}

export async function storeViewOnce(id, mediaType, media, buffer, text = null) {
  try {
    if (!id || !mediaType) return;
    const hasBuf = buffer && buffer.length;
    const hasText = typeof text === 'string' && text.length > 0;
    if (!hasBuf && !hasText) return;
    if (hasBuf && buffer.length > MAX_BYTES) return;

    const rec = {
      id: String(id),
      mediaType,
      media: slimMedia(media),
      buffer: hasBuf ? Buffer.from(buffer) : null,
      text: hasText ? text : null,
      ts: Date.now()
    };
    mem.set(rec.id, rec);
    trimMemory();
    notifyWaiters(rec.id, rec);

    ensureDir();
    const k = fileKey(rec.id);
    fs.writeFileSync(path.join(CACHE_DIR, k + '.json'), JSON.stringify({
      id: rec.id,
      mediaType: rec.mediaType,
      media: rec.media,
      text: rec.text,
      ts: rec.ts
    }));
    if (hasBuf) fs.writeFileSync(path.join(CACHE_DIR, k + '.bin'), rec.buffer);
    if (++storeCount % PRUNE_EVERY === 0) pruneDisk();
  } catch {}
}

export async function loadViewOnce(id) {
  try {
    if (!id) return null;
    const key = String(id);
    const hit = mem.get(key);
    if (hit && Date.now() - hit.ts <= TTL_MS) {
      return { mediaType: hit.mediaType, media: hit.media, buffer: hit.buffer, text: hit.text || null };
    }
    if (hit) mem.delete(key);

    const k = fileKey(key);
    const metaPath = path.join(CACHE_DIR, k + '.json');
    const binPath = path.join(CACHE_DIR, k + '.bin');
    if (!fs.existsSync(metaPath)) return null;

    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    if (!meta || Date.now() - Number(meta.ts || 0) > TTL_MS) return null;

    let buffer = null;
    if (fs.existsSync(binPath)) {
      const buf = fs.readFileSync(binPath);
      if (buf.length) buffer = buf;
    }
    const text = typeof meta.text === 'string' && meta.text.length ? meta.text : null;
    if (!buffer && !text) return null;

    const rec = { id: key, mediaType: meta.mediaType, media: meta.media || {}, buffer, text, ts: meta.ts };
    mem.set(key, rec);
    trimMemory();
    return { mediaType: rec.mediaType, media: rec.media, buffer: rec.buffer, text: rec.text };
  } catch {
    return null;
  }
}

export async function waitForViewOnce(id, ms = 8000) {
  if (!id) return null;
  const cached = await loadViewOnce(id);
  if (cached) return cached;
  return new Promise((resolve) => {
    let set = waiters.get(id);
    if (!set) { set = new Set(); waiters.set(id, set); }
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      set.delete(finish);
      if (!set.size) waiters.delete(id);
      resolve(v);
    };
    set.add(finish);
    const t = setTimeout(() => finish(null), ms);
    t.unref?.();
  });
}

export function unwrapMessage(message) {
  let m = message;
  let wrapperSeen = false;
  const seen = new Set();
  for (let i = 0; i < 8 && m && typeof m === 'object'; i++) {
    if (seen.has(m)) break;
    seen.add(m);
    let next = null;
    for (const w of WRAPPERS) {
      if (m[w]?.message) {
        next = m[w].message;
        if (/viewonce/i.test(w)) wrapperSeen = true;
        break;
      }
    }
    if (!next) {
      const dyn = Object.keys(m).find(k => /viewonce/i.test(k) && m[k]?.message);
      if (dyn) { next = m[dyn].message; wrapperSeen = true; }
    }
    if (!next) break;
    m = next;
  }
  const mediaType = m ? MEDIA_TYPES.find(t => m[t] && typeof m[t] === 'object') : null;
  return { mediaType: mediaType || null, media: mediaType ? m[mediaType] : null, wrapperSeen, inner: m || {} };
}

export function isViewOnceMedia(unwrapped) {
  if (!unwrapped?.mediaType || !unwrapped.media) return false;
  if (unwrapped.wrapperSeen) return true;
  return Boolean(unwrapped.media.viewOnce === true || unwrapped.media.isViewOnce === true || unwrapped.media.contextInfo?.isViewOnce === true);
}

export function captureIncoming(sock, message) {
  try {
    const id = message?.key?.id;
    if (!id || !message?.message) return;
    if (mem.has(id)) return;

    const unwrapped = unwrapMessage(message.message);
    if (!isViewOnceMedia(unwrapped)) return;
    const { mediaType, media } = unwrapped;
    if (!media?.mediaKey && !media?.directPath && !media?.url) return;

    const lastTry = recent.get(id);
    if (lastTry && Date.now() - lastTry < RECENT_KEEP_MS) return;
    recent.set(id, Date.now());

    (async () => {
      try {
        const buffer = await withTimeout(
          downloadMediaMessage(
            message,
            'buffer',
            {},
            {
              logger: quietLogger,
              reuploadRequest: typeof sock?.updateMediaMessage === 'function'
                ? sock.updateMediaMessage.bind(sock)
                : undefined
            }
          ),
          DOWNLOAD_TIMEOUT,
          'viewonce download'
        );
        if (buffer?.length) {
          await storeViewOnce(id, mediaType, media, buffer);
          console.log('[شوف-كاش] اتحفظت:', id, mediaType);
        }
      } catch {}
    })();
  } catch {}
}

export function cacheStats() {
  let bytes = 0;
  for (const v of mem.values()) bytes += v?.buffer?.length || 0;
  return { count: mem.size, bytes, dir: CACHE_DIR };
}