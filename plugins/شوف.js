// plugins/شوف.js — يفتح رسايل "مرة واحدة" (صورة / فيديو / صوت) ويبعتها عادية
// الاستخدام: رد على الرسالة واكتب .شوف (أو vv / vo / viewonce / عرض)

import { downloadContentFromMessage } from '@whiskeysockets/baileys'

const OWNER_ONLY = true               // خليها false لو عايز أي حد يستخدمه
const TTL = 60 * 60 * 1000            // مدة الحفظ: ساعة
const MAX_ITEM = 30 * 1024 * 1024     // أكبر ملف يتحفظ: 30MB
const MAX_TOTAL = 150 * 1024 * 1024   // أقصى حجم للكاش كله
const LISTENER_VER = 2

// ───────── كاش ─────────
const cache = globalThis.__shoofCache || (globalThis.__shoofCache = new Map())   // id -> { type, node, buffer, t }
let total = globalThis.__shoofTotal || 0
const setTotal = (v) => { total = globalThis.__shoofTotal = Math.max(0, v) }

const waiters = globalThis.__shoofWaiters || (globalThis.__shoofWaiters = new Map())   // id -> [fn]
function waitFor(id, ms) {
  return new Promise(res => {
    const t = setTimeout(() => res(cache.get(id) || null), ms)
    const arr = waiters.get(id) || []
    arr.push(v => { clearTimeout(t); res(v) })
    waiters.set(id, arr)
  })
}

function put(id, item) {
  while (total + item.buffer.length > MAX_TOTAL && cache.size) {
    const [k, v] = cache.entries().next().value
    setTotal(total - (v?.buffer?.length || 0))
    cache.delete(k)
  }
  const prev = cache.get(id)
  if (prev?.buffer?.length) setTotal(total - prev.buffer.length)
  cache.set(id, item)
  setTotal(total + item.buffer.length)

  const w = waiters.get(id)
  if (w) {
    waiters.delete(id)
    for (const f of w) {
      try { f(item) } catch {}
    }
  }
}

if (!globalThis.__shoofSweeper) {
  globalThis.__shoofSweeper = setInterval(() => {
    const now = Date.now()
    for (const [k, v] of cache) {
      if (now - v.t > TTL) {
        setTotal(total - (v?.buffer?.length || 0))
        cache.delete(k)
      }
    }
  }, 5 * 60 * 1000)
  globalThis.__shoofSweeper.unref?.()
}

// ───────── مساعدات ─────────
function unwrap(msg) {
  let cur = msg, vo = false
  const seen = new Set()
  for (let i = 0; i < 8 && cur && typeof cur === 'object'; i++) {
    if (seen.has(cur)) break
    seen.add(cur)

    if (cur.ephemeralMessage?.message) { cur = cur.ephemeralMessage.message; continue }
    if (cur.viewOnceMessage?.message) { vo = true; cur = cur.viewOnceMessage.message; continue }
    if (cur.viewOnceMessageV2?.message) { vo = true; cur = cur.viewOnceMessageV2.message; continue }
    if (cur.viewOnceMessageV2Extension?.message) { vo = true; cur = cur.viewOnceMessageV2Extension.message; continue }
    if (cur.viewOnceMessageV3?.message) { vo = true; cur = cur.viewOnceMessageV3.message; continue }
    if (cur.viewOnceMessageV4?.message) { vo = true; cur = cur.viewOnceMessageV4.message; continue }
    if (cur.documentWithCaptionMessage?.message) { cur = cur.documentWithCaptionMessage.message; continue }
    if (cur.editedMessage?.message) { cur = cur.editedMessage.message; continue }
    if (cur.associatedChildMessage?.message) { cur = cur.associatedChildMessage.message; continue }

    const dynKey = Object.keys(cur).find(
      k => /viewonce/i.test(k) && cur[k] && typeof cur[k] === 'object' && cur[k].message
    )
    if (dynKey) { vo = true; cur = cur[dynKey].message; continue }
    break
  }
  return { msg: cur || {}, vo }
}

