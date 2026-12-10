// plugins/simsimi.js
import axios from 'axios'

/* ═══════════════════════════════════════
   𝑺𝑼𝑲𝑼𝑵𝑨 SIMSIMI
═══════════════════════════════════════ */

/* مصادر الـ API بالترتيب. لو واحد وقع بيجرب اللي بعده.
   لإضافة مصدر جديد: ضيف object فيه url و params(query) و parse(data) */
const SOURCES = [
  {
    name: 'engez',
    url: 'https://engez.a7a.online/api/v1/ai/ai/simsimi',
    params: q => ({ action: 'تكلم', message: q }),
    parse: d => (d?.success ? d.response?.reply : null)
  },
  {
    name: 'simsimi-official',
    url: 'https://api.simsimi.vn/v1/simtalk',
    method: 'post',
    form: q => new URLSearchParams({ text: q, lc: 'ar' }).toString(),
    parse: d => d?.message
  }
]

function panel(title, body) {
  return `🌊 *${title}*\n\n${body}`
}

/* REACTION */
async function react(conn, m, emoji) {
  try {
    if (typeof m.react === 'function') {
      await m.react(emoji)
      return
    }
    await conn.sendMessage(m.chat, { react: { text: emoji, key: m.key } })
  } catch {}
}

/* SEND */
async function send(conn, m, text) {
  const opts = m?.key ? { quoted: m } : {}
  try {
    return await conn.sendMessage(m.chat, { text }, opts)
  } catch (e) {
    return conn.sendMessage(m.chat, { text })
  }
}

/* جرّب كل المصادر بالترتيب */
async function getSimSimiResponse(query) {
  let lastError

  for (const src of SOURCES) {
    try {
      const config = {
        url: src.url,
        method: src.method || 'get',
        timeout: 15000,
        headers: { 'User-Agent': 'Mozilla/5.0' }
      }

      if (src.params) config.params = src.params(query)
      if (src.form) {
        config.data = src.form(query)
        config.headers['Content-Type'] = 'application/x-www-form-urlencoded'
      }

      const { data } = await axios.request(config)
      const reply = src.parse(data)

      if (typeof reply === 'string' && reply.trim()) return reply.trim()
      console.warn(`[SIMSIMI] ${src.name}: رد فاضي أو شكله مختلف`, JSON.stringify(data)?.slice(0, 200))
    } catch (e) {
      lastError = e
      console.error(`[SIMSIMI] ${src.name} فشل:`, e.code || e.response?.status || e.message)
    }
  }

  throw lastError || new Error('كل المصادر فشلت')
}

/* HANDLER */
const handler = async (m, { conn, text, args }) => {
  const query = (text || (Array.isArray(args) ? args.join(' ') : '') || '').trim()

  try {
    if (!query) {
      await react(conn, m, '🐤')
      return send(conn, m, panel('𝑺𝑼𝑲𝑼𝑵𝑨 𝑺𝒊𝒎𝒔𝒊𝒎𝒊',
`🐤 أهلاً بيك في سمسمي!

📍 اكتب رسالتك بعد الأمر.

⟢ مثال:
.سمسم عامل إيه؟`))
    }

    await react(conn, m, '🕰')
    const reply = await getSimSimiResponse(query)
    await react(conn, m, '☑️')
    await send(conn, m, panel('𝑺𝑼𝑲𝑼𝑵𝑨 𝑺𝒊𝒎𝒔𝒊𝒎𝒊', `🐤 *سمسم:* ${reply}`))

  } catch (error) {
    console.error('[𝑺𝑼𝑲𝑼𝑵𝑨 SIMSIMI ERROR]', error.message || error)
    await react(conn, m, '🚫')
    return send(conn, m, panel('𝑺𝑼𝑲𝑼𝑵𝑨 𝑺𝒊𝒎𝒔𝒊𝒎𝒊', `🔶️ البوت في وقت الصيانة الآن، حاول مرة أخرى بعد قليل.`))
  }
}

handler.command = /^(سمسم\.ب|سمسم|سيمسيم|simsimi)$/i
handler.tags = ['ai']
handler.help = ['سمسم.ب']

export default handler