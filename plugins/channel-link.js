// plugins/channel-link.js
/* ═══════════════════════════════════════
   𝑺𝑼𝑲𝑼𝑵𝑨 CHANNEL FORWARD (debug)
═══════════════════════════════════════ */

const INVITE_CODE = '0029VbBilcVAO7RNV5OlOI0j'

// لو الجلب التلقائي فشل: حط هنا الـ JID (شكله 120363xxxxxxxxxx@newsletter)
const MANUAL_JID = ''
const MANUAL_NAME = 'SUKUNA BOT'

const SKIP_KEYS = ['react', 'delete', 'edit', 'poll', 'forward', 'disappearingMessagesInChat']

let channel = null
let logged = 0

async function loadChannel(conn) {
  if (channel) return channel
  if (MANUAL_JID) {
    channel = { jid: MANUAL_JID, name: MANUAL_NAME }
    console.log('[CHANNEL FORWARD] استخدمت الـ JID اليدوي:', channel.jid)
    return channel
  }
  if (typeof conn.newsletterMetadata !== 'function') {
    console.error('[CHANNEL FORWARD] المكتبة مفيهاش newsletterMetadata، لازم تحط MANUAL_JID')
    return null
  }
  try {
    const meta = await conn.newsletterMetadata('invite', INVITE_CODE)
    console.log('[CHANNEL FORWARD] metadata:', JSON.stringify(meta)?.slice(0, 300))
    const jid = meta?.id
    const name = meta?.thread_metadata?.name?.text || meta?.name || MANUAL_NAME
    if (jid) {
      channel = { jid, name }
      console.log('[CHANNEL FORWARD] القناة:', jid, name)
      return channel
    }
    console.error('[CHANNEL FORWARD] الـ metadata جت من غير id')
  } catch (e) {
    console.error('[CHANNEL FORWARD] فشل جلب القناة:', e.message)
  }
  return null
}

function patch(conn) {
  if (!conn || typeof conn.sendMessage !== 'function') return false

  // لو متعمله patch قبل كده (reload)، نلف حوالين الأصلي مش حوالين النسخة القديمة
  const original = conn.sendMessage.__orig || conn.sendMessage.bind(conn)

  const wrapped = async (jid, content, ...rest) => {
    try {
      if (
        content && typeof content === 'object' &&
        jid !== 'status@broadcast' &&
        !SKIP_KEYS.some(k => k in content)
      ) {
        const info = await loadChannel(conn)
        if (info) {
          content = {
            ...content,
            contextInfo: {
              ...(content.contextInfo || {}),
              isForwarded: true,
              forwardingScore: 1,
              forwardedNewsletterMessageInfo: {
                newsletterJid: info.jid,
                newsletterName: info.name,
                serverMessageId: 100
              }
            }
          }
          if (logged < 3) { logged++; console.log('[CHANNEL FORWARD] اتضافت على رسالة لـ', jid) }
        } else if (logged < 3) {
          logged++
          console.log('[CHANNEL FORWARD] مفيش بيانات قناة، الرسالة اتبعتت عادي')
        }
      }
    } catch (e) {
      console.error('[CHANNEL FORWARD ERROR]', e.message)
    }
    return original(jid, content, ...rest)
  }

  wrapped.__orig = original
  wrapped.__patched = true
  conn.sendMessage = wrapped
  console.log('[CHANNEL FORWARD] تم تفعيل الـ patch')
  return true
}

// نحاول نفعّله فوراً أول ما البلجن يتحمّل
try { patch(globalThis.conn) } catch (e) { console.error('[CHANNEL FORWARD]', e.message) }

const handler = m => m

// ولو مكانش conn جاهز وقتها، نفعّله مع أول رسالة
handler.before = async function (m, { conn }) {
  try {
    if (conn && !conn.sendMessage.__patched) patch(conn)
  } catch (e) {
    console.error('[CHANNEL FORWARD]', e.message)
  }
  return false
}

export default handler