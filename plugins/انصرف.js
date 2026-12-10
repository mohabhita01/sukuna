// plugins/group-remote.js
/* ═══════════════════════════════════════
   𝑺𝑼𝑲𝑼𝑵𝑨 GROUP REMOTE
   .قول <ايدي/لينك الجروب> <الكلام>
   .انصرف <ايدي/لينك الجروب>
═══════════════════════════════════════ */

const OWNERS = ['201036547166', '201016855501']

function panel(title, body) {
  return `🌊 *${title}*\n\n${body}`
}

async function react(conn, m, emoji) {
  try {
    if (typeof m.react === 'function') return await m.react(emoji)
    await conn.sendMessage(m.chat, { react: { text: emoji, key: m.key } })
  } catch {}
}

async function reply(conn, m, text) {
  try {
    return await conn.sendMessage(m.chat, { text }, m?.key ? { quoted: m } : {})
  } catch {
    return conn.sendMessage(m.chat, { text })
  }
}

/* يحوّل الايدي أو اللينك لـ JID */
async function resolveGroup(conn, input) {
  const link = input.match(/chat\.whatsapp\.com\/([A-Za-z0-9]{10,})/i)
  if (link) {
    const info = await conn.groupGetInviteInfo(link[1])
    return info?.id || null
  }
  const id = input.replace(/@g\.us$/i, '')
  if (/^[\d-]{10,}$/.test(id)) return `${id}@g.us`
  return null
}

const handler = async (m, { conn, text, command, isOwner }) => {
  const sender = String(m.sender || '').split('@')[0]
  const allowed = m.fromMe || isOwner || OWNERS.includes(sender)
  if (!allowed) return reply(conn, m, panel('𝑺𝑼𝑲𝑼𝑵𝑨', '🚫 الأمر ده للأونر بس.'))

  const isSay = /^قول$/i.test(command)
  const parsed = (text || '').trim().match(/^(\S+)\s*([\s\S]*)$/)

  if (!parsed) {
    return reply(conn, m, panel('𝑺𝑼𝑲𝑼𝑵𝑨', isSay
      ? `📍 اكتب ايدي أو لينك الجروب وبعده الكلام.\n\n⟢ مثال:\n.قول 120363123456789012 أهلاً يا شباب`
      : `📍 اكتب ايدي أو لينك الجروب.\n\n⟢ مثال:\n.انصرف 120363123456789012`))
  }

  const [, target, body] = parsed

  try {
    await react(conn, m, '🕰')

    const jid = await resolveGroup(conn, target)
    if (!jid) {
      await react(conn, m, '🚫')
      return reply(conn, m, panel('𝑺𝑼𝑲𝑼𝑵𝑨', '🔶️ الايدي أو اللينك مش مظبوط.'))
    }

    if (isSay) {
      const msg = body.trim() || m.quoted?.text || ''
      if (!msg) {
        await react(conn, m, '🚫')
        return reply(conn, m, panel('𝑺𝑼𝑲𝑼𝑵𝑨', '📍 اكتب الكلام اللي عايزه يتبعت بعد الايدي.'))
      }
      await conn.sendMessage(jid, { text: msg })
      await react(conn, m, '☑️')
      return reply(conn, m, panel('𝑺𝑼𝑲𝑼𝑵𝑨', `✅ اتبعتت في الجروب:\n${jid}`))
    }

    // انصرف
    await conn.groupLeave(jid)
    await react(conn, m, '☑️')
    return reply(conn, m, panel('𝑺𝑼𝑲𝑼𝑵𝑨', `👋 البوت خرج من الجروب:\n${jid}`))

  } catch (e) {
    console.error('[GROUP REMOTE ERROR]', e.message || e)
    await react(conn, m, '🚫')
    return reply(conn, m, panel('𝑺𝑼𝑲𝑼𝑵𝑨',
      `🔶️ فشل التنفيذ. اتأكد إن البوت جوه الجروب ده والايدي أو اللينك صح.\n\n${e.message || ''}`))
  }
}

handler.command = /^(قول|انصرف)$/i
handler.tags = ['owner']
handler.help = ['قول', 'انصرف']

export default handler