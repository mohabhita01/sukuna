// plugins/رقمه.js — رد على شخص (أو منشنه) واكتب .رقمه يجيب الرقم والـ JID والـ LID

import fs from 'fs'

const MAP_FILE = './data/lid-map.json'
let MAP = {}
try { MAP = JSON.parse(fs.readFileSync(MAP_FILE, 'utf8')) } catch {}
let dirty = false
const t = setInterval(() => {
  if (!dirty) return
  dirty = false
  try { fs.mkdirSync('./data', { recursive: true }); fs.writeFileSync(MAP_FILE, JSON.stringify(MAP)) } catch {}
}, 30000)
t.unref?.()

const lidKey = j => String(j).split(':')[0].split('@')[0]

// بيتعلم ربط LID ↔ رقم من أي رسالة
function learn(a, b) {
  const v = [a, b].filter(Boolean).map(String)
  const lid = v.find(x => x.endsWith('@lid'))
  const pn = v.find(x => x.endsWith('@s.whatsapp.net'))
  if (!lid || !pn) return
  const val = pn.split(':')[0].split('@')[0] + '@s.whatsapp.net'
  if (MAP[lidKey(lid)] !== val) { MAP[lidKey(lid)] = val; dirty = true }
}

export async function before(m) {
  try {
    const k = m.key || {}
    learn(k.participant, k.participantAlt)
    learn(k.participant, k.participantPn)
    learn(k.participant, m.sender)
    learn(k.remoteJid, k.remoteJidAlt)
    learn(k.remoteJid, k.senderPn)
  } catch {}
  return false
}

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
        learn(pn, ln)
      }
    } catch {}
  }

  // من اللي اتعلمه البلجن من رسايل الناس
  if (!jid && lid && MAP[lidKey(lid)]) jid = MAP[lidKey(lid)]

  // من جهات الاتصال المخزنة
  if (!jid && lid) {
    try {
      const cs = conn.contacts || conn.store?.contacts || {}
      for (const [k, c] of Object.entries(cs)) {
        if (c && (c.lid === lid || c.lidJid === lid)) {
          const pn = [c.id, k, c.phoneNumber, c.jid].find(v => v && String(v).endsWith('@s.whatsapp.net'))
          if (pn) { jid = pn; break }
        }
      }
    } catch {}
  }

  // من مخزن الـ LID في باليز (لو النسخة بتدعمه)
  if (!jid && lid) {
    try {
      const lm = conn.signalRepository?.lidMapping
      const r = (await lm?.getPNForLID?.(lid)) || (await lm?.getPNForLID?.(lidKey(lid)))
      if (r) jid = String(r).includes('@') ? r : r + '@s.whatsapp.net'
    } catch {}
  }
  return { jid, lid }
}

let handler = async (m, { conn, args }) => {
  const target = m.quoted?.sender || m.mentionedJid?.[0] || m.sender
  if (!target) return m.reply('↩️ رد على رسالة الشخص أو منشنه، واكتب .رقمه')

  if ((args?.[0] || '') === 'debug') {
    let p = null
    try { p = (await conn.groupMetadata(m.chat)).participants.find(x => [x.id, x.jid, x.lid, x.phoneNumber].some(v => v && v === target)) } catch {}
    const info = {
      target, participant: p,
      contact: (conn.contacts || conn.store?.contacts || {})[target],
      quotedKey: m.quoted?.fakeObj?.key, myKey: m.key,
      hasLidMapping: !!conn.signalRepository?.lidMapping, mapSize: Object.keys(MAP).length
    }
    let out = ''
    try { out = JSON.stringify(info, (k, v) => typeof v === 'bigint' ? String(v) : v, 1) } catch (e) { out = String(e) }
    return m.reply(out.slice(0, 3000))
  }

  const { jid, lid } = await resolveIds(conn, m, target)
  const num = jid ? digits(jid) : ''
  let name = ''
  try { name = (await conn.getName?.(jid || target)) || '' } catch {}

  const lines = ['📱 *معلومات الشخص*', '']
  if (name) lines.push(`👤 الاسم: ${name}`)
  lines.push(num ? `📞 الرقم: +${num}` : '📞 الرقم: مخفي (واتساب مديني LID بس ومقدرتش أطلعه)\n💡 خليه يبعت أي رسالة في الجروب وجرّب تاني، البلجن بيتعلم الرقم من رسايله')
  lines.push(`🆔 JID: ${jid || '—'}`)
  if (lid) lines.push(`🔗 LID: ${lid}`)
  if (num) lines.push('', `💬 wa.me/${num}`)

  await conn.sendMessage(m.chat, { text: lines.join('\n') }, { quoted: m })
}

handler.help = ['رقمه']
handler.tags = ['tools']
handler.command = /^(رقمه|رقمو|رقم_الشخص|jid)$/i

export default handler