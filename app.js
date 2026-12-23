import { MEDIA, VERSION, Seen, cleanTitle, fromDictionary, isJapan, isTalk, mix } from './core.js';
import { errorText, fail, plainError, save, saved, setSetting, settings, unsave, watchErrors } from './store.js';
import { SOURCES } from './sources.js';
import { translate } from './translate.js';
import { captionsChanged, close, play, prepare } from './player.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
const WAIT = 10000;

/* エラーした時だけ出る物 */
watchErrors(() => { $('errors').hidden = false; $('log').textContent = errorText(); });
addEventListener('error', (e) => fail('画面', e.error || e.message));
addEventListener('unhandledrejection', (e) => fail('画面', e.reason));
let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3500);
}

/* 一覧 */
let run = null; // 今の検索 { q, items, waiting, abort }
let playing = null;
const told = new Set();

const passes = (v) => (settings.media === 'all' || settings.media === v.media) && (settings.region === 'all' || isJapan(v) === (settings.region === 'jp'));

function card(v) {
  const thumb = el('div', { className: 'thumb' });
  if (v.thumb) thumb.append(el('img', { src: v.thumb.replace(/^http:/, 'https:'), alt: '', loading: 'lazy', referrerPolicy: 'no-referrer', onerror() { this.remove(); } }));
  thumb.append(el('span', { className: 'badge', textContent: MEDIA[v.media] }));
  v.parts = { title: el('b'), original: el('i'), description: el('span') };
  const button = el('button', { className: 'card', type: 'button', onclick: () => start(v) }, thumb, el('div', { className: 'text' }, ...Object.values(v.parts)));
  v.node = el('li', {}, button);
  label(v);
  return v.node;
}
function label(v) {
  v.parts.title.textContent = v.titleJa || v.title;
  v.parts.original.textContent = v.titleJa && v.titleJa !== v.title ? v.title : '';
  v.parts.description.textContent = v.descriptionJa || v.description || '';
  if (v === playing) describe(v);
}

function draw() {
  if (!run) return;
  const bottom = innerHeight;
  // もう見えている所までの順番は変えない。
  let fixed = 0;
  run.shown.forEach((v, i) => { if (v.node.isConnected && passes(v) && v.node.getBoundingClientRect().top < bottom) fixed = i + 1; });
  const known = new Set(run.shown);
  run.shown = mix([...run.shown, ...run.items.filter((v) => !known.has(v))], fixed);
  const list = $('list');
  let at = list.firstElementChild;
  for (const v of run.shown) {
    const node = v.node || card(v);
    const show = passes(v);
    if (node.hidden === show) node.hidden = !show;
    if (node === at) at = at.nextElementSibling;
    else list.insertBefore(node, at);
  }
  status();
}
function status() {
  if (!run) { $('status').textContent = ''; return; }
  const n = run.shown.filter(passes).length;
  $('status').textContent = run.waiting ? `検索中 ${n}件` : n ? `${n}件` : run.failed.has(settings.media) ? `${MEDIA[settings.media]}から取れませんでした` : '見つかりませんでした';
}

/* 検索 */
async function toEnglish(q) {
  const known = fromDictionary(q);
  if (known) return known;
  const { texts: [en], error } = await translate([q], { from: 'ja', to: 'en', timeout: 3000 });
  if (!en) fail('検索の言葉の翻訳', plainError(`英語に直せなかったため、元の言葉で探しました（${error || '返事なし'}）`));
  return en || q;
}

async function japanese(mine, items) {
  const { texts, error } = await translate(items.flatMap((v) => [v.title, (v.description || '').slice(0, 300)]));
  if (mine !== run) return;
  if (error) fail('題名と説明の翻訳', plainError(`一部を元の言葉のまま出しました（${error}）`));
  items.forEach((v, i) => { v.titleJa = texts[i * 2]; v.descriptionJa = texts[i * 2 + 1]; if (v.node) label(v); });
}

async function search(q) {
  q = q.trim();
  if (!q) return;
  run?.abort.abort();
  const names = Object.keys(MEDIA);
  const mine = run = { q, items: [], shown: [], waiting: names.length, seen: new Seen(), failed: new Set(), abort: new AbortController() };
  $('q').value = q;
  $('q').blur();
  $('list').replaceChildren();
  $('scroll').scrollTop = 0;
  document.body.classList.add('searched');
  chrome();
  showChosen();
  status();
  const en = await toEnglish(q);
  if (mine !== run) return;
  const words = { ja: q, en, region: settings.region };
  // 全部の媒体へ同時に1回ずつ聞き、返ってきた順に出す。
  names.forEach(async (media) => {
    const timer = new AbortController();
    const id = setTimeout(() => timer.abort(), WAIT);
    try {
      const items = await SOURCES[media](words, AbortSignal.any ? AbortSignal.any([timer.signal, mine.abort.signal]) : timer.signal);
      if (mine !== run) return;
      const fresh = items.slice(0, 30)
        .map((v) => ({ ...v, media, title: cleanTitle(v.title) }))
        .filter((v) => !isTalk(v) && mine.seen.add(v));
      mine.items.push(...fresh);
      if (fresh.length) { prepare(media); japanese(mine, fresh); }
    } catch (e) {
      if (mine !== run) return;
      mine.failed.add(media);
      // いつも同じ理由の物は、開いている間に1回だけ書く。
      if (e.always) { if (!told.has(media)) { told.add(media); fail(`検索 ${MEDIA[media]}`, e); } }
      else fail(`検索「${q}」 ${MEDIA[media]}`, timer.signal.aborted ? plainError('10秒以内に返事がなかったので、今回は飛ばしました') : e);
    } finally {
      clearTimeout(id);
      if (mine === run) { mine.waiting--; draw(); }
    }
  });
}

