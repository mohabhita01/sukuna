/**
 * plugins/roblox.js
 * .roblox <اسم الحساب>
 */

import axios from 'axios';

const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' };

function formatNum(n) {
  if (n == null) return '—';
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1) + 'K';
  return String(n);
}

function formatLastOnline(isoStr) {
  if (!isoStr) return null;
  const date = new Date(isoStr);
  if (Number.isNaN(date.getTime())) return null;

  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  let relative = 'الآن';
  if (diffSec >= 31536000) relative = `منذ ${Math.floor(diffSec / 31536000)} سنة`;
  else if (diffSec >= 2592000) relative = `منذ ${Math.floor(diffSec / 2592000)} شهر`;
  else if (diffSec >= 86400) relative = `منذ ${Math.floor(diffSec / 86400)} يوم`;
  else if (diffSec >= 3600) relative = `منذ ${Math.floor(diffSec / 3600)} ساعة`;
  else if (diffSec >= 60) relative = `منذ ${Math.floor(diffSec / 60)} دقيقة`;

  const formattedDate = date.toLocaleString('ar-EG', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });

  return `${relative} (${formattedDate})`;
}

async function getUserId(username) {
  const res = await axios.post(
    'https://users.roblox.com/v1/usernames/users',
    { usernames: [username], excludeBannedUsers: false },
    { headers: { 'Content-Type': 'application/json', ...UA }, timeout: 15000 }
  );
  const user = res?.data?.data?.[0];
  if (!user) return null;
  return { id: user.id, name: user.name, displayName: user.displayName };
}

async function getAvatarUrl(userId) {
  const res = await axios.get('https://thumbnails.roblox.com/v1/users/avatar', {
    params: { userIds: userId, size: '420x420', format: 'Png', isCircular: false },
    timeout: 15000
  });
  return res?.data?.data?.[0]?.imageUrl || null;
}

async function getCounts(userId) {
  const [friends, followers, followings] = await Promise.all([
    axios.get(`https://friends.roblox.com/v1/users/${userId}/friends/count`, { timeout: 15000 }).then(r => r.data?.count ?? null).catch(() => null),
    axios.get(`https://friends.roblox.com/v1/users/${userId}/followers/count`, { timeout: 15000 }).then(r => r.data?.count ?? null).catch(() => null),
    axios.get(`https://friends.roblox.com/v1/users/${userId}/followings/count`, { timeout: 15000 }).then(r => r.data?.count ?? null).catch(() => null)
  ]);
  return { friends, followers, followings };
}

async function getUserDetails(userId) {
  try {
    const res = await axios.get(`https://users.roblox.com/v1/users/${userId}`, {
      headers: UA,
      timeout: 15000
    });
    const d = res?.data || {};
    return {
      created: d.created
        ? new Date(d.created).toLocaleDateString('ar-EG', { year: 'numeric', month: 'long', day: 'numeric' })
        : null,
      isBanned: Boolean(d.isBanned),
      description: d.description || null
    };
  } catch {
    return { created: null, isBanned: false, description: null };
  }
}

async function getPresence(userId) {
  const headers = {
    'Content-Type': 'application/json',
    ...UA,
    ...(process.env.ROBLOX_COOKIE ? { Cookie: `.ROBLOXSECURITY=${process.env.ROBLOX_COOKIE}` } : {})
  };

  try {
    const res = await axios.post(
      'https://presence.roblox.com/v1/presence/users',
      { userIds: [userId] },
      { headers, timeout: 15000 }
    );
    const p = res?.data?.userPresences?.[0];
    if (!p) {
      return { type: 0, label: '⚫ أوفلاين', game: null, lastOnline: 'مخفي / غير متاح' };
    }
    const type = p.userPresenceType ?? 0;
    const types = { 0: '⚫ أوفلاين', 1: '🟢 أونلاين', 2: '🎮 بيلعب الآن', 3: '🛠️ في الستوديو' };
    return {
      type,
      label: types[type] || '⚫ أوفلاين',
      game: p.lastLocation || null,
      lastOnline: type > 0 ? 'متصل الآن' : (formatLastOnline(p.lastOnline) || 'مخفي / غير متاح')
    };
  } catch (err) {
    const status = err?.response?.status;
    console.warn('[roblox:presence]', userId, 'status:', status || err?.message);
    return {
      type: -1,
      label: status === 401 || status === 403 ? '🔒 محجوب من السيرفر' : '⚫ غير معروف',
      game: null,
      lastOnline: status === 429 ? 'حد طلبات (429)' : 'غير متاح'
    };
  }
}

const handler = async (m, { conn, text, usedPrefix, command }) => {
  const react = (e) => conn.sendMessage(m.chat, { react: { text: e, key: m.key } }).catch(() => {});
  const username = (text || '').trim();

  if (!username) {
    return m.reply(`✳️ اكتب اسم الحساب بعد الأمر.\nمثال: ${usedPrefix}${command} builderman`);
  }

  await react('⏳');

  try {
    const user = await getUserId(username);
    if (!user) {
      await react('❌');
      return m.reply(`❌ ملقتش حساب روبلوكس باسم *"${username}"*.`);
    }

    const [avatar, counts, presence, details] = await Promise.all([
      getAvatarUrl(user.id),
      getCounts(user.id),
      getPresence(user.id),
      getUserDetails(user.id)
    ]);

    const statusLabel = details.isBanned ? '🚫 حساب محظور' : presence.label;

    const caption =
      `🎮 *${user.displayName}* (@${user.name})\n` +
      `🆔 ${user.id}\n\n` +
      `${statusLabel}${presence.game ? `\n📍 ${presence.game}` : ''}\n` +
      `🕒 آخر ظهور: ${presence.lastOnline}\n\n` +
      `👫 الأصدقاء: ${formatNum(counts.friends)}\n` +
      `👥 المتابعين: ${formatNum(counts.followers)}\n` +
      `➡️ بيتابع: ${formatNum(counts.followings)}\n` +
      (details.created ? `📅 الحساب اتعمل: ${details.created}\n` : '') +
      (details.description ? `📝 ${details.description.slice(0, 180)}\n` : '') +
      `\n🔗 https://www.roblox.com/users/${user.id}/profile\n\n` +
      `> ⛩️ SUKUNA BOT ⛩️`;

    if (avatar) {
      await conn.sendMessage(m.chat, { image: { url: avatar }, caption }, { quoted: m });
    } else {
      await m.reply(caption);
    }
    await react('✅');
  } catch (e) {
    console.error('[roblox]', e?.message || e);
    await react('❌');
    await m.reply(`❌ حصل خطأ أثناء جلب بيانات الحساب: ${e?.message || e}`);
  }
};

handler.help = ['roblox <اسم الحساب>'];
handler.tags = ['tools'];
handler.command = /^(roblox|روبلوكس)$/i;

export default handler;