// plugins/ibb.js
// رفع صورة بالرد عليها (.ibb)
// الأساسي: Catbox (رابط دائم، من غير حساب)
// الاحتياطي/الإضافي: ImgBB عبر الـ API الرسمي (لو حطيت IMGBB_KEY) — من غير expiration

import axios from 'axios'
import FormData from 'form-data'
import { downloadMediaMessage } from '@whiskeysockets/baileys'

const UA = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36'
const IMGBB_KEY = process.env.IMGBB_KEY || ''
const DEBUG = true // بيبعت الصورة اللي البوت حمّلها + متوسط السطوع (اقفلها بعد التشخيص)

// ─── كشف الصورة ───────────────────────────────────────────────────
function findImageMessage(m) {
  const q = m.quoted
  if (!q) return null
  if (q.mtype === 'imageMessage') return q
  if (q.message?.imageMessage) return q
  if (q.msg?.url || q.msg?.directPath) return q
  if (q.type === 'image' || q.type === 'imageMessage') return q
  const inner = q.message
  if (!inner) return null
  if (inner.imageMessage) return q
  if (inner.viewOnceMessage?.message?.imageMessage) return q
  if (inner.viewOnceMessageV2?.message?.imageMessage) return q
  if (inner.ephemeralMessage?.message?.imageMessage) return q
  return null
}

async function downloadImage(found, conn) {
  const results = []

  if (typeof found.download === 'function') {
    try { const b = await found.download(); if (b?.length) results.push({ via: 'download()', b }) } catch (e) { console.error('[IBB] download():', e.message) }
  }

  // لو الأولى فشلت أو طلعت صغيرة (ممكن تكون thumbnail) نجرب الطريقة التانية
  if (!results.length || results[0].b.length < 30 * 1024) {
    try {
      const fakeWAMsg = { key: found.key, message: found.message || { imageMessage: found.msg || found } }
      const b = await downloadMediaMessage(fakeWAMsg, 'buffer', {}, {
        logger: { info: () => {}, error: console.error, warn: () => {} },
        reuploadRequest: conn.updateMediaMessage?.bind(conn)
      })
      if (b?.length) results.push({ via: 'downloadMediaMessage', b })
    } catch (e) { console.error('[IBB] downloadMediaMessage:', e.message) }
  }

  if (!results.length) return null
  results.sort((a, b) => b.b.length - a.b.length)
  console.log('[IBB] تحميل:', results.map(r => `${r.via}=${r.b.length}B`).join(' | '))
  return results[0].b
}

// نتأكد إنها صورة سليمة ونحوّلها JPEG حقيقي (بيحل الصور البيضاء/الفاسدة/الشفافة)
async function normalizeImage(buf) {
  const sharp = (await import('sharp')).default
  const meta = await sharp(buf).metadata()
  if (!meta.width || !meta.height) throw new Error('الملف اللي اتحمّل مش صورة سليمة')
  const out = await sharp(buf).rotate().flatten({ background: '#ffffff' }).jpeg({ quality: 95 }).toBuffer()
  // متوسط السطوع (0 = أسود، 255 = أبيض) للتأكد إن الصورة نفسها مش بيضا
  let brightness = null
  try {
    const st = await sharp(out).stats()
    brightness = Math.round(st.channels.reduce((a, c) => a + c.mean, 0) / st.channels.length)
  } catch {}
  return { out, meta, brightness, alpha: !!meta.hasAlpha }
}

// ─── Catbox (دائم) ─────────────────────────────────────────────────
async function catboxOnce(buf, filename, ua) {
  const form = new FormData()
  form.append('reqtype', 'fileupload')
  form.append('userhash', '')
  form.append('fileToUpload', buf, { filename, contentType: 'image/jpeg' })

  const r = await axios.post('https://catbox.moe/user/api.php', form, {
    headers: { ...form.getHeaders(), 'User-Agent': ua, Accept: '*/*' },
    timeout: 60000,
    maxBodyLength: Infinity,
    maxContentLength: Infinity,
    responseType: 'arraybuffer',
    validateStatus: () => true
  })
  const body = Buffer.from(r.data || '').toString('utf8').trim()
  console.log('[IBB:catbox]', 'status=' + r.status, 'type=' + r.headers?.['content-type'], 'len=' + body.length, 'body=' + body.slice(0, 120).replace(/\s+/g, ' '))
  if (r.status === 200 && /^https?:\/\/\S+$/i.test(body)) return body
  throw new Error(`catbox: HTTP ${r.status} ${body.slice(0, 80) || '(رد فاضي)'}`)
}

