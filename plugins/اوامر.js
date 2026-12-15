// plugins/اوامر.js
import axios from 'axios'
import { sendButtons, btn } from '../lib/buttons.js'

/* ═══════════════════════════════════════
   𝑺𝑼𝑲𝑼𝑵𝑨 MENU (رسالة بالصورة + قايمة منسدلة)
═══════════════════════════════════════ */

const BOT_NAME = '𝑺𝑼𝑲𝑼𝑵𝑨 𝑩𝑶𝑻'
const FOOTER = '⛩️ SUKUNA BOT ⛩️'
const CHANNEL = 'https://whatsapp.com/channel/0029VbBilcVAO7RNV5OlOI0j'

// رابط صورة (jpg/png) للبانر اللي يظهر فوق القائمة. لو سبته فاضي هتظهر من غير صورة.
const MENU_IMAGE = ''

function clockString(ms) {
  const h = Math.floor(ms / 3600000)
  const m = Math.floor((ms % 3600000) / 60000)
  const s = Math.floor((ms % 60000) / 1000)
  return [h, m, s].map(v => v.toString().padStart(2, '0')).join(':')
}

const cut = (v, max) => Array.from(String(v || '')).slice(0, max).join('')

/* ───────────── الأقسام ───────────── */
const sections = [
  {
    title: '👿 مَمَالِكُ سُوكُونَا',
    rows: [
      { header: '🎮 الألعاب',          title: '「 مَيْدَانُ الصِّرَاع 」',         id: '.ق1'  },
      { header: '⚽ الكورة',          title: '「 آلَکْوٌرةّ مًعٌ سِوٌکْوٌنِآ 」',   id: '.ق21' },
      { header: '⚙️ المشرفين',         title: '「 أَدَوَاتُ الحُكَّام 」',        id: '.ق2'  },
      { header: '🛡️ الحماية',         title: '「 دِرْعُ المَمْلَكَة 」',          id: '.ق15' },
      { header: '🧰 الأدوات',          title: '「 تَرْسَانَةُ القُوَّة 」',       id: '.ق3'  },
      { header: '🔧 الأدوات المتقدمة', title: '「 أَسْلِحَةٌ مُتَقَدِّمَة 」',     id: '.ق16' },
      { header: '⬇️ التحميل',          title: '「 نَهْبُ الملفات 」',             id: '.ق4'  },
      { header: '💰 الاقتصاد',         title: '「 خَزِينَةُ اللَّعَنَات 」',      id: '.ق5'  },
      { header: '🏷️ الألقاب',         title: '「 أَلْقَابُ المَمْلَكَة 」',       id: '.ق10' }
    ]
  },
  {
    title: '🌑 عَوَالِمُ الظَّلَام',
    rows: [
      { header: '🤖 الذكاء الاصطناعي', title: '「 عَقْلُ الشَّيطَان 」',         id: '.ق6'  },
      { header: '🖼️ الصور',           title: '「 عَيْنُ المَلِك 」',             id: '.ق11' },
      { header: '🔤 الزخارف',          title: '「 نُقُوشُ الجَحِيم 」',           id: '.ق9'  },
      { header: '🧷 الملصقات والصوتيات', title: '「 صَدَى اللَّعْنَة 」',          id: '.ق17' },
      { header: '😈 التسلية',          title: '「 مَلاهِي الجَحِيم 」',           id: '.ق7'  },
      { header: '🎉 التسلية ٢',        title: '「 مَلاهِي إِضَافِيَّة 」',         id: '.ق19' },
      { header: '🎌 الأنمي والمانجا',  title: '「 عَالَمُ الأَنْمِي 」',           id: '.ق14' }
    ]
  },
  {
    title: '🕌 النُّورُ وَالأَسْرَار',
    rows: [
      { header: '🕌 الدين',            title: '「 النُّور وَسْط الظَّلام 」',     id: '.ق8'  },
      { header: '🤲 الادعية',         title: 'ادعي الي ربك',                    id: '.ق20' },
      { header: '🤖 البوتات الفرعية',  title: '「 جُنُودُ سُوكُونَا 」',           id: '.ق22' },
      { header: '👿 المطور',          title: '「 صَانِعُ اللَّعْنَة 」',         id: '.ق12' },
      { header: '📋 كل الأوامر',      title: '「 سِجِلُّ القُوَّة كَامِلاً 」',   id: '.كل_الاوامر' }
    ]
  }
]

/* تحويل الأقسام لصيغة single_select (العنوان = اسم القسم، الوصف = الاسم الملكي) */
const nativeSections = sections.map(s => ({
  title: cut(s.title, 24),
  rows: s.rows.map(r => ({
    title: cut(r.header, 24),
    description: cut(r.title, 72),
    id: r.id
  }))
}))

