// plugins/افضح.js — استعلام عن يوزر واتساب (جلب الرقم أو الـ LID)

import { USyncQuery, USyncUser } from '@whiskeysockets/baileys';

const handler = async (m, { conn, args, text }) => {
  const react = (e) => conn.sendMessage(m.chat, { react: { text: e, key: m.key } }).catch(() => {});

  // جلب اليوزر من النص أو من المنشن
  let username = (text || '').trim().replace(/^@/, '');
  if (!username && m.mentionedJid && m.mentionedJid.length > 0) {
    // لو منشن مستخدم عادي، نجيب الرقم بتاعه على طول
    const jid = m.mentionedJid[0];
    const num = jid.split('@')[0];
    return m.reply(`📊 بيانات الرقم · HELM\n\n▸ الرقم: +${num}\n▸ الحالة: منشن مباشر`);
  }

  if (!username) {
    return m.reply('❌ اكتب اليوزر بعد الأمر.\nمثال: .افضح z80c');
  }

  await react('⏳');

  try {
    // فحص لو Baileys فيها USyncQuery
    if (!USyncQuery || !USyncUser) {
      await react('❌');
      return m.reply('❌ نسخة Baileys عندك مش فيها USyncQuery. محتاج تحدث المكتبة.');
    }

    const query = new USyncQuery()
      .withContactProtocol()
      .withLIDProtocol();

    const user = new USyncUser().withUsername(username);
    query.withUser(user);

    const result = await conn.executeUSyncQuery(query);
    const entry = result?.list?.[0];

    if (!entry) {
      await react('❌');
      return m.reply(`❌ مفيش نتيجة لليوزر: ${username}`);
    }

    let lines = [`📊 بيانات الرقم · HELM`, ``];

    if (entry.pn) {
      // واتساب رجع رقم الهاتف
      const num = String(entry.pn).split('@')[0];
      lines.push(`▸ الرقم: +${num}`);
    } else {
      lines.push(`▸ الرقم: محجوب من واتساب`);
    }

    if (entry.lid) {
      lines.push(`▸ الـ ID: ${entry.lid}`);
    }

    if (entry.username) {
      lines.push(`▸ الاسم: ${entry.username}`);
    }

    lines.push(``, `📌 ملاحظة: لو الرقم محجوب، ده لأن المستخدم مفعّل اسم مستخدم ومالوش تفاعل حديث معاك.`);

    await react('✅');
    return m.reply(lines.join('\n'));

  } catch (e) {
    console.error('[افضح]', e);
    await react('❌');
    return m.reply(`❌ حصل خطأ أثناء الاستعلام:\n${e?.message || e}`);
  }
};

handler.help = ['افضح', 'رقم'];
handler.tags = ['tools'];
handler.command = /^(افضح|رقم|userinfo|whois)$/i;

export default handler;