/* 再生 */
function describe(v) {
  $('now-title').textContent = v.titleJa || v.title;
  $('now-original').textContent = v.titleJa && v.titleJa !== v.title ? `元の題名：${v.title}` : '';
  $('now-description').textContent = v.descriptionJa || v.description || '';
}
function start(v) {
  mark(false);
  playing = v;
  mark(true);
  $('origin').href = v.url;
  describe(v);
  play(v);
}
function mark(on) { playing?.node?.firstElementChild.setAttribute('aria-current', on); }
$('close').onclick = () => { close(); mark(false); playing = null; };

function translationButton() {
  $('translation').textContent = settings.translation ? '翻訳オン' : '翻訳オフ';
  $('translation').setAttribute('aria-pressed', settings.translation);
}
$('translation').onclick = () => { setSetting('translation', !settings.translation); translationButton(); captionsChanged(); };

/* 上の操作 */
// 検索後は媒体が横1列になるので、選んだ物が見える所まで寄せる。
function showChosen() {
  const b = $('media').querySelector('[aria-pressed=true]');
  if (b) $('media').scrollLeft = b.offsetLeft - ($('media').clientWidth - b.offsetWidth) / 2;
}
function choices(box, options, key, changed) {
  $(box).replaceChildren(...Object.entries(options).map(([value, text]) => {
    const b = el('button', { type: 'button', textContent: text, onclick: () => {
      if (settings[key] === value) return;
      setSetting(key, value);
      choices(box, options, key, changed);
      changed();
    } });
    b.setAttribute('aria-pressed', settings[key] === value);
    return b;
  }));
  showChosen();
}
function chrome() {
  $('save').hidden = !run || saved.includes(run.q);
  $('saved').hidden = !saved.length;
  $('saved').replaceChildren(...saved.map((q) => {
    const del = el('button', { type: 'button', textContent: '×', onclick: () => { unsave(q); chrome(); } });
    del.setAttribute('aria-label', `「${q}」を消す`);
    return el('span', {}, el('button', { type: 'button', textContent: q, onclick: () => search(q) }), del);
  }));
}
$('search').onsubmit = (e) => { e.preventDefault(); search($('q').value); };
$('save').onclick = () => { save(run.q); chrome(); navigator.storage?.persist?.().catch(() => {}); };
if (settings.media !== 'all' && !MEDIA[settings.media]) setSetting('media', 'all');
choices('regions', { jp: '日本', world: '海外', all: '全部' }, 'region', () => { if (run) search(run.q); });
choices('media', { all: '全部', ...Object.fromEntries(Object.entries(MEDIA).map(([k, n]) => [k, `${n}だけ`])) }, 'media', () => { $('scroll').scrollTop = 0; draw(); });
translationButton();
chrome();

/* エラー・設定 */
$('errors').onclick = () => $('error-dialog').showModal();
$('settings').onclick = () => $('settings-dialog').showModal();
document.querySelectorAll('[data-close]').forEach((b) => { b.onclick = () => b.closest('dialog').close(); });
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(errorText()); } catch {
    getSelection().selectAllChildren($('log'));
    document.execCommand('copy');
  }
  $('copy').textContent = 'コピーしました';
  setTimeout(() => { $('copy').textContent = '全文をコピー'; }, 2000);
};

for (const [id, key] of [['youtube-key', 'youtubeKey'], ['vimeo-token', 'vimeoToken']]) {
  $(id).value = settings[key];
  $(id).onchange = () => { $(id).value = $(id).value.trim(); setSetting(key, $(id).value); };
}

/* 更新 */
const registration = navigator.serviceWorker?.register('sw.js', { updateViaCache: 'none' }).catch((e) => { fail('更新の準備', e); });
$('update').onclick = async () => {
  const b = $('update');
  b.disabled = true;
  try {
    const res = await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store', signal: AbortSignal.timeout(WAIT) });
    if (!res.ok) throw plainError(`新しいバージョンを確かめられませんでした（HTTP ${res.status}）`);
    const { version } = await res.json();
    if (version === VERSION) return toast(`最新です（v${VERSION}）`);
    const reg = await registration;
    if (!reg) throw plainError('更新の部品が動いていません');
    toast(`v${version}に更新しています`);
    await reg.update();
    const next = reg.installing || reg.waiting;
    if (next) {
      if (next.state !== 'installed') await new Promise((ok, ng) => { next.onstatechange = () => { if (next.state === 'installed') ok(); if (next.state === 'redundant') ng(plainError('新しい部品を読み込めませんでした')); }; });
      const changed = new Promise((ok) => { navigator.serviceWorker.addEventListener('controllerchange', ok, { once: true }); });
      next.postMessage('activate');
      await Promise.race([changed, new Promise((ok) => setTimeout(ok, 5000))]);
    }
    location.reload();
  } catch (e) {
    fail('更新', e);
    toast('更新できませんでした');
  } finally { b.disabled = false; }
};