/* ───────────── Baileys ───────────── */
let baileysCache = null
async function getBaileys() {
  if (baileysCache) return baileysCache
  for (const name of ['angularsockets', '@whiskeysockets/baileys']) {
    try {
      const mod = await import(name)
      const generate = mod.generateWAMessageFromContent ?? mod.default?.generateWAMessageFromContent
      const proto = mod.proto ?? mod.default?.proto
      if (generate) return (baileysCache = { generate, proto })
    } catch {}
  }
  throw new Error('generateWAMessageFromContent مش موجودة')
}

const BIZ_NODE = {
  tag: 'biz', attrs: {},
  content: [{
    tag: 'interactive',
    attrs: { type: 'native_flow', v: '1' },
    content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }]
  }]
}

/* ───────────── الصورة ───────────── */
let thumbCache = null

async function loadThumb(url) {
  if (!url) return null
  const r = await axios.get(url, { responseType: 'arraybuffer', timeout: 25000, maxContentLength: 15 * 1024 * 1024 })
  let buf = Buffer.from(r.data)
  try {
    const sharp = (await import('sharp')).default
    buf = await sharp(buf).resize(600, 300, { fit: 'cover', position: 'center' }).jpeg({ quality: 80 }).toBuffer()
  } catch (e) { console.log('[menu] sharp:', e?.message) }
  return buf
}

/* ───────────── رسالة الأزرار الرئيسية (بالصورة) ───────────── */
async function sendMainButtons(conn, jid, { text, buttons, mentions = [], quoted }) {
  const { generate } = await getBaileys()

  if (MENU_IMAGE && !thumbCache) {
    try { thumbCache = await loadThumb(MENU_IMAGE) } catch (e) { console.log('[menu] تحميل الصورة فشل:', e?.message) }
  }
  const jpegThumbnail = thumbCache || undefined

  const build = opts => generate(jid, {
    buttonsMessage: {
      contentText: text,
      footerText: FOOTER,
      headerType: 6,
      locationMessage: { degreesLatitude: 0, degreesLongitude: 0, name: BOT_NAME, address: BOT_NAME, jpegThumbnail },
      viewOnce: true,
      contextInfo: mentions.length ? { mentionedJid: mentions } : {},
      buttons: buttons.map(b => ({ buttonId: String(b.id), buttonText: { displayText: b.text }, type: 1 }))
    }
  }, { userJid: conn.user?.id || conn.user?.jid, ...opts })

  const relay = async msg => {
    await conn.relayMessage(msg.key.remoteJid || jid, msg.message, { messageId: msg.key.id, additionalNodes: [BIZ_NODE] })
    return msg
  }

  try { return await relay(build({ quoted })) }
  catch (e1) {
    console.error('[menu] الإرسال مع quoted فشل:', e1?.message || e1)
    return await relay(build({}))
  }
}

/* ───────────── القايمة المنسدلة (بتفتح فعلاً) ───────────── */
async function sendList(conn, jid, { text, buttonText, listSections, quoted }) {
  const { generate, proto } = await getBaileys()

  const content = {
    viewOnceMessage: {
      message: {
        messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
        interactiveMessage: proto.Message.InteractiveMessage.create({
          body: { text },
          footer: { text: FOOTER },
          header: { title: '', subtitle: '', hasMediaAttachment: false },
          nativeFlowMessage: {
            buttons: [{
              name: 'single_select',
              buttonParamsJson: JSON.stringify({ title: buttonText, sections: listSections })
            }],
            messageParamsJson: ''
          }
        })
      }
    }
  }

  const build = opts => generate(jid, content, { userJid: conn.user?.id || conn.user?.jid, ...opts })

  const relay = async msg => {
    await conn.relayMessage(jid, msg.message, { messageId: msg.key.id, additionalNodes: [BIZ_NODE] })
    return msg
  }

  try { return await relay(build({ quoted })) }
  catch (e1) {
    console.error('[menu] القايمة مع quoted فشلت:', e1?.message || e1)
    return await relay(build({}))
  }
}

