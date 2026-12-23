// 媒体ごとの集め方。1回の検索で、それぞれへ1回だけ聞く。公式の窓口だけを使う。
import { plainError, settings } from './store.js';

const LIMIT = 30;
const text = (s) => new DOMParser().parseFromString(String(s || '').replace(/<br\s*\/?>/gi, ' '), 'text/html').body.textContent.replace(/\s+/g, ' ').trim();

async function ask(url, signal, headers) {
  const res = await fetch(url, { signal, headers });
  const body = await res.json().catch(() => null);
  const why = body?.error?.message || body?.developer_message || (typeof body?.error === 'string' ? body.error : '');
  if (!res.ok || !body || why) throw plainError(why ? `${why}（HTTP ${res.status}）` : `相手が断りました（HTTP ${res.status}）`);
  return body;
}

const none = (message) => Object.assign(plainError(message), { always: true });
const closed = (message) => async () => { throw none(message); };

// ask には { ja: 入れた言葉, en: 英語, region } が来る。
export const SOURCES = {
  tiktok: closed('TikTokには、無料で動画を検索できる公式の窓口がありません（研究機関向けだけです）'),
  reddit: closed('Redditは、ログインなしの検索と新しい利用申請の受付を終えています'),
  x: closed('Xの公式の検索は有料だけです'),
  instagram: closed('Instagramには、ログインなしで動画を検索できる公式の窓口がありません'),

  async youtube({ ja, en, region }, signal) {
    if (!settings.youtubeKey) throw none('YouTubeの公式の検索には無料のキーが必要です。設定に入れると検索に加わります');
    const p = new URLSearchParams({
      key: settings.youtubeKey, part: 'snippet', type: 'video', videoEmbeddable: 'true', maxResults: LIMIT,
      q: region === 'jp' ? ja : region === 'world' || ja === en ? en : `${ja}|${en}`,
      ...(region === 'jp' ? { regionCode: 'JP', relevanceLanguage: 'ja' } : {}),
    });
    const r = await ask(`https://www.googleapis.com/youtube/v3/search?${p}`, signal);
    return r.items.map(({ id, snippet: s }) => ({
      id: id.videoId, title: text(s.title), description: text(s.description),
      thumb: s.thumbnails?.medium?.url, url: `https://www.youtube.com/watch?v=${id.videoId}`,
    }));
  },

  async dailymotion({ ja, en, region }, signal) {
    const p = new URLSearchParams({
      search: region === 'jp' ? ja : en, limit: LIMIT, sort: 'relevance',
      fields: 'id,title,description,language,duration,thumbnail_360_url,tags,allow_embed',
      ...(region === 'jp' ? { languages: 'ja' } : {}),
    });
    const r = await ask(`https://api.dailymotion.com/videos?${p}`, signal);
    return r.list.filter((v) => v.allow_embed !== false).map((v) => ({
      id: v.id, title: text(v.title), description: text(v.description), tags: (v.tags || []).join(' '),
      duration: v.duration, lang: v.language, thumb: v.thumbnail_360_url, url: `https://www.dailymotion.com/video/${v.id}`,
    }));
  },

  async vimeo({ ja, en, region }, signal) {
    if (!settings.vimeoToken) throw none('Vimeoの公式の検索には無料のトークンが必要です。設定に入れると検索に加わります');
    const p = new URLSearchParams({
      query: region === 'jp' ? ja : en, per_page: LIMIT, sort: 'relevant',
      fields: 'uri,name,description,duration,language,link,pictures.sizes,tags.name,privacy.embed',
    });
    const r = await ask(`https://api.vimeo.com/videos?${p}`, signal, { authorization: `bearer ${settings.vimeoToken}` });
    return r.data.filter((v) => v.privacy?.embed !== 'private').map((v) => ({
      id: v.uri.split('/').pop(), title: text(v.name), description: text(v.description), tags: (v.tags || []).map((t) => t.name).join(' '),
      duration: v.duration, lang: v.language, url: v.link,
      thumb: (v.pictures?.sizes?.find((s) => s.width >= 295) || v.pictures?.sizes?.at(-1))?.link,
    }));
  },

  async niconico({ ja, en, region }, signal) {
    const res = await fetch(`api/niconico?${new URLSearchParams({ q: region === 'world' ? en : ja })}`, { signal });
    const body = await res.json().catch(() => null);
    if (!body) throw plainError(`この置き場所では、ニコニコへの中継（_worker.js）が動いていません（HTTP ${res.status}）`);
    if (body.error) throw plainError(body.error);
    return body.items;
  },
};