function mediaOf(msg) {
  for (const type of ['imageMessage', 'videoMessage', 'audioMessage']) {
    if (msg?.[type] && typeof msg[type] === 'object') return { type, node: msg[type] }
  }
  return null
}

function hasDownloadKeys(node) {
  return Boolean(node && typeof node === 'object' && (node.mediaKey || node.directPath || node.url))
}

function textOf(msg) {
  const x = unwrap(msg).msg
  return x.conversation || x.extendedTextMessage?.text || x.imageMessage?.caption || x.videoMessage?.caption || ''
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('timeout')), ms))])

function normalizeNode(node) {
  const copy = { ...node }
  for (const k of ['mediaKey', 'fileSha256', 'fileEncSha256']) {
    if (typeof copy[k] === 'string') {
      try { copy[k] = Buffer.from(copy[k], 'base64') } catch {}
    }
  }
  return copy
}

async function download(node, type) {
  const kind = type.replace('Message', '')
  const stream = await withTimeout(downloadContentFromMessage(normalizeNode(node), kind), 20000)
  const chunks = []
  let size = 0
  for await (const c of stream) {
    size += c.length
    if (size > MAX_ITEM) throw new Error('too big')
    chunks.push(c)
  }
  return Buffer.concat(chunks)
}

function isOwner(m) {
  if (m.fromMe || m.key?.fromMe) return true
  const num = String(m.sender || m.key?.participant || '').split('@')[0].split(':')[0].replace(/\D/g, '')
  return (global.owner || []).some(o => String(Array.isArray(o) ? o[0] : o).replace(/\D/g, '') === num)
}

const inflight = globalThis.__shoofInflight || (globalThis.__shoofInflight = new Set())

function ingestRaw(raw, hintMtype = '') {
  try {
    const id = raw?.key?.id
    if (!id) return false

    const sources = []
    if (raw.message) sources.push(raw.message)
    if (raw.msg && hintMtype) sources.push({ [hintMtype]: raw.msg })
    if (raw.fakeObj?.message) sources.push(raw.fakeObj.message)

    for (const src of sources) {
      const { msg, vo } = unwrap(src)
      const med = mediaOf(msg)
      if (!med) continue

      const isVO =
        vo ||
        Boolean(med.node.viewOnce) ||
        Boolean(med.node.isViewOnce) ||
        Boolean(med.node.contextInfo?.isViewOnce) ||
        /viewonce/i.test(hintMtype || '')

      if (!isVO || !hasDownloadKeys(med.node)) continue
      if (cache.has(id) || inflight.has(id)) return true
      if (Number(med.node.fileLength || 0) > MAX_ITEM) return true

      inflight.add(id)
      console.log('[شوف] شفت رسالة مرة واحدة:', id, med.type)

      download(med.node, med.type)
        .then(buffer => {
          put(id, { type: med.type, node: med.node, buffer, t: Date.now() })
          console.log('[شوف] اتحفظت:', id, med.type, Math.round(buffer.length / 1024) + 'KB')
        })
        .catch(e => console.log('[شوف] فشل الحفظ:', id, e?.message))
        .finally(() => inflight.delete(id))
      return true
    }
  } catch (e) {
    console.log('[شوف] ingest error:', e?.message)
  }
  return false
}

function attachConn(conn) {
  if (!conn?.ev || conn.__shoofVer === LISTENER_VER) return
  try {
    if (conn.__shoofUpsert) conn.ev.off('messages.upsert', conn.__shoofUpsert)
    if (conn.__shoofUpdate) conn.ev.off('messages.update', conn.__shoofUpdate)

    const onUpsert = (up) => {
      for (const raw of up?.messages || []) ingestRaw(raw)
    }
    const onUpdate = (updates) => {
      for (const u of updates || []) {
        if (u?.key && u?.update?.message) {
          ingestRaw({ key: u.key, message: u.update.message })
        }
      }
    }

    conn.ev.on('messages.upsert', onUpsert)
    conn.ev.on('messages.update', onUpdate)
    conn.__shoofUpsert = onUpsert
    conn.__shoofUpdate = onUpdate
    conn.__shoofVer = LISTENER_VER
  } catch {}
}

