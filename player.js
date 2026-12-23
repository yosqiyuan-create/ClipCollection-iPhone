// 元の場所の埋め込みで再生する。字幕は「翻訳オン」の間だけ扱う。
import { parseSubtitles } from './core.js';
import { listen } from './speech.js';
import { translate } from './translate.js';
import { fail, plainError, settings } from './store.js';

const $ = (id) => document.getElementById(id);
const scripts = {};
function script(src, ready) {
  return scripts[src] ||= new Promise((ok, ng) => {
    const s = document.createElement('script');
    const timer = setTimeout(() => s.onerror(), 10000);
    s.onerror = () => { clearTimeout(timer); s.remove(); delete scripts[src]; ng(plainError(`再生の部品を読み込めませんでした（${src}）`)); };
    s.onload = () => ready(() => { clearTimeout(timer); ok(); });
    s.src = src;
    document.head.append(s);
  });
}
const youtubeApi = () => script('https://www.youtube.com/iframe_api', (ok) => { if (window.YT?.Player) ok(); else window.onYouTubeIframeAPIReady = ok; });
const dailymotionApi = () => script('https://geo.dailymotion.com/libs/player.js', (ok) => ok());
const vimeoApi = () => script('vendor/vimeo-player.js', (ok) => ok());
// 押した時に待たせないよう、一覧に出た媒体の部品だけ先に読む。
export const prepare = (media) => ({ youtube: youtubeApi, dailymotion: dailymotionApi, vimeo: vimeoApi })[media]?.().catch(() => {});

let current = null; // { v, on(), off(), destroy() }

function caption(text) {
  $('caption').replaceChildren(...(text ? [Object.assign(document.createElement('span'), { textContent: text })] : []));
}

// 1本の動画につき1つ。閉じたら全部止める。
class Session {
  live = true; captioning = 0; timer = 0; stopMic = null;
  constructor(v) { this.v = v; }
  show(text, ms) {
    if (!this.live || !settings.translation) return;
    clearTimeout(this.timer);
    caption(text);
    if (ms) this.timer = setTimeout(() => caption(''), ms);
  }
  async say(text, turn, ms) {
    const { texts: [ja], error } = await translate([text]);
    if (error) fail(`字幕の翻訳（${this.v.url}）`, plainError(error));
    if (turn === this.captioning) this.show(ja ?? text, ms);
  }
  mic() {
    if (!this.live || !settings.translation || this.stopMic) return;
    const turn = this.captioning;
    let line = 0;
    this.stopMic = listen({
      onState: (s) => this.show(s),
      onText: async (t) => { const n = ++line; const { texts: [ja], error } = await translate([t]); if (error) fail('字幕の翻訳', plainError(error)); if (n === line && turn === this.captioning) this.show(ja ?? t, 7000); },
      onError: (e) => {
        this.stopMic = null;
        this.show('');
        fail(`音声認識（${this.v.url}）`, e.name === 'NotAllowedError' ? plainError('マイクが許可されていないため、音声から字幕を作れませんでした') : e);
      },
    });
  }
  on() { this.captioning++; Promise.resolve(this.captions ? this.captions(this.captioning) : this.mic()).catch((e) => { fail(`字幕（${this.v.url}）`, e); this.mic(); }); }
  off() { this.captioning++; clearTimeout(this.timer); this.stopMic?.(); this.stopMic = null; this.hide?.(); caption(''); }
  destroy() { this.off(); this.live = false; this.dispose?.(); }
}

function iframe(src) {
  const f = document.createElement('iframe');
  f.src = src;
  f.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture; clipboard-write';
  f.allowFullscreen = true;
  f.referrerPolicy = 'strict-origin-when-cross-origin';
  f.title = '動画';
  $('frame').append(f);
  return f;
}

