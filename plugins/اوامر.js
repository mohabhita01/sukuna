// plugins/اوامر.js
import axios from 'axios'
import { sendButtons, btn } from '../lib/buttons.js'

/* ═══════════════════════════════════════
   𝑺𝑼𝑲𝑼𝑵𝑨 MENU
   نفس آلية ايتاشي: buttonsMessage + زرار single_select (nativeFlowInfo)
   عشان زرار "الأقسام" يفتح قايمة منسدلة
═══════════════════════════════════════ */

const BOT_NAME = '𝑺𝑼𝑲𝑼𝑵𝑨 𝑩𝑶𝑻'
const FOOTER = '⛩️ SUKUNA BOT ⛩️'
const CHANNEL = 'https://whatsapp.com/channel/0029VbBilcVAO7RNV5OlOI0j'

// صورة القائمة (بتظهر بنفس مقاس ايتاشي 300x300). لو فاضي هتظهر من غير صورة.
const MENU_IMAGE = 'https://upload.satoru.click/files/68c066.jpg'

const clockString = ms => {
  const h = Math.floor(ms / 3600000)
  const m = Math.floor((ms % 3600000) / 60000)
  const s = Math.floor((ms % 60000) / 1000)
  return [h, m, s].map(v => v.toString().padStart(2, '0')).join(':')
}

const cut = (v, max) => Array.from(String(v || '')).slice(0, max).join('')
const rid = (p = 'btn') => `${p}_${Math.random().toString(36).slice(2, 9)}`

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

/* نفس شكل صفوف ايتاشي: title + description + id */
const listSections = sections.map(s => ({
  title: cut(s.title, 24),
  rows: s.rows.map(r => ({
    title: cut(r.header, 24),
    description: cut(r.title, 72),
    id: r.id
  }))
}))

/* ───────────── Baileys ───────────── */
async function getGenerator() {
  for (const name of ['angularsockets', '@whiskeysockets/baileys']) {
    try {
      const mod = await import(name)
      const fn = mod.generateWAMessageFromContent ?? mod.default?.generateWAMessageFromContent
      if (fn) return fn
    } catch {}
  }
  throw new Error('generateWAMessageFromContent مش موجودة')
}

/* ───────────── الصورة ───────────── */
let thumbCache = null

async function loadThumb(url) {
  if (!url) return null
  const r = await axios.get(url, { responseType: 'arraybuffer', timeout: 25000, maxContentLength: 15 * 1024 * 1024, headers: { 'User-Agent': 'Mozilla/5.0' } })
  let buf = Buffer.from(r.data)
  try {
    // نفس مقاس ايتاشي بالظبط: 300x300 cover وجودة 75
    const sharp = (await import('sharp')).default
    buf = await sharp(buf).rotate().resize(300, 300, { fit: 'cover', position: 'center' }).jpeg({ quality: 75 }).toBuffer()
  } catch (e) { console.log('[menu] sharp:', e?.message) }
  return buf
}

/* ───────────── تحويل الأزرار (زي toLegacyButton في ايتاشي) ───────────── */
function toLegacyButton(b = {}) {
  if (b.type === 'list') {
    return {
      buttonId: rid('list'),
      buttonText: { displayText: b.text },
      type: 1,
      nativeFlowInfo: {
        name: 'single_select',
        paramsJson: JSON.stringify({ title: b.title || b.text, sections: b.sections })
      }
    }
  }
  if (b.type === 'url') {
    return {
      buttonId: rid('url'),
      buttonText: { displayText: b.text },
      type: 1,
      nativeFlowInfo: {
        name: 'cta_url',
        paramsJson: JSON.stringify({ display_text: b.text, url: b.url, merchant_url: b.url })
      }
    }
  }
  return { buttonId: String(b.id || rid('reply')), buttonText: { displayText: b.text }, type: 1 }
}

/* ───────────── إرسال الرسالة ───────────── */
async function sendNewButtons(conn, jid, { text, buttons, mentions = [], quoted, withImage = true }) {
  const generateWAMessageFromContent = await getGenerator()

  if (withImage && MENU_IMAGE && !thumbCache) {
    try { thumbCache = await loadThumb(MENU_IMAGE) } catch (e) { console.log('[menu] تحميل الصورة فشل:', e?.message) }
  }
  const jpegThumbnail = withImage ? (thumbCache || undefined) : undefined

  const build = opts => generateWAMessageFromContent(jid, {
    buttonsMessage: {
      contentText: text,
      footerText: FOOTER,
      headerType: 6,
      locationMessage: { degreesLatitude: 0, degreesLongitude: 0, name: BOT_NAME, address: BOT_NAME, jpegThumbnail },
      viewOnce: true,
      contextInfo: mentions.length ? { mentionedJid: mentions } : {},
      buttons: buttons.map(toLegacyButton)
    }
  }, { userJid: conn.user?.id || conn.user?.jid, ...opts })

  const biz = {
    tag: 'biz', attrs: {},
    content: [{ tag: 'interactive', attrs: { type: 'native_flow', v: '1' }, content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }] }]
  }
  const relay = async msg => {
    await conn.relayMessage(msg.key.remoteJid || jid, msg.message, { messageId: msg.key.id, additionalNodes: [biz] })
    return msg
  }

  try { return await relay(build({ quoted })) }
  catch (e1) {
    console.error('[menu] الإرسال مع quoted فشل:', e1?.message || e1)
    return await relay(build({}))
  }
}

/* زرار الأقسام (قايمة منسدلة) */
const SECTIONS_BUTTON = { type: 'list', text: '🗂️ الأقسام', title: 'اخْتَرْ قِسْمَكَ', sections: listSections }

/* ───────────── HANDLER ───────────── */
const handler = async (m, ctx) => {
  const { conn, command, usedPrefix = '.' } = ctx
  const cmd = String(command || '').replace(/^[.!#/]/, '')

  try {
    /* زرار القناة */
    if (cmd === 'قناة_المطور') {
      return conn.sendMessage(m.chat, { text: `📢 *قناة المطور:*\n${CHANNEL}\n\n> ${FOOTER}` }, { quoted: m })
    }

    /* أمر مستقل لفتح القايمة */
    if (cmd === 'قائمة_الاقسام') {
      try {
        return await sendNewButtons(conn, m.chat, {
          text: '🩸 *اخْتَرْ قِسْمَكَ أَيُّهَا الضَّعِيف* 👇',
          quoted: m,
          withImage: false,
          buttons: [SECTIONS_BUTTON]
        })
      } catch (e) {
        console.error('[menu] القايمة فشلت، هرجع للمكتبة:', e?.stack || e)
        return await sendButtons(conn, m.chat, {
          text: '🩸 *اخْتَرْ قِسْمَكَ أَيُّهَا الضَّعِيف*',
          buttons: [btn.list('🩸 الأقسام', sections)]
        }, m)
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
      await sendNewButtons(conn, m.chat, {
        text: menuText,
        mentions: [mentionId],
        quoted: m,
        buttons: [
          SECTIONS_BUTTON,
          { id: `${usedPrefix}تواصل`,      text: '👿 المطور' },
          { id: `${usedPrefix}قناة_المطور`, text: '📢 القناة' }
        ]
      })
    } catch (e) {
      // احتياطي: الشكل القديم لو الجديد فشل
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