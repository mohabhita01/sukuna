// plugins/شوف.js — يفتح رسايل "مرة واحدة" (صورة / فيديو / صوت) ويبعتها عادية
// الاستخدام: رد على الرسالة واكتب .شوف   (أو vv / vo / viewonce / عرض)
// بيحفظ رسايل "مرة واحدة" أول ما توصل (في الذاكرة ساعة) عشان يقدر يفتحها بعدين.

import { downloadContentFromMessage } from '@whiskeysockets/baileys'

const OWNER_ONLY = true               // خليها false لو عايز أي حد يستخدمه
const TTL = 60 * 60 * 1000            // مدة الحفظ: ساعة
const MAX_ITEM = 30 * 1024 * 1024     // أكبر ملف يتحفظ: 30MB
const MAX_TOTAL = 150 * 1024 * 1024   // أقصى حجم للكاش كله

// ───────── كاش ─────────
const cache = new Map()   // id -> { type, node, buffer, t }
let total = 0

const waiters = new Map()   // id -> [fn]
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
    total -= v.buffer.length
    cache.delete(k)
  }
  cache.set(id, item)
  total += item.buffer.length
  const w = waiters.get(id)
  if (w) { waiters.delete(id); w.forEach(f => f(item)) }
}

const sweeper = setInterval(() => {
  const now = Date.now()
  for (const [k, v] of cache) {
    if (now - v.t > TTL) { total -= v.buffer.length; cache.delete(k) }
  }
}, 5 * 60 * 1000)
sweeper.unref?.()

// ───────── مساعدات ─────────
function unwrap(msg) {
  let cur = msg, vo = false
  for (let i = 0; i < 6 && cur && typeof cur === 'object'; i++) {
    if (cur.ephemeralMessage?.message) { cur = cur.ephemeralMessage.message; continue }
    if (cur.viewOnceMessage?.message) { vo = true; cur = cur.viewOnceMessage.message; continue }
    if (cur.viewOnceMessageV2?.message) { vo = true; cur = cur.viewOnceMessageV2.message; continue }
    if (cur.viewOnceMessageV2Extension?.message) { vo = true; cur = cur.viewOnceMessageV2Extension.message; continue }
    if (cur.documentWithCaptionMessage?.message) { cur = cur.documentWithCaptionMessage.message; continue }
    if (cur.editedMessage?.message) { cur = cur.editedMessage.message; continue }
    break
  }
  return { msg: cur || {}, vo }
}

function mediaOf(msg) {
  for (const type of ['imageMessage', 'videoMessage', 'audioMessage']) {
    if (msg?.[type]) return { type, node: msg[type] }
  }
  return null
}

function textOf(msg) {
  const x = unwrap(msg).msg
  return x.conversation || x.extendedTextMessage?.text || x.imageMessage?.caption || x.videoMessage?.caption || ''
}

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('timeout')), ms))])

async function download(node, type) {
  const kind = type.replace('Message', '')
  const stream = await withTimeout(downloadContentFromMessage(node, kind), 20000)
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
  if (m.fromMe) return true
  const num = (m.sender || '').split('@')[0]
  return (global.owner || []).some(o => String(Array.isArray(o) ? o[0] : o).replace(/\D/g, '') === num)
}

// ───────── before: احفظ أي رسالة "مرة واحدة" أول ما توصل ─────────
let seen = 0
export async function before(m) {
  try {
    if (seen++ === 0) console.log('[شوف] before شغال ✅')

    if ((!m.message || m.messageStubType) && seen < 400) {
      console.log('[شوف] رسالة فاضية/placeholder:', m.key?.id, '| stub:', m.messageStubType, '| mtype:', m.mtype)
    }

    // نجرب أكتر من مصدر للرسالة (الخام + اللي سيمبل جهزها)
    const sources = []
    if (m.message) sources.push(m.message)
    if (m.msg && m.mtype) sources.push({ [m.mtype]: m.msg })
    if (m.fakeObj?.message) sources.push(m.fakeObj.message)

    for (const src of sources) {
      const { msg, vo } = unwrap(src)
      const med = mediaOf(msg)
      if (!med) continue
      const isVO = vo || !!med.node.viewOnce || /viewonce/i.test(m.mtype || '')
      if (!isVO) continue

      const id = m.key?.id
      console.log('[شوف] شفت رسالة مرة واحدة:', id, med.type, '| mtype:', m.mtype)
      if (!id || cache.has(id)) return false
      if (Number(med.node.fileLength || 0) > MAX_ITEM) return false
      download(med.node, med.type)
        .then(buffer => {
          put(id, { type: med.type, node: med.node, buffer, t: Date.now() })
          console.log('[شوف] اتحفظت:', id, med.type, Math.round(buffer.length / 1024) + 'KB')
        })
        .catch(e => console.log('[شوف] فشل الحفظ:', id, e?.message))
      return false
    }
  } catch (e) { console.log('[شوف] before error:', e?.message) }
  return false
}