const kinds = {
  async youtube(s) {
    await youtubeApi();
    if (!s.live) return;
    const el = document.createElement('div');
    $('frame').append(el);
    let ready, state = -1;
    const isReady = new Promise((ok) => { ready = ok; });
    const p = new YT.Player(el, {
      width: '100%', height: '100%', videoId: s.v.id,
      playerVars: { autoplay: 1, playsinline: 1, rel: 0, hl: 'ja', cc_lang_pref: 'ja', ...(settings.translation ? { cc_load_policy: 1 } : {}) },
      events: {
        onReady: () => { p.playVideo(); ready(); },
        onStateChange: (e) => { state = e.data; },
        onError: (e) => fail(`再生（${s.v.url}）`, plainError(e.data === 101 || e.data === 150 ? 'この動画は、元の場所以外での再生を投稿者が止めています' : `YouTubeのエラー番号 ${e.data}`)),
      },
    });
    s.captions = async (turn) => {
      p.loadModule?.('captions');
      // 再生が始まってから5秒待っても字幕の一覧が出なければ、字幕なしと見なす。
      let list;
      for (let played = 0; played < 5000;) {
        list = p.getOption?.('captions', 'tracklist');
        if (list?.length) break;
        await new Promise((ok) => setTimeout(ok, 250));
        if (turn !== s.captioning) return;
        if (state === 1) played += 250;
      }
      if (!list?.length) return s.mic();
      const ja = list.find((t) => /^ja/.test(t.languageCode));
      // YouTube自身の無料の自動翻訳を、YouTubeの画面の中で使う。
      p.setOption('captions', 'track', ja ? { languageCode: ja.languageCode } : { ...(list.find((t) => /^en/.test(t.languageCode)) || list[0]), translationLanguage: { languageCode: 'ja', languageName: '日本語' } });
    };
    s.hide = () => { p.setOption?.('captions', 'track', {}); p.unloadModule?.('captions'); };
    s.dispose = () => p.destroy();
    await isReady;
  },

  async vimeo(s) {
    await vimeoApi();
    if (!s.live) return;
    const p = new Vimeo.Player(iframe(`https://player.vimeo.com/video/${s.v.id}?autoplay=1&playsinline=1&texttrack=false`));
    p.on('error', (e) => fail(`再生（${s.v.url}）`, plainError(e.message)));
    p.on('cuechange', ({ cues }) => {
      const text = cues.map((c) => c.text.replace(/<[^>]*>/g, '')).join(' ').trim();
      if (!settings.translation) return;
      if (text) s.say(text, s.captioning); else s.show('');
    });
    s.captions = async (turn) => {
      await p.ready();
      const list = await p.getTextTracks();
      if (turn !== s.captioning) return;
      const t = list.find((x) => /^ja/.test(x.language)) || list.find((x) => /^en/.test(x.language)) || list[0];
      if (t) await p.enableTextTrack(t.language, t.kind, false); else s.mic();
    };
    s.hide = () => p.disableTextTrack().catch(() => {});
    s.dispose = () => p.destroy().catch(() => {});
  },

  async dailymotion(s) {
    // 部品が読めない時は、字幕なしの普通の埋め込みで再生だけは出来るようにする。
    const loaded = await dailymotionApi().then(() => true, () => false);
    if (!s.live) return;
    if (!loaded) { iframe(`https://geo.dailymotion.com/player.html?video=${s.v.id}&autoplay=1&mute=0`); return; }
    const el = document.createElement('div');
    el.id = 'dm-player';
    $('frame').append(el);
    const p = await dailymotion.createPlayer('dm-player', { video: s.v.id, params: { startTime: 0 } });
    if (!s.live) return p.destroy();
    p.on(dailymotion.events.PLAYER_ERROR, (e) => fail(`再生（${s.v.url}）`, plainError(e?.playerError?.message || 'Dailymotionで再生できませんでした')));
    let cues;
    p.on(dailymotion.events.VIDEO_TIMECHANGE, (e) => { if (cues?.length && settings.translation) s.show(cues.find((c) => e.videoTime >= c.start && e.videoTime < c.end)?.text || ''); });
    s.captions = async (turn) => {
      if (!cues) {
        const res = await fetch(`api/subtitles?id=${encodeURIComponent(s.v.id)}`, { signal: AbortSignal.timeout(15000) });
        const r = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
        if (r.error) throw plainError(r.error);
        const list = parseSubtitles(r.text);
        const { texts, error } = await translate(list.map((c) => c.text));
        if (error) fail(`字幕の翻訳（${s.v.url}）`, plainError(error));
        cues = list.map((c, i) => ({ ...c, text: texts[i] ?? c.text }));
      }
      if (turn === s.captioning && !cues.length) s.mic();
    };
    s.dispose = () => p.destroy();
    p.play?.();
  },

  async niconico(s) {
    const f = iframe(`https://embed.nicovideo.jp/watch/${s.v.id}?jsapi=1&playerId=1&autoplay=1`);
    const hear = (e) => {
      if (e.source !== f.contentWindow || e.origin !== 'https://embed.nicovideo.jp') return;
      if (e.data?.eventName === 'loadComplete') f.contentWindow.postMessage({ eventName: 'play', sourceConnectorType: 1, playerId: '1' }, 'https://embed.nicovideo.jp');
      if (e.data?.eventName === 'error') fail(`再生（${s.v.url}）`, plainError(e.data.data?.message || 'ニコニコで再生できませんでした'));
    };
    addEventListener('message', hear);
    s.dispose = () => removeEventListener('message', hear);
  },
};

export function play(v) {
  close();
  const s = current = new Session(v);
  $('player').hidden = false;
  kinds[v.media](s).then(() => { if (s.live && settings.translation) s.on(); }).catch((e) => { if (s.live) fail(`再生（${v.url}）`, e); });
}
export function close() {
  current?.destroy();
  current = null;
  $('frame').replaceChildren();
  $('player').hidden = true;
}
export const captionsChanged = () => { if (current) settings.translation ? current.on() : current.off(); };
