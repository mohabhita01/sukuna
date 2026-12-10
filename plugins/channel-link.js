// plugins/channel-link.js
/* ═══════════════════════════════════════
   𝑺𝑼𝑲𝑼𝑵𝑨 CHANNEL LINK
   بيضيف لينك القناة تحت كل رسالة البوت يبعتها
═══════════════════════════════════════ */

const CHANNEL_LINK = 'https://whatsapp.com/channel/0029VbBilcVAO7RNV5OlOI0j'
const FOOTER = `\n\n📢 *قناتي:* ${CHANNEL_LINK}`

function addLink(value) {
  if (typeof value !== 'string' || !value.trim()) return value
  if (value.includes(CHANNEL_LINK)) return value // متتكررش
  return value + FOOTER
}

const handler = m => m

handler.before = async function (m, { conn }) {
  try {
    // نعمل الـ patch مرة واحدة بس لكل اتصال
    if (!conn || conn._channelLinkPatched) return false
    conn._channelLinkPatched = true

    const original = conn.sendMessage.bind(conn)

    conn.sendMessage = async (jid, content, ...rest) => {
      try {
        if (content && typeof content === 'object' && jid !== 'status@broadcast') {
          if (typeof content.text === 'string') content = { ...content, text: addLink(content.text) }
          else if (typeof content.caption === 'string') content = { ...content, caption: addLink(content.caption) }
        }
      } catch {}
      return original(jid, content, ...rest)
    }
  } catch (e) {
    console.error('[CHANNEL LINK ERROR]', e.message)
  }
  return false // كمّل باقي الأوامر عادي
}

export default handler