async function uploadCatbox(buf, filename) {
  let last
  for (const ua of ['curl/8.5.0', UA]) {
    try { return await catboxOnce(buf, filename, ua) } catch (e) { last = e }
  }
  throw last
}

// ─── ImgBB عبر الـ API الرسمي (بدون expiration = بدون حذف تلقائي) ───
async function uploadImgbb(buf, filename) {
  if (!IMGBB_KEY) return null
  const form = new FormData()
  form.append('image', buf, { filename, contentType: 'image/jpeg' })

  const r = await axios.post(`https://api.imgbb.com/1/upload?key=${encodeURIComponent(IMGBB_KEY)}`, form, {
    headers: { ...form.getHeaders(), 'User-Agent': UA },
    timeout: 60000,
    maxBodyLength: Infinity,
    validateStatus: () => true
  })
  const d = r.data?.data
  if (r.status !== 200 || !d?.url) throw new Error(`imgbb: ${r.status} ${r.data?.error?.message || ''}`.trim())
  return { url: d.url, viewer: d.url_viewer, del: d.delete_url }
}

// ════════════════════════════════════════════════════════════════════
let handler = async (m, { conn, usedPrefix, command }) => {
  const found = findImageMessage(m)
  if (!found) return m.reply(`❌ *ردّ على صورة بالأمر*\n\n*${usedPrefix + command}*`)

  await m.reply('⏳ *جاري رفع الصورة...*')

  try {
    const buf = await downloadImage(found, conn)
    if (!buf || !buf.length) throw new Error('فشل تنزيل الصورة من واتساب')

    let meta
    let upBuf = buf
    try {
      const n = await normalizeImage(buf)
      upBuf = n.out
      meta = n.meta
      meta.brightness = n.brightness
      meta.alpha = n.alpha
      console.log(`[IBB] مصدر: format=${meta.format} ${meta.width}x${meta.height} alpha=${meta.alpha} brightness=${meta.brightness} bytes=${buf.length}`)
    } catch (e) {
      console.error('[IBB:normalize]', e.message)
      throw new Error('الصورة اللي اتحمّلت من واتساب مش سليمة (' + buf.length + ' بايت). جرّب ترد على الصورة الأصلية مش على نسخة معاد توجيهها')
    }

    const name = `img_${Date.now()}.jpg`
    if (DEBUG) {
      try { await conn.sendMessage(m.chat, { image: upBuf, caption: `🧪 دي الصورة اللي البوت حمّلها قبل الرفع\nالسطوع: ${meta.brightness}/255 | الأصل: ${meta.format}${meta.alpha ? ' (فيها شفافية)' : ''}` }, { quoted: m }) } catch {}
    }

    const errors = []
    let catboxUrl = null
    let imgbb = null

    try { catboxUrl = await uploadCatbox(upBuf, name) } catch (e) { errors.push(e.message); console.error('[IBB:catbox]', e.message) }
    try { imgbb = await uploadImgbb(upBuf, name) } catch (e) { errors.push(e.message); console.error('[IBB:imgbb]', e.message) }

    if (!catboxUrl && !imgbb) throw new Error(errors.join(' | ') || 'فشل الرفع')

    let text = '✅ *تم رفع الصورة*\n'
    if (catboxUrl) text += `\n🔗 *Catbox (دائم):*\n${catboxUrl}\n`
    if (imgbb) {
      text += `\n🔗 *ImgBB:*\n${imgbb.url}\n`
      if (imgbb.del) text += `🗑️ *رابط الحذف:*\n${imgbb.del}\n`
    }
    text += `\n📐 ${meta.width}×${meta.height} (${meta.format}) | 💾 ${(upBuf.length / 1024).toFixed(0)} KB`
    text += '\n⛩️ SUKUNA BOT ⛩️'

    await conn.sendMessage(m.chat, { text }, { quoted: m })
  } catch (e) {
    console.error('[IBB:upload]', e?.message)
    return m.reply(`❌ *فشل الرفع*\n\n${String(e?.message || e).slice(0, 200)}`)
  }
}

handler.help = ['ibb']
handler.tags = ['tools']
handler.command = /^(ibb|catbox|رفع)$/i

export default handler