// ───────── before: احتياطي سريع ─────────
let seen = 0
export async function before(m, { conn }) {
  attachConn(conn || global.conn)
  try {
    if (seen++ === 0) console.log('[شوف] before شغال ✅')
    ingestRaw(m, m?.mtype || '')
  } catch (e) {
    console.log('[شوف] before error:', e?.message)
  }
  return false
}

// ───────── الأمر ─────────
let handler = async (m, { conn, args }) => {
  attachConn(conn)
  const react = e => conn.sendMessage(m.chat, { react: { text: e, key: m.key } }).catch(() => {})

  if (OWNER_ONLY && !isOwner(m)) return m.reply('❌ للمطور بس.')
  if (['حالة', 'status'].includes((args?.[0] || '').toLowerCase())) {
    return m.reply(`📦 الكاش: ${cache.size} رسالة (${(total / 1048576).toFixed(1)}MB)\nبيحفظ رسايل "مرة واحدة" اللي توصل بعد تشغيل البلجن.`)
  }
  const q = m.quoted
  if (!q) return m.reply('↩️ رد على الرسالة واكتب .شوف')

  const qid = q.id || q.key?.id || q.fakeObj?.key?.id
  const qmsg = q.fakeObj?.message || q.message || null

  await react('⏳')
  try {
    let item = qid ? cache.get(qid) : null

    // 1) تحميل مباشر لو الـ quote فيه مفاتيح تحميل
    if (!item && qmsg) {
      const { msg } = unwrap(qmsg)
      const med = mediaOf(msg)
      if (med && hasDownloadKeys(med.node)) {
        try {
          const buffer = await download(med.node, med.type)
          item = { type: med.type, node: med.node, buffer, t: Date.now() }
          if (qid) put(qid, item)
        } catch {}
      }
    }

    // 2) طلب إعادة إرسال مرة واحدة فقط (بدون تكرار يسبب timeout)
    if (!item && qid && typeof conn.requestPlaceholderResend === 'function') {
      const ctx = m.msg?.contextInfo || {}
      const participant = ctx.participant || q.fakeObj?.key?.participant || q.sender
      const key = {
        remoteJid: m.chat,
        id: qid,
        fromMe: Boolean(q.fromMe || q.key?.fromMe),
        ...(m.isGroup && participant ? { participant } : {})
      }
      const waiting = waitFor(qid, 8000)
      try {
        await withTimeout(conn.requestPlaceholderResend(key), 5000)
      } catch (e) {
        console.log('[شوف] resend timeout/err:', e?.message)
      }
      item = await waiting
    }

    if (!item?.buffer?.length) {
      const txt = (qmsg && textOf(qmsg)) || q.text || ''
      if (txt) {
        await react('✅')
        return conn.sendMessage(m.chat, { text: `📝 نص الرسالة:\n${txt}` }, { quoted: m })
      }
      await react('❌')
      return m.reply('❌ الرسالة وصلت كـ placeholder من غير مفاتيح ومفيش رد من الجهاز المربوط (timeout).')
    }

    const caption = item.node?.caption || ''
    if (item.type === 'imageMessage') {
      await conn.sendMessage(m.chat, { image: item.buffer, caption }, { quoted: m })
    } else if (item.type === 'videoMessage') {
      await conn.sendMessage(m.chat, { video: item.buffer, caption }, { quoted: m })
    } else {
      const ptt = Boolean(item.node?.ptt)
      await conn.sendMessage(m.chat, {
        audio: item.buffer,
        mimetype: item.node?.mimetype || (ptt ? 'audio/ogg; codecs=opus' : 'audio/mpeg'),
        ...(ptt ? { ptt: true } : {})
      }, { quoted: m })
    }
    await react('✅')
  } catch (e) {
    console.error('[شوف]', e?.message || e)
    await react('❌')
    m.reply('❌ حصل خطأ أثناء المعالجة.')
  }
}

handler.help = ['شوف']
handler.tags = ['tools']
handler.command = /^(شوف|vv|vo|viewonce|rvo|عرض|عرض_مرة_واحدة)$/i

export default handler