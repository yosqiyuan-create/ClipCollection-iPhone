// ブラウザーから直接聞けない物だけの中継。動画の本体は通さない。
const LIMIT = 30;
const TIMEOUT = 9500;
const UA = 'ClipCollection/1.0.1';

class Refused extends Error {}

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

async function ask(url, as) {
  let res;
  try {
    res = await fetch(url, { headers: { 'user-agent': UA, accept: '*/*' }, signal: AbortSignal.timeout(TIMEOUT) });
  } catch (e) {
    throw new Refused(e.name === 'TimeoutError' ? '時間内に返事がありませんでした' : `つながりませんでした（${e.message}）`);
  }
  if (!res.ok) throw new Refused(`相手が断りました（HTTP ${res.status}）`);
  return as === 'json' ? res.json() : res.text();
}

const plain = (s) => String(s || '').replace(/<[^>]*>/g, ' ').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

// ニコニコの公式の検索窓口は、ブラウザーから直接は聞けないため、ここを通す。
async function niconico(p) {
  const q = (p.get('q') || '').trim().slice(0, 100);
  if (!q) return json({ error: '検索の内容が正しくありません' }, 400);
  const u = new URL('https://snapshot.search.nicovideo.jp/api/v2/snapshot/video/contents/search');
  u.search = new URLSearchParams({
    q, targets: 'title,tags',
    fields: 'contentId,title,description,tags,genre,lengthSeconds,thumbnailUrl',
    _sort: '-viewCounter', _limit: String(LIMIT), _context: 'ClipCollection',
  });
  try {
    const r = await ask(u, 'json');
    return json({ items: (r.data || []).map((v) => ({
      id: v.contentId, title: plain(v.title), description: plain(v.description), tags: `${v.tags || ''} ${v.genre || ''}`,
      duration: v.lengthSeconds, thumb: v.thumbnailUrl, url: `https://www.nicovideo.jp/watch/${v.contentId}`,
    })) });
  } catch (e) {
    return json({ error: e instanceof Refused ? e.message : `返事を読めませんでした（${e.message}）` }, 502);
  }
}

// Dailymotionに元からある字幕だけを渡す。
async function subtitles(p) {
  const id = p.get('id') || '';
  if (!/^[a-z0-9]{4,20}$/i.test(id)) return json({ error: '動画の番号が正しくありません' }, 400);
  try {
    const r = await ask(`https://api.dailymotion.com/video/${id}/subtitles?fields=language,url`, 'json');
    const list = r.list || [];
    const pick = list.find((s) => s.language === 'ja') || list.find((s) => s.language === 'en') || list[0];
    if (!pick) return json({ text: '' });
    const u = new URL(pick.url);
    if (!/(^|\.)(dailymotion\.com|dmcdn\.net)$/.test(u.hostname)) throw new Refused('字幕の置き場所が違います');
    u.protocol = 'https:';
    return json({ language: pick.language, text: await ask(u, 'text') });
  } catch (e) {
    return json({ error: e.message }, 502);
  }
}

export default {
  async fetch(request, env) {
    const u = new URL(request.url);
    if (!u.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const from = request.headers.get('sec-fetch-site');
    if (request.method !== 'GET' || (from && from !== 'same-origin')) return json({ error: 'このアプリの外からは使えません' }, 403);
    if (u.pathname === '/api/niconico') return niconico(u.searchParams);
    if (u.pathname === '/api/subtitles') return subtitles(u.searchParams);
    return json({ error: '見つかりません' }, 404);
  },
};
