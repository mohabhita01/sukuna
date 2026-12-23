let handler = async (m, { conn, participants, usedPrefix, command }) => {
  let developerNumber = '201036547166'; // رقم المطور (أرقام فقط بدون @s.whatsapp.net)

  let kickte = `*مــنشـن الـشـخص !*`;

  if (!m.mentionedJid[0] && !m.quoted)
    return m.reply(kickte, m.chat, { mentions: conn.parseMention(kickte) });

  let user = m.mentionedJid[0] ? m.mentionedJid[0] : m.quoted.sender;

  // تطبيع الرقم (نشيل أي حروف مش أرقام) عشان نقارن بغض النظر عن صيغة الـ JID
  let userDigits = String(user || '').replace(/[^0-9]/g, '');

  // التحقق إذا كان المستخدم هو المطور
  if (userDigits === developerNumber) {
    return m.reply(
      `*عايزني أطرد مطوري يبنلعرص؟!*`,
      m.chat,
      { mentions: [user] }
    );
  }

  let owr = m.chat.split`-`[0];
  await conn.groupParticipantsUpdate(m.chat, [user], 'remove');
  m.reply(
    `*❍━━━══━━❪⛩️❫━━══━━━❍*\n*｢⚡️｣⇇تـم ركلك بـي نـجـاح*\n*｢⚡️｣⇇بـي امـر مـن↜┊@${m.sender.split('@')[0]}┊*\n*❍━━━══━━❪⛩️❫━━══━━━❍*`
  );
};

handler.help = ['kick @user'];
handler.tags = ['group'];
handler.command = ['kick', 'ركل'];
handler.admin = true;
handler.group = true;
handler.botAdmin = true;

export default handler;