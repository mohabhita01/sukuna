// plugins/شوف.js — يفتح رسايل "مرة واحدة" (صورة / فيديو / صوت) مع كاش قرصي

import { downloadContentFromMessage } from '@whiskeysockets/baileys';
import {
  captureIncoming,
  loadViewOnce,
  storeViewOnce,
  waitForViewOnce,
  unwrapMessage,
  isViewOnceMedia,
  withTimeout,
  cacheStats
} from '../utils/viewonce-cache.js';

const OWNER_ONLY = false;
const MAX_ITEM = 30 * 1024 * 1024;
const LISTENER_VER = 3;

function hasDownloadKeys(node) {
  return Boolean(node && typeof node === 'object' && (node.mediaKey || node.directPath || node.url));
}

function normalizeNode(node) {
  const copy = { ...node };
  for (const k of ['mediaKey', 'fileSha256', 'fileEncSha256']) {
    if (typeof copy[k] === 'string') {
      try { copy[k] = Buffer.from(copy[k], 'base64'); } catch {}
    }
  }
  return copy;
}

async function download(node, type) {
  const kind = type.replace('Message', '');
  const stream = await withTimeout(downloadContentFromMessage(normalizeNode(node), kind), 20000, 'dl');
  const chunks = [];
  let size = 0;
  for await (const c of stream) {
    size += c.length;
    if (size > MAX_ITEM) throw new Error('too big');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

function isOwner(m) {
  if (m.fromMe || m.key?.fromMe) return true;
  const num = String(m.sender || m.key?.participant || '').split('@')[0].split(':')[0].replace(/\D/g, '');
  return (global.owner || []).some(o => String(Array.isArray(o) ? o[0] : o).replace(/\D/g, '') === num);
}

function attachConn(conn) {
  if (!conn?.ev || conn.__shoofDiskVer === LISTENER_VER) return;
  try {
    if (conn.__shoofUpsert) conn.ev.off('messages.upsert', conn.__shoofUpsert);
    if (conn.__shoofUpdate) conn.ev.off('messages.update', conn.__shoofUpdate);

    const onUpsert = (up) => {
      for (const raw of up?.messages || []) captureIncoming(conn, raw);
    };
    const onUpdate = (updates) => {
      for (const u of updates || []) {
        if (u?.key && u?.update?.message) {
          captureIncoming(conn, { key: u.key, message: u.update.message });
        }
      }
    };

    conn.ev.on('messages.upsert', onUpsert);
    conn.ev.on('messages.update', onUpdate);
    conn.__shoofUpsert = onUpsert;
    conn.__shoofUpdate = onUpdate;
    conn.__shoofDiskVer = LISTENER_VER;
  } catch {}
}

export async function before(m, { conn }) {
  attachConn(conn || global.conn);
  try {
    captureIncoming(conn || global.conn, m);
    if (m.fakeObj?.message) captureIncoming(conn || global.conn, m.fakeObj);
  } catch {}
  return false;
}

const handler = async (m, { conn, args }) => {
  attachConn(conn);
  const react = (e) => conn.sendMessage(m.chat, { react: { text: e, key: m.key } }).catch(() => {});

  if (OWNER_ONLY && !isOwner(m)) return m.reply('❌ للمطور بس.');
  if (['حالة', 'status'].includes((args?.[0] || '').toLowerCase())) {
    const st = cacheStats();
    return m.reply(`📦 الكاش: ${st.count} رسالة (${(st.bytes / 1048576).toFixed(1)}MB)\n📁 ${st.dir}`);
  }

  const q = m.quoted;
  if (!q) return m.reply('↩️ رد على الرسالة واكتب .شوف');

  const qid = q.id || q.key?.id || q.fakeObj?.key?.id;
  const qmsg = q.fakeObj?.message || q.message || null;

  await react('⏳');
  try {
    let item = qid ? await loadViewOnce(qid) : null;

    if (!item && qmsg) {
      const un = unwrapMessage(qmsg);
      if (un.media && hasDownloadKeys(un.media)) {
        try {
          const buffer = await download(un.media, un.mediaType);
          item = { mediaType: un.mediaType, media: un.media, buffer };
          if (qid) await storeViewOnce(qid, un.mediaType, un.media, buffer);
        } catch {}
      }
    }

    if (!item && qid && typeof conn.requestPlaceholderResend === 'function') {
      const ctx = m.msg?.contextInfo || {};
      const participant = ctx.participant || q.fakeObj?.key?.participant || q.sender;
      const key = {
        remoteJid: m.chat,
        id: qid,
        fromMe: Boolean(q.fromMe || q.key?.fromMe),
        ...(m.isGroup && participant ? { participant } : {})
      };
      try { await withTimeout(conn.requestPlaceholderResend(key), 5000, 'resend'); } catch {}
      item = await waitForViewOnce(qid, 8000);
    }

    if (!item?.buffer?.length) {
      await react('❌');
      return m.reply('❌ الرسالة وصلت بدون مفاتيح أو لم تُسجّل في الكاش قبل فتحها.');
    }

    const caption = item.media?.caption || '';
    if (item.mediaType === 'imageMessage') {
      await conn.sendMessage(m.chat, { image: item.buffer, caption }, { quoted: m });
    } else if (item.mediaType === 'videoMessage') {
      await conn.sendMessage(m.chat, { video: item.buffer, caption }, { quoted: m });
    } else {
      const ptt = Boolean(item.media?.ptt);
      await conn.sendMessage(m.chat, {
        audio: item.buffer,
        mimetype: item.media?.mimetype || (ptt ? 'audio/ogg; codecs=opus' : 'audio/mpeg'),
        ...(ptt ? { ptt: true } : {})
      }, { quoted: m });
    }
    await react('✅');
  } catch (e) {
    console.error('[شوف]', e?.message || e);
    await react('❌');
    m.reply('❌ حصل خطأ أثناء المعالجة.');
  }
};

handler.help = ['شوف', 'ع', 'افضح'];
handler.tags = ['tools'];
handler.command = /^(شوف|ع|افضح|vv|vo|viewonce|rvo|عرض|عرض_مرة_واحدة)$/i;

export default handler;