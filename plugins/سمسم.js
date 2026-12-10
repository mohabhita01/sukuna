// plugins/simsimi.js
import axios from 'axios'

/* ═══════════════════════════════════════
   𝑺𝑼𝑲𝑼𝑵𝑨 SIMSIMI
═══════════════════════════════════════ */

const API_URL = 'https://engez.a7a.online/api/v1/ai/ai/simsimi'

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

/* استخراج الرد من أي شكل للـ response */
function extractReply(data) {
  if (!data) return null
  if (typeof data === 'string') return data.trim() || null

  const candidates = [
    data.response?.reply,
    data.response?.message,
    data.response?.text,
    typeof data.response === 'string' ? data.response : null,
    data.reply,
    data.message,
    data.result,
    data.data?.reply,
    data.data?.message,
    data.data
  ]

  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim()
  }
  return null
}

/* SIMSIMI API */
async function getSimSimiResponse(query, attempt = 1) {
  try {
    const response = await axios.get(API_URL, {
      params: { action: 'تكلم', message: query },
      timeout: 20000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Linux; Android 10) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36',
        'Accept': 'application/json, text/plain, */*'
      },
      validateStatus: () => true // مانرميش error على الـ status، هنفحصه بنفسنا
    })

    console.log('[SIMSIMI] status:', response.status)
    console.log('[SIMSIMI] data:', JSON.stringify(response.data)?.slice(0, 500))

    if (response.status >= 500) {
      throw new Error(`API_DOWN_${response.status}`)
    }
    if (response.status >= 400) {
      throw new Error(`API_BAD_REQUEST_${response.status}`)
    }

    const reply = extractReply(response.data)
    if (reply) return reply

    return 'مش لاقي رد مناسب للكلام ده 🤔'
  } catch (error) {
    console.error(`[SIMSIMI API ERROR] attempt ${attempt}:`, error.code || '', error.message)

    // retry مرة واحدة لو المشكلة شبكة أو timeout أو 5xx
    const retryable =
      ['ECONNABORTED', 'ETIMEDOUT', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN'].includes(error.code) ||
      String(error.message).startsWith('API_DOWN_')

    if (attempt < 2 && retryable) {
      await new Promise(r => setTimeout(r, 1500))
      return getSimSimiResponse(query, attempt + 1)
    }
    throw error
  }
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
    console.error('[𝑺𝑼𝑲𝑼𝑵𝑨 SIMSIMI ERROR]', error.stack || error.message || error)
    await react(conn, m, '🚫')
    return send(conn, m, panel('𝑺𝑼𝑲𝑼𝑵𝑨 𝑺𝒊𝒎𝒔𝒊𝒎𝒊', `🔶️ البوت في وقت الصيانة الآن، حاول مرة أخرى بعد قليل.`))
  }
}

handler.command = /^(سمسم\.ب|سمسم|سيمسيم|simsimi)$/i
handler.tags = ['ai']
handler.help = ['سمسم.ب']

export default handler