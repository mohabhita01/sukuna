// plugins/استبدال.js
// .استبدال  (رد على كود — رسالة نصية أو ملف .js) → يستبدل حقوق/اسم البوت الأصلي بحقوقك انت
// للمطور فقط. شغال بس على الرسالة اللي بترد عليها، مش بيدوّر على حاجة لوحده.

import fs from 'fs'
import path from 'path'
import os from 'os'

// 🔒 لرقم المطور بس (نفس نمط باقي أوامرك)
const OWNER_NUMBER = '201036547166'
const dig = j => String(j || '').split('@')[0].split(':')[0].replace(/\D/g, '')
function isOwner(m) {
  const k = m.key || {}
  const cands = [m.sender, k.participant, k.participantAlt, k.participantPn]
  return cands.some(j => dig(j) === OWNER_NUMBER)
}

/* ══════════════════════════════════════════════════
   ⚙️ جدول الاستبدال — عدّل القيم دي لحقوقك انت
   كل عنصر: [النص/الـ Regex اللي هيتدوّر عليه, البديل]
   ══════════════════════════════════════════════════ */
const REPLACEMENTS = [
  // اسم البوت (استبدل "ORVA BOT" أو أي اسم تاني تلاقيه)
  [/ORVA\s*BOT/gi, 'SUKUNA BOT'],
  [/𝑶𝑹𝑽𝑨\s*𝑩𝑶𝑻/g, '𝑺𝑼𝑲𝑼𝑵𝑨 𝑩𝑶𝑻'],
  [/ORVA/gi, 'SUKUNA'],

  // حساب تيليجرام المطور — غيّر القيمة دي لحسابك انت
  [/TELEGRAM_USER\s*=\s*["'`][^"'`]*["'`]/g, 'TELEGRAM_USER = "YOUR_TELEGRAM_HERE"'],

  // رابط قناة الواتساب — غيّر القيمة دي لقناتك انت
  [/CHANNEL_URL\s*=\s*["'`][^"'`]*["'`]/g, `CHANNEL_URL = "https://whatsapp.com/channel/0029VbBilcVAO7RNV5OlOI0j"`],

  // توقيع نصي شائع
  [/🤖\s*\*?ORVA\s*BOT\*?/gi, '🤖 *SUKUNA BOT*'],
]

function applyReplacements(code) {
  let out = code
  let count = 0
  for (const [pattern, replacement] of REPLACEMENTS) {
    const before = out
    out = out.replace(pattern, replacement)
    if (out !== before) count++
  }
  return { out, count }
}

const handler = async (m, { conn }) => {
  if (!isOwner(m)) return m.reply('❌ هذا الأمر للمطور فقط.')

  const q = m.quoted
  if (!q) {
    return m.reply(
      '✳️ رد على رسالة فيها كود (نص أو ملف .js) واكتب الأمر.\n\n' +
      'عدّل جدول REPLACEMENTS في بداية الملف لو عايز تضيف/تغيّر حاجة.'
    )
  }

  let code = ''
  let fileName = `code_${Date.now()}.js`

  try {
    if (q.text) {
      code = q.text
    } else if ((q.mimetype || '').includes('javascript') || (q.mimetype || '').includes('text')) {
      const buf = await q.download()
      code = buf.toString('utf8')
      if (q.fileName) fileName = q.fileName
    } else {
      return m.reply('❌ رد على رسالة نصية أو ملف .js فيه الكود.')
    }

    if (!code.trim()) return m.reply('❌ محتوى الرسالة فاضي.')

    const { out, count } = applyReplacements(code)

    if (!count) {
      return m.reply('ℹ️ مفيش حاجة من جدول الاستبدال اتلاقت في الكود ده. راجع REPLACEMENTS وزوّد الأنماط اللي محتاجها.')
    }

    const tmpPath = path.join(os.tmpdir(), fileName)
    fs.writeFileSync(tmpPath, out, 'utf8')

    await conn.sendMessage(m.chat, {
      document: fs.readFileSync(tmpPath),
      fileName,
      mimetype: 'application/javascript',
      caption: `✅ تم تطبيق ${count} استبدال.\n📄 ${fileName}`
    }, { quoted: m })

    fs.unlinkSync(tmpPath)
  } catch (e) {
    console.error('[استبدال]', e?.message || e)
    await m.reply(`❌ حصل خطأ: ${e?.message || e}`)
  }
}

handler.help = ['استبدال (رد على كود)']
handler.tags = ['owner']
handler.command = /^(استبدال|rebrand)$/i

export default handler