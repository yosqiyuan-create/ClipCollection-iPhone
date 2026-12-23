// 画面に触らない決まりごと（種類分け・重なり・並べ方・字幕の読み取り）
export const VERSION = '1.0.1';
export const MEDIA = {
  tiktok: 'TikTok', reddit: 'Reddit', youtube: 'YouTube', x: 'X', instagram: 'Instagram',
  dailymotion: 'Dailymotion', vimeo: 'Vimeo', niconico: 'ニコニコ',
};

const DICTIONARY = { 心霊: 'ghost', 幽霊: 'ghost', お化け: 'ghost', 心霊現象: 'paranormal activity', 未確認生物: 'cryptid', 未確認生物体: 'cryptid', UMA: 'cryptid', 未確認飛行物体: 'UFO', UFO: 'UFO' };
export const fromDictionary = (q) => DICTIONARY[q.trim().normalize('NFKC').toUpperCase()] || (hasJapanese(q) ? '' : q.trim());

export const hasKana = (s) => /[\u3041-\u309f\u30a1-\u30fa\u30fc\uff66-\uff9d]/.test(s || '');
export const hasJapanese = (s) => hasKana(s) || /[\u3400-\u9fff]/.test(s || '');
export function isJapan(v) {
  const text = `${v.title} ${v.description || ''}`;
  return v.lang === 'ja' || hasKana(text) || (v.media === 'niconico' && hasJapanese(text));
}

const TALK_CJK = /対談|鼎談|座談会|インタビュー|解説|考察|雑談|トーク|フリートーク|語る|語り|語って|ニュース|報道|速報|記者会見|会見|講演|講座|講義|ラジオ|ポッドキャスト|朗読|怪談|レビュー|リアクション|ゆっくり(実況|解説|茶番)|VOICEROID|ボイロ|ずんだもん|質問コーナー|について話|お話し|紹介します|実況(?!中継)|社会・政治・時事|인터뷰|뉴스|해설|리뷰|采访|採訪|访谈|訪談|新闻|新聞|解说|解說/i;
const TALK_LATIN = /(?<![\p{L}\p{N}])(podcasts?|interview(s|ed|ing)?|explain(s|ed|er|ing)?|explanation|commentary|reacts?|reaction|reacting|reviews?|talk ?show|ted ?x?talks?|talks? (about|to|with)|talking (about|to|with)|discuss(es|ed|ing|ion)?|debates?|news|newscast|lectures?|q ?& ?a|story ?time|(true|scary|horror) stor(y|ies)|narrat(ed|ion|or)|audiobook|analysis|analyzed|theor(y|ies)|breakdown|documentary|press conference|testimony|testif(y|ies)|panel|webinar|tutorial|how to|entrevista|noticias|noticiero|explicad[oa]|explicación|nachrichten|erklärt|actualités|entretien|expliqué|notícias|notizie|intervista|интервью|новости|обзор)(?![\p{L}\p{N}])/iu;
export const isTalk = (v) => {
  const s = `${v.title} ${v.description || ''} ${v.tags || ''}`;
  return TALK_CJK.test(s) || TALK_LATIN.test(s);
};

const SUFFIX = /(?:\s*[-|–—•:：]\s*|\s+on\s+)(youtube|tiktok|reddit|vimeo|instagram|dailymotion|x|twitter|ニコニコ動画)\s*$/i;
export const cleanTitle = (t) => {
  let s = (t || '').trim(), last;
  do { last = s; s = s.replace(SUFFIX, '').replace(/^\s*r\/\w+\s+on\s+reddit:\s*/i, ''); } while (s !== last);
  return s || '（題名なし）';
};
const titleKey = (t) => t.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// 同じ媒体は番号、違う媒体は題名（両方に長さがあれば長さも）で同じ動画と見なす。
export class Seen {
  ids = new Set();
  titles = new Map();
  add(v) {
    const id = `${v.media}:${v.id}`;
    if (this.ids.has(id)) return false;
    const key = titleKey(v.title);
    const same = this.titles.get(key) || [];
    const distinct = /[^\u0000-\u024f]/.test(key) ? key.length >= 8 : key.length >= 16;
    if (distinct && same.some((o) => o.media !== v.media && (!o.duration || !v.duration || Math.abs(o.duration - v.duration) <= 2))) return false;
    this.ids.add(id);
    this.titles.set(key, [...same, v]);
    return true;
  }
}

// 先頭 fixed 件（もう見えている分）は動かさず、残りを媒体ごとに順番に混ぜる。
export function mix(list, fixed) {
  const head = list.slice(0, fixed);
  const groups = new Map();
  for (const v of list.slice(fixed)) groups.get(v.media)?.push(v) || groups.set(v.media, [v]);
  const rows = [...groups.values()];
  const tail = [];
  for (let i = 0; rows.some((r) => i < r.length); i++) for (const r of rows) if (r[i]) tail.push(r[i]);
  return [...head, ...tail];
}

export function parseSubtitles(text) {
  const sec = (t) => t.replace(',', '.').split(':').reduce((a, n) => a * 60 + Number(n), 0);
  const cues = [];
  for (const block of (text || '').replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->').map((s) => s.trim().split(/\s/)[0]);
    const body = lines.slice(i + 1).join(' ').replace(/<[^>]*>|\{\\[^}]*\}/g, '').trim();
    if (body) cues.push({ start: sec(a), end: sec(b), text: body });
  }
  return cues;
}

export const isEcho = (t) => !/[\p{L}\p{N}]/u.test(t) || /^[\[(（【♪*].*[\])）】♪*]$/.test(t) ||
  /^(thank(s| you)( (so|very) much)?( for watching)?|you|bye|ご視聴ありがとうございました|ありがとうございました|字幕.*)[.!。！]*$/i.test(t.trim());