// ───────── الأمر ─────────
let handler = async (m, { conn, args }) => {
  const react = e => conn.sendMessage(m.chat, { react: { text: e, key: m.key } }).catch(() => {})

  if (OWNER_ONLY && !isOwner(m)) return m.reply('❌ للمطور بس.')
  if (['حالة', 'status'].includes((args?.[0] || '').toLowerCase())) {
    return m.reply(`📦 الكاش: ${cache.size} رسالة (${(total / 1048576).toFixed(1)}MB)\nبيحفظ رسايل "مرة واحدة" اللي توصل بعد تشغيل البلجن.`)
  }
  const q = m.quoted
  if (!q) return m.reply('↩️ رد على الرسالة واكتب .شوف')

  const qid = q.id || q.key?.id || q.fakeObj?.key?.id
  const qmsg = q.fakeObj?.message || q.message || null

  react('⏳')
  try {
    let item = qid ? cache.get(qid) : null

    // مش في الكاش → جرّب تحميل مباشر
    if (!item && qmsg) {
      const { msg } = unwrap(qmsg)
      const med = mediaOf(msg)
      if (med) {
        try {
          const buffer = await download(med.node, med.type)
          item = { type: med.type, node: med.node, buffer }
        } catch {}
      }
    }

    // لسه مفيش → اطلب من التليفون يعيد إرسالها (رسايل "مرة واحدة" بتوصل للأجهزة المربوطة placeholder)
    if (!item && qid && typeof conn.requestPlaceholderResend === 'function') {
      const ctx = m.msg?.contextInfo || {}
      const participant = ctx.participant || q.fakeObj?.key?.participant || q.sender
      const key = { remoteJid: m.chat, id: qid, fromMe: !!q.fromMe, ...(m.isGroup && participant ? { participant } : {}) }
      console.log('[شوف] بطلب إعادة إرسال:', JSON.stringify(key))
      const waiting = waitFor(qid, 12000)
      try {
        const r = await withTimeout(conn.requestPlaceholderResend(key), 8000)
        console.log('[شوف] نتيجة الطلب:', r)
      } catch (e) { console.log('[شوف] فشل الطلب:', e?.message) }
      item = await waiting
    }

    if (!item?.buffer?.length) {
      const txt = (qmsg && textOf(qmsg)) || q.text || ''
      if (txt) {
        react('✅')
        return conn.sendMessage(m.chat, { text: `📝 نص الرسالة:\n${txt}` }, { quoted: m })
      }
      console.log('[شوف] مش لاقيها. id:', qid, '| الكاش:', cache.size, '| آخر ids:', [...cache.keys()].slice(-3).join(','))
      react('❌')
      return m.reply('❌ مقدرتش أجيب الميديا. غالبًا اتفتحت قبل ما البوت يحفظها، أو عدّت أكتر من ساعة.')
    }

    const caption = item.node?.caption || ''
    if (item.type === 'imageMessage') {
      await conn.sendMessage(m.chat, { image: item.buffer, caption }, { quoted: m })
    } else if (item.type === 'videoMessage') {
      await conn.sendMessage(m.chat, { video: item.buffer, caption }, { quoted: m })
    } else {
      const ptt = !!item.node?.ptt
      await conn.sendMessage(m.chat, {
        audio: item.buffer,
        mimetype: item.node?.mimetype || (ptt ? 'audio/ogg; codecs=opus' : 'audio/mpeg'),
        ...(ptt ? { ptt: true } : {})
      }, { quoted: m })
    }
    react('✅')
  } catch (e) {
    console.error('[شوف]', e?.message || e)
    react('❌')
    m.reply('❌ حصل خطأ أثناء المعالجة.')
  }
}

handler.help = ['شوف']
handler.tags = ['tools']
handler.command = /^(شوف|vv|vo|viewonce|rvo|عرض|عرض_مرة_واحدة)$/i

export default handler