// plugins/متبند.js — يفحص لو الرقم موجود على واتساب ولا لأ (غالبًا متبند)
// .متبند 01012345678
// .متبند 201012345678 201112345678      (لحد 15 رقم)
// أو رد على شخص / منشنه واكتب .متبند

const sleep = ms => new Promise(r => setTimeout(r, ms))

// 01012345678 → 201012345678
function norm(s) {
  let d = String(s).replace(/\D/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  if (/^01\d{9}$/.test(d)) d = '2' + d
  else if (/^1\d{9}$/.test(d)) d = '20' + d
  return d
}

async function check(conn, num) {
  const jid = num + '@s.whatsapp.net'
  let exists = false
  try {
    const r = await conn.onWhatsApp(jid)
    exists = !!(Array.isArray(r) ? r[0]?.exists : r?.exists)
  } catch (e) {
    return { num, error: e?.message || 'فشل الفحص' }
  }
  if (!exists) return { num, exists: false }

  let about = '', hasPic = false
  try {
    const st = await conn.fetchStatus(jid)
    const x = Array.isArray(st) ? st[0] : st
    about = x?.status?.status ?? (typeof x?.status === 'string' ? x.status : '') ?? ''
  } catch {}
  try { hasPic = !!(await conn.profilePictureUrl(jid, 'image')) } catch {}
  return { num, exists: true, about, hasPic }
}

let handler = async (m, { conn, text }) => {
  let nums = []
  const typed = (text || '').split(/[\s,،\n]+/).map(norm).filter(x => x.length >= 8 && x.length <= 15)
  if (typed.length) nums = typed
  else {
    const t = m.quoted?.sender || m.mentionedJid?.[0]
    if (t && t.endsWith('@lid')) return m.reply('⚠️ الشخص ظاهر عندي بـ LID (الرقم مخفي). اكتب الرقم بإيدك: .متبند 010xxxxxxxx')
    if (t) nums = [norm(t)]
  }
  nums = [...new Set(nums)].slice(0, 15)
  if (!nums.length) return m.reply('📌 اكتب الرقم: .متبند 01012345678\nأو رد على شخص واكتب .متبند')

  const out = []
  for (const n of nums) {
    const r = await check(conn, n)
    if (r.error) out.push(`⚠️ +${r.num} — ${r.error}`)
    else if (!r.exists) out.push(`❌ +${r.num} — مش موجود على واتساب (متبند أو مش مسجل أصلًا)`)
    else out.push(`✅ +${r.num} — مسجل على واتساب${r.about ? `\n   📝 ${String(r.about).slice(0, 60)}` : ''}${r.hasPic ? '\n   🖼️ عنده صورة' : ''}`)
    if (nums.length > 1) await sleep(1200)
  }

  const note = out.some(l => l.startsWith('❌'))
    ? '\n\n💡 ❌ = متبند أو مش مسجل أصلًا (واتساب مبيفرّقش).\n⚠️ ✅ مش دليل إن الرقم مش متبند: الحساب المتبند ممكن يفضل ظاهر كمسجل.'
    : '\n\n⚠️ ✅ معناها "مسجل" بس، مش إنه مش متبند. الحساب المتبند ممكن يفضل ظاهر كمسجل.'
  await conn.sendMessage(m.chat, { text: '🔎 *فحص الأرقام*\n\n' + out.join('\n') + note }, { quoted: m })
}

handler.help = ['متبند']
handler.tags = ['tools']
handler.command = /^(متبند|فحص_رقم|checkban)$/i

export default handler