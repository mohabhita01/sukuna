// plugins/channel-link.js
/* ═══════════════════════════════════════
   𝑺𝑼𝑲𝑼𝑵𝑨 CHANNEL FORWARD
   كل رسايل البوت بتظهر معاد توجيهها من القناة
═══════════════════════════════════════ */

const INVITE_CODE = '0029VbBilcVAO7RNV5OlOI0j'

// لو الجلب التلقائي فشل: حط الـ JID هنا (120363xxxxxxxxxx@newsletter)
const MANUAL_JID = ''
const MANUAL_NAME = 'SUKUNA BOT'

const SKIP_KEYS = ['react', 'delete', 'edit', 'poll', 'forward', 'disappearingMessagesInChat']

// أنواع الرسايل اللي بتقبل contextInfo
const CTX_TYPES = [
  'extendedTextMessage', 'imageMessage', 'videoMessage', 'audioMessage',
  'stickerMessage', 'documentMessage', 'contactMessage', 'contactsArrayMessage',
  'locationMessage', 'liveLocationMessage', 'buttonsMessage', 'listMessage',
  'templateMessage', 'interactiveMessage', 'ptvMessage'
]
// أغلفة بنفتحها وندخل جواها
const WRAPPERS = [
  'ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2',
  'viewOnceMessageV2Extension', 'documentWithCaptionMessage'
]

let channel = null
let logged = 0

async function loadChannel(conn) {
  if (channel) return channel
  if (MANUAL_JID) return (channel = { jid: MANUAL_JID, name: MANUAL_NAME })
  if (typeof conn.newsletterMetadata !== 'function') return null
  try {
    const meta = await conn.newsletterMetadata('invite', INVITE_CODE)
    const jid = meta?.id
    const name = meta?.thread_metadata?.name?.text || meta?.name || MANUAL_NAME
    if (jid) return (channel = { jid, name })
  } catch (e) {
    console.error('[CHANNEL FORWARD] فشل جلب القناة:', e.message)
  }
  return null
}

function forwardCtx(old, info) {
  if (old?.forwardedNewsletterMessageInfo) return old // متتكررش
  return {
    ...(old || {}),
    isForwarded: true,
    forwardingScore: 1,
    forwardedNewsletterMessageInfo: {
      newsletterJid: info.jid,
      newsletterName: info.name,
      serverMessageId: 100
    }
  }
}

/* بيحقن في بنية الرسالة (للـ relayMessage) */
function injectMessage(msg, info) {
  if (!msg || typeof msg !== 'object') return msg
  const out = { ...msg }

  // رسالة نص عادية (conversation) نحوّلها extendedText عشان تشيل contextInfo
  if (typeof out.conversation === 'string') {
    out.extendedTextMessage = { text: out.conversation, contextInfo: forwardCtx(null, info) }
    delete out.conversation
    return out
  }

  for (const key of Object.keys(out)) {
    if (CTX_TYPES.includes(key) && out[key] && typeof out[key] === 'object') {
      out[key] = { ...out[key], contextInfo: forwardCtx(out[key].contextInfo, info) }
    } else if (WRAPPERS.includes(key) && out[key]?.message) {
      out[key] = { ...out[key], message: injectMessage(out[key].message, info) }
    }
  }
  return out
}

function patch(conn) {
  if (!conn || typeof conn.sendMessage !== 'function') return false
  if (conn.sendMessage.__fwd) return true   // متعمله patch بالفعل

  const origSend = conn.sendMessage.bind(conn)
  const origRelay = typeof conn.relayMessage === 'function' ? conn.relayMessage.bind(conn) : null

  /* الطبقة 1: sendMessage */
  conn.sendMessage = async (jid, content, ...rest) => {
    try {
      if (content && typeof content === 'object' && jid !== 'status@broadcast' &&
          !SKIP_KEYS.some(k => k in content)) {
        const info = await loadChannel(conn)
        if (info) {
          content = { ...content, contextInfo: forwardCtx(content.contextInfo, info) }
          if (logged < 5) { logged++; console.log('[CHANNEL FORWARD] sendMessage ✓') }
        }
      }
    } catch (e) { console.error('[CHANNEL FORWARD sendMessage]', e.message) }
    return origSend(jid, content, ...rest)
  }
  conn.sendMessage.__fwd = true

  /* الطبقة 2: relayMessage (كل حاجة في الآخر بتعدّي هنا) */
  if (origRelay) {
    conn.relayMessage = async (jid, message, opts, ...rest) => {
      try {
        if (jid !== 'status@broadcast' && message && typeof message === 'object') {
          const info = await loadChannel(conn)
          if (info) {
            message = injectMessage(message, info)
            if (logged < 5) { logged++; console.log('[CHANNEL FORWARD] relayMessage ✓') }
          }
        }
      } catch (e) { console.error('[CHANNEL FORWARD relay]', e.message) }
      return origRelay(jid, message, opts, ...rest)
    }
    conn.relayMessage.__fwd = true
  }

  console.log('[CHANNEL FORWARD] تم تفعيل الـ patch (sendMessage + relayMessage)')
  return true
}

/* بيفحص كل 3 ثواني: لو الـ conn اتغير (إعادة اتصال) بيعمله patch تاني */
const ensure = () => {
  try {
    const c = globalThis.conn
    if (c && !c.sendMessage?.__fwd) patch(c)
  } catch (e) { console.error('[CHANNEL FORWARD]', e.message) }
}

ensure()
if (globalThis.__fwdTimer) clearInterval(globalThis.__fwdTimer)
globalThis.__fwdTimer = setInterval(ensure, 3000)

const handler = m => m

handler.before = async function (m, { conn }) {
  try { if (conn && !conn.sendMessage?.__fwd) patch(conn) } catch {}
  return false
}

export default handler