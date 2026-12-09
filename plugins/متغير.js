// plugins/متغير.js
/**
 * 🔧 تغيير متغيرات البيئة (process.env) من الواتساب بدون Redeploy
 *
 *  .متغير NAME القيمة      ← يضبط المتغير (فورًا)
 *  .متغير NAME             ← يعرض قيمته (مخفية جزئيًا)
 *  .متغير حذف NAME         ← يمسح المتغير
 *  .متغيرات [كلمة]         ← قايمة الأسماء (والقيم مخفية) — الكلمة اختيارية للفلترة
 *
 * ⚠️ التغيير مؤقت: بيضيع مع أي Restart/Redeploy (Railway بيرجّع القيم اللي في Variables).
 * ⚠️ لمطور واحد بس (OWNER_NUMBER). الرسالة اللي فيها القيمة بتتمسح تلقائيًا لو أمكن.
 * ⚜️ SUKUNA BOT • MOHAB ⚜️
 */
const OWNER_NUMBER = '201036547166'
const BLOCKED = new Set(['NODE_OPTIONS', 'LD_PRELOAD', 'LD_LIBRARY_PATH', 'PATH', 'NODE_PATH'])
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

const dig = (j) => String(j || '').split('@')[0].split(':')[0].replace(/\D/g, '')

async function isSuperOwner(m, conn) {
  const k = m.key || {}
  const cands = [m.sender, k.participant, k.participantAlt, k.participantPn]
  if (!m.isGroup && !k.fromMe && !m.fromMe) cands.push(k.remoteJid, k.remoteJidAlt)
  if (cands.some((j) => dig(j) === OWNER_NUMBER)) return true
  if (m.isGroup && cands.some((j) => String(j || '').endsWith('@lid'))) {
    try {
      const meta = await conn.groupMetadata(m.chat)
      const ids = cands.filter(Boolean).map(dig)
      const p = (meta.participants || []).find((p) => [p.id, p.lid, p.jid].some((x) => x && ids.includes(dig(x))))
      if (p && [p.phoneNumber, p.jid, p.id].some((x) => x && String(x).endsWith('@s.whatsapp.net') && dig(x) === OWNER_NUMBER)) return true
    } catch {}
  }
  return false
}

const mask = (v) => {
  v = String(v ?? '')
  if (!v) return '(فاضي)'
  if (v.length <= 8) return '•'.repeat(v.length) + ` (${v.length})`
  return `${v.slice(0, 3)}${'•'.repeat(6)}${v.slice(-2)} (${v.length} حرف)`
}

// بعد تغيير متغيرات تليجرام لازم نقفل الاتصالات المخزّنة عشان تتفتح بالقيم الجديدة
async function resetTelegram() {
  let n = 0
  const kill = async (c) => { if (!c) return; n++; try { await c.disconnect?.() } catch {}; try { await c.destroy?.() } catch {} }
  for (const k of ['_tgClient', '_drawTgClient', '_ttsTgClient', '_mjTgClient']) { await kill(global[k]); global[k] = null }
  if (global._drawTgClients) { for (const c of Object.values(global._drawTgClients)) await kill(c); global._drawTgClients = {} }
  global._tgClientPromise = null
  global._tgImgLabel = null
  return n
}

const handler = async (m, { conn, text, usedPrefix, command }) => {
  const reply = (t) => conn.sendMessage(m.chat, { text: t }, { quoted: m })
  if (!(await isSuperOwner(m, conn))) return reply('❌ هذا الأمر خاص بالمطور الأساسي فقط.')

  const t = (text || '').trim()

  // ── قايمة
  if (/^(متغيرات|envs)$/i.test(command)) {
    const f = t.toLowerCase()
    const keys = Object.keys(process.env).filter((k) => !f || k.toLowerCase().includes(f)).sort()
    if (!keys.length) return reply('مفيش متغيرات مطابقة.')
    const lines = keys.slice(0, 80).map((k) => `• ${k} = ${mask(process.env[k])}`)
    return reply(`🔧 *المتغيرات* (${keys.length})${keys.length > 80 ? ' — أول 80' : ''}\n\n${lines.join('\n')}`)
  }

  const usage = `🔧 *متغير*\n\n• ${usedPrefix}متغير NAME القيمة ← ضبط\n• ${usedPrefix}متغير NAME ← عرض\n• ${usedPrefix}متغير حذف NAME ← مسح\n• ${usedPrefix}متغيرات [كلمة] ← القايمة\n\n⚠️ مؤقت لحد أول Restart.`
  if (!t) return reply(usage)

  // ── حذف
  const del = t.match(/^(?:حذف|مسح|delete|del)\s+(\S+)$/i)
  if (del) {
    const name = del[1]
    if (!NAME_RE.test(name)) return reply('❌ اسم المتغير غلط.')
    if (BLOCKED.has(name)) return reply('❌ المتغير ده محمي.')
    if (!(name in process.env)) return reply(`مفيش متغير باسم ${name}.`)
    delete process.env[name]
    const n = /^TG_/i.test(name) ? await resetTelegram() : 0
    return reply(`🗑️ اتمسح *${name}*${n ? `\n🔌 اتقفل ${n} اتصال تليجرام` : ''}\n⚠️ مؤقت — هيرجع من Railway بعد أول Restart.`)
  }

  const mm = t.match(/^(\S+)(?:\s+([\s\S]+))?$/)
  const name = mm[1], value = mm[2]
  if (!NAME_RE.test(name)) return reply('❌ اسم المتغير غلط (حروف إنجليزي وأرقام و _ بس).')

  // ── عرض
  if (value === undefined) {
    return reply(name in process.env ? `🔧 *${name}* = ${mask(process.env[name])}` : `مفيش متغير باسم ${name}.`)
  }

  // ── ضبط
  if (BLOCKED.has(name)) return reply('❌ المتغير ده محمي.')
  const old = process.env[name]
  process.env[name] = value.trim()

  // نمسح الرسالة اللي فيها القيمة (بتشتغل لو البوت أدمن في الجروب أو في الخاص)
  try { await conn.sendMessage(m.chat, { delete: m.key }) } catch {}

  let extra = ''
  if (/^TG_/i.test(name)) {
    const n = await resetTelegram()
    extra = `\n🔌 اتقفل ${n} اتصال تليجرام — هيتفتح بالقيم الجديدة مع أول أمر`
  }
  return reply(`✅ *${name}* ${old === undefined ? 'اتضاف' : 'اتغيّر'}\nالقيمة: ${mask(value.trim())}${extra}\n\n⚠️ مؤقت — لو عملت Restart غيّره كمان في Railway.\n🧹 امسح رسالتك لو لسه ظاهرة.`)
}

handler.help = ['متغير NAME القيمة', 'متغيرات']
handler.tags = ['owner']
handler.command = /^(متغير|env|setenv|متغيرات|envs)$/i

export default handler