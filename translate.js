// 無料の翻訳だけを使う。両方だめなら null（呼ぶ側は元の言葉のまま出す）。
import { hasKana } from './core.js';

const memo = new Map();
async function get(url, init, ms) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}
async function google(texts, from, to, ms) {
  const body = new URLSearchParams();
  for (const t of texts) body.append('q', t);
  const r = await get(`https://translate.googleapis.com/translate_a/t?client=gtx&sl=${from}&tl=${to}&format=text`, { method: 'POST', body }, ms);
  const out = r.map((x) => (Array.isArray(x) ? x[0] : x));
  if (out.length !== texts.length || out.some((x) => typeof x !== 'string')) throw new Error('翻訳の数が合いません');
  return out;
}
async function myMemory(text, from, to, ms) {
  const r = await get(`https://api.mymemory.translated.net/get?${new URLSearchParams({ q: text.slice(0, 450), langpair: `${from === 'auto' ? 'Autodetect' : from}|${to}` })}`, {}, ms);
  if (Number(r.responseStatus) !== 200 || !r.responseData?.translatedText) throw new Error(`MyMemory ${r.responseStatus}`);
  return r.responseData.translatedText;
}

// 返り値: { texts: (string|null)[], error?: string }
export async function translate(texts, { from = 'auto', to = 'ja', timeout = 8000 } = {}) {
  const key = (t) => `${to}:${t}`;
  const todo = [...new Set(texts)].filter((t) => t && !memo.has(key(t)) && !(to === 'ja' && hasKana(t)));
  let error;
  for (let i = 0; i < todo.length;) {
    const part = [];
    for (let n = 0; i < todo.length && part.length < 40 && (n += todo[i].length) < 4000 || !part.length;) part.push(todo[i++]);
    try {
      (await google(part, from, to, timeout)).forEach((t, j) => memo.set(key(part[j]), t));
    } catch (e) {
      error = `Google翻訳: ${e.message}`;
      // 予備は1日の無料枠が小さいので、短い1件だけの時に使う。
      if (part.length === 1) {
        try { memo.set(key(part[0]), await myMemory(part[0], from, to, timeout)); error = undefined; } catch (e2) { error += ` / MyMemory: ${e2.message}`; }
      }
    }
  }
  return { texts: texts.map((t) => (!t ? t : to === 'ja' && hasKana(t) ? t : memo.get(key(t)) ?? null)), error };
}
