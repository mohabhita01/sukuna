// plugins/channel-link.js
/* ═══════════════════════════════════════
   𝑺𝑼𝑲𝑼𝑵𝑨 CHANNEL FORWARD
   كل رسالة البوت يبعتها بتظهر كأنها معاد توجيهها من القناة
═══════════════════════════════════════ */

const INVITE_CODE = '0029VbBilcVAO7RNV5OlOI0j'

// لو الجلب التلقائي فشل، حط هنا الـ JID بتاع القناة (شكله 120363xxxxxxxxxx@newsletter)
const MANUAL_JID = ''
const MANUAL_NAME = ''

// أنواع رسائل مش بنلمسها
const SKIP_KEYS = ['react', 'delete', 'edit', 'poll', 'forward', 'disappearingMessagesInChat']

let patchedConn = null
let infoPromise = null

function getChannelInfo(conn) {
  if (infoPromise) return infoPromise
  infoPromise = (async () => {
    if (MANUAL_JID) return { jid: MANUAL_JID, name: MANUAL_NAME || 'SUKUNA BOT' }
    try {
      const meta = await conn.newsletterMetadata('invite', INVITE_CODE)
      const jid = meta?.id
      const name = meta?.thread_metadata?.name?.text || meta?.name || 'SUKUNA BOT'
      if (jid) return { jid, name }
    } catch (e) {
      console.error('[CHANNEL FORWARD] فشل جلب بيانات القناة:', e.message)
    }
    infoPromise = null // نجرب تاني في الرسالة الجاية
    return null
  })()
  return infoPromise
}

const handler = m => m

handler.before = async function (m, { conn }) {
  try {
    if (!conn || conn === patchedConn) return false
    patchedConn = conn

    if (!conn._origSendMessage) conn._origSendMessage = conn.sendMessage.bind(conn)
    const original = conn._origSendMessage

    conn.sendMessage = async (jid, content, ...rest) => {
      try {
        if (
          content && typeof content === 'object' &&
          jid !== 'status@broadcast' &&
          !SKIP_KEYS.some(k => k in content)
        ) {
          const info = await getChannelInfo(conn)
          if (info) {
            const old = content.contextInfo || {}
            content = {
              ...content,
              contextInfo: {
                ...old,
                isForwarded: true,
                forwardingScore: 1,
                forwardedNewsletterMessageInfo: {
                  newsletterJid: info.jid,
                  newsletterName: info.name,
                  serverMessageId: 100
                }
              }
            }
          }
        }
      } catch (e) {
        console.error('[CHANNEL FORWARD ERROR]', e.message)
      }
      return original(jid, content, ...rest)
    }
  } catch (e) {
    console.error('[CHANNEL FORWARD ERROR]', e.message)
  }
  return false
}

export default handler