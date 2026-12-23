// 端末内の保存（保存した検索と切り替えだけ）と、エラーした時だけのログ
import { VERSION } from './core.js';

const read = (k, fallback) => { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { fail('保存', e); } };

const old = read('clipcollection.settings', {});
export const settings = {
  region: ['all', 'jp', 'world'].includes(old.region) ? old.region : 'all',
  media: typeof old.media === 'string' ? old.media : 'all',
  youtubeKey: typeof old.youtubeKey === 'string' ? old.youtubeKey : '',
  vimeoToken: typeof old.vimeoToken === 'string' ? old.vimeoToken : '',
  translation: old.translation === true,
};
export const setSetting = (k, v) => { settings[k] = v; write('clipcollection.settings', settings); };

const list = read('clipcollection.saved', []);
export let saved = Array.isArray(list) ? list.filter((q) => typeof q === 'string') : [];
export const save = (q) => { saved = [...saved.filter((x) => x !== q), q]; write('clipcollection.saved', saved); };
export const unsave = (q) => { saved = saved.filter((x) => x !== q); write('clipcollection.saved', saved); };

const errors = [];
let onError = () => {};
export const watchErrors = (fn) => { onError = fn; };
export function fail(where, e) {
  errors.push(`[${new Date().toLocaleString('ja-JP')}] ${where}\n${e?.stack && !e.plain ? `${e.message}\n${e.stack}` : e?.message || e}`);
  if (errors.length > 100) errors.shift();
  onError();
}
export const plainError = (message) => Object.assign(new Error(message), { plain: true });
export const errorText = () => `Clip Collection v${VERSION}\n${navigator.userAgent}\n\n${errors.join('\n\n')}`;
