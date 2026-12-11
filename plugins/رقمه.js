// plugins/رقمه.js — رد على شخص (أو منشنه) واكتب .رقمه يجيب الرقم والـ JID والـ LID

const digits = j => String(j || '').split('@')[0].split(':')[0].replace(/\D/g, '')

async function resolveIds(conn, m, target) {
  let jid = target.endsWith('@s.whatsapp.net') ? target : null
  let lid = target.endsWith('@lid') ? target : null

  // من بيانات الجروب (فيها الرقم الحقيقي والـ LID)
  if (m.isGroup) {
    try {
      const md = await conn.groupMetadata(m.chat)
      const p = md.participants.find(x => [x.id, x.jid, x.lid, x.phoneNumber].some(v => v && v === target))
      if (p) {
        const pn = [p.phoneNumber, p.jid, p.id].find(v => v && v.endsWith('@s.whatsapp.net'))
        const ln = [p.lid, p.id, p.jid].find(v => v && v.endsWith('@lid'))
        jid = jid || pn || null
        lid = lid || ln || null
      }
    } catch {}
  }

  // من مخزن الـ LID في باليز (لو النسخة بتدعمه)
  if (!jid && lid) {
    try {
      const r = await conn.signalRepository?.lidMapping?.getPNForLID?.(lid)
      if (r) jid = String(r).includes('@') ? r : r + '@s.whatsapp.net'
    } catch {}
  }
  return { jid, lid }
}

let handler = async (m, { conn }) => {
  const target = m.quoted?.sender || m.mentionedJid?.[0] || m.sender
  if (!target) return m.reply('↩️ رد على رسالة الشخص أو منشنه، واكتب .رقمه')

  const { jid, lid } = await resolveIds(conn, m, target)
  const num = jid ? digits(jid) : ''
  let name = ''
  try { name = (await conn.getName?.(jid || target)) || '' } catch {}

  const lines = ['📱 *معلومات الشخص*', '']
  if (name) lines.push(`👤 الاسم: ${name}`)
  lines.push(num ? `📞 الرقم: +${num}` : '📞 الرقم: مخفي (واتساب مديني LID بس ومقدرتش أطلعه)')
  lines.push(`🆔 JID: ${jid || '—'}`)
  if (lid) lines.push(`🔗 LID: ${lid}`)
  if (num) lines.push('', `💬 wa.me/${num}`)

  await conn.sendMessage(m.chat, { text: lines.join('\n') }, { quoted: m })
}

handler.help = ['رقمه']
handler.tags = ['tools']
handler.command = /^(رقمه|رقمو|رقم_الشخص|jid)$/i

export default handler