/* ───────────── HANDLER ───────────── */
const handler = async (m, ctx) => {
  const { conn, command, usedPrefix = '.' } = ctx
  const cmd = String(command || '').replace(/^[.!#/]/, '')

  try {
    /* زرار القناة */
    if (cmd === 'قناة_المطور') {
      return conn.sendMessage(m.chat, { text: `📢 *قناة المطور:*\n${CHANNEL}\n\n> ${FOOTER}` }, { quoted: m })
    }

    /* زرار الأقسام ← القايمة المنسدلة */
    if (cmd === 'قائمة_الاقسام') {
      try {
        // الطريقة الأساسية: نفس مكتبة الأزرار اللي بتفتح القايمة عندك
        return await sendButtons(conn, m.chat, {
          text: '🩸 *اخْتَرْ قِسْمَكَ أَيُّهَا الضَّعِيف*',
          buttons: [btn.list('🩸 الأقسام', sections)]
        }, m)
      } catch (e) {
        console.error('[menu] btn.list فشلت، هجرب الإرسال اليدوي:', e?.stack || e)
        return await sendList(conn, m.chat, {
          text: '🩸 *اخْتَرْ قِسْمَكَ أَيُّهَا الضَّعِيف* 👇',
          buttonText: '🩸 الأقسام',
          listSections: nativeSections,
          quoted: m
        })
      }
    }

    /* القائمة الرئيسية */
    const rtotalreg = Object.keys(global.db.data.users || {}).length
    const now = new Date()
    const week = now.toLocaleDateString('ar-TN', { weekday: 'long' })
    const time = now.toLocaleDateString('ar-TN', { year: 'numeric', month: 'long', day: 'numeric' })
    const uptime = clockString(process.uptime() * 1000)

    const user = global.db.data.users[m.sender] || {}
    const level = user.level || user.exp || user.xp || 0
    const role = user.role || user.rank || 'بَشَرٌ تَافِه'
    const mentionId = m.sender

    await conn.sendMessage(m.chat, { react: { text: '🩸', key: m.key } })

    const menuText = `
🔱 *S U K U N A  B O T* 🔱
𝒌𝒊𝒏𝒈 𝒐𝒇 𝒄𝒖𝒓𝒔𝒆𝒔 ⚡️

🩸 *هَهْ…* جِئْتَ تَسْتَدْعِينِي يَا *@${mentionId.split('@')[0]}*؟
*أَنْتَ تَعْرِفُ ثَمَنَ هَذَا…*

━━━━━━━━━━━━━━━━━━━━━━━

📅 *اليوم* ⟶ ${week}
📆 *التاريخ* ⟶ ${time}
⏱️ *وقت تشغيلي* ⟶ \`${uptime}\`

━━━━━━━━━━━━━━━━━━━━━━━

🎖️ *مستواك* ⟶ ${level}
👑 *رتبتك* ⟶ ${role}
👥 *العبيد المسجّلون* ⟶ ${rtotalreg}

━━━━━━━━━━━━━━━━━━━━━━━
*❝ لا يُوجَدُ عَدُوٌّ لَا أَسْتَطِيعُ سَحْقَهُ…*
*   وَلا طَلَبٌ لا يَأْتِي بِثَمَن ❞*
━━━━━━━━━━━━━━━━━━━━━━━

👇 *اخْتَرْ مِنَ الأَزْرَارِ بِالأَسْفَل*`.trim()

    try {
      await sendMainButtons(conn, m.chat, {
        text: menuText,
        mentions: [mentionId],
        quoted: m,
        buttons: [
          { id: `${usedPrefix}قائمة_الاقسام`, text: '🗂️ الأقسام' },
          { id: `${usedPrefix}تواصل`,        text: '👿 المطور' },
          { id: `${usedPrefix}قناة_المطور`,   text: '📢 القناة' }
        ]
      })
    } catch (e) {
      // احتياطي: الشكل القديم لو الجديد فشل، عشان القائمة متقعش
      console.error('[menu] الأزرار الجديدة فشلت، هرجع للقديم:', e?.stack || e)
      await sendButtons(conn, m.chat, {
        text: menuText,
        video: { url: 'https://files.catbox.moe/2bi3iw.mp4' },
        gif: true,
        mentions: [mentionId],
        buttons: [
          btn.list('🩸 اخْتَرْ قِسْمَكَ أَيُّهَا الضَّعِيف', sections),
          btn.url('🩸 مَمْلَكَةُ المُطَوِّر', CHANNEL),
          btn.reply('☠️ تَحَدَّثْ إِلَى الصَّانِع', '.تواصل')
        ]
      }, m)
    }

  } catch (err) {
    console.error('[ SUKUNA BOT ] خطأ في القائمة:', err)
    await conn.sendMessage(m.chat, {
      text: '🩸 *حَتَّى مَلِكُ اللَّعَنَات يَوَاجِهُ عَقَبَات…*\n⚠️ حدث خطأ أثناء تحميل القائمة!'
    }, { quoted: m })
  }
}

handler.help = ['menu', 'اوامر']
handler.tags = ['main']
handler.command = ['menu', 'اوامر', 'القائمة', 'قائمة_الاقسام', 'قناة_المطور']

export default handler