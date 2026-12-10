// plugins/ibb.js
// رفع صورة بالرد عليها (.ibb)
// الأساسي: Catbox (رابط دائم، من غير حساب)
// الاحتياطي/الإضافي: ImgBB عبر الـ API الرسمي (لو حطيت IMGBB_KEY) — من غير expiration

import axios from 'axios'
import FormData from 'form-data'
import { downloadMediaMessage } from '@whiskeysockets/baileys'

const UA = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Mobile Safari/537.36'
const IMGBB_KEY = process.env.IMGBB_KEY || ''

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
  if (typeof found.download === 'function') {
    try {
      const b = await found.download()
      if (b?.length) return b
    } catch {}
  }
  const fakeWAMsg = { key: found.key, message: found.message || { imageMessage: found.msg || found } }
  return await downloadMediaMessage(fakeWAMsg, 'buffer', {}, {
    logger: { info: () => {}, error: console.error, warn: () => {} },
    reuploadRequest: conn.updateMediaMessage?.bind(conn)
  })
}

// ─── Catbox (دائم) ─────────────────────────────────────────────────
async function uploadCatbox(buf, filename) {
  const form = new FormData()
  form.append('reqtype', 'fileupload')
  form.append('fileToUpload', buf, { filename, contentType: 'image/jpeg' })

  const r = await axios.post('https://catbox.moe/user/api.php', form, {
    headers: { ...form.getHeaders(), 'User-Agent': UA },
    timeout: 60000,
    maxBodyLength: Infinity,
    responseType: 'text',
    transformResponse: [d => d],
    validateStatus: () => true
  })
  const url = String(r.data || '').trim()
  if (r.status !== 200 || !/^https?:\/\//i.test(url)) throw new Error(`catbox: ${r.status} ${url.slice(0, 80)}`)
  return url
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

    const name = `img_${Date.now()}.jpg`
    const errors = []
    let catboxUrl = null
    let imgbb = null

    try { catboxUrl = await uploadCatbox(buf, name) } catch (e) { errors.push(e.message); console.error('[IBB:catbox]', e.message) }
    try { imgbb = await uploadImgbb(buf, name) } catch (e) { errors.push(e.message); console.error('[IBB:imgbb]', e.message) }

    if (!catboxUrl && !imgbb) throw new Error(errors.join(' | ') || 'فشل الرفع')

    let text = '✅ *تم رفع الصورة*\n'
    if (catboxUrl) text += `\n🔗 *Catbox (دائم):*\n${catboxUrl}\n`
    if (imgbb) {
      text += `\n🔗 *ImgBB:*\n${imgbb.url}\n`
      if (imgbb.del) text += `🗑️ *رابط الحذف:*\n${imgbb.del}\n`
    }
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