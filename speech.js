// 字幕がない動画用。マイクで聞いた音を端末内で文字にする。
import { isEcho } from './core.js';

const RATE = 16000;
const SECONDS = 6;
let worker;

function resample(chunks, length, rate) {
  const all = new Float32Array(length);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.length; }
  const step = rate / RATE;
  const out = new Float32Array(Math.floor(length / step));
  for (let i = 0; i < out.length; i++) {
    const a = Math.floor(i * step), b = Math.max(a + 1, Math.min(length, Math.floor((i + 1) * step)));
    let sum = 0;
    for (let j = a; j < b; j++) sum += all[j];
    out[i] = sum / (b - a);
  }
  return out;
}

export function listen({ onText, onState, onError }) {
  let stopped = false, stream, context, busy = false, waiting, id = 0;
  const stop = () => {
    stopped = true;
    stream?.getTracks().forEach((t) => t.stop());
    context?.close().catch(() => {});
  };
  const send = (audio) => { busy = true; worker.postMessage({ type: 'audio', id: ++id, audio }, [audio.buffer]); };
  (async () => {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    if (stopped) return stop();
    worker ||= new Worker(new URL('./vendor/asr-worker.js', import.meta.url), { type: 'module' });
    worker.onerror = (e) => { worker = null; stop(); onError(new Error(e.message || '音声認識の部品を読み込めませんでした')); };
    worker.onmessage = ({ data }) => {
      if (stopped) return;
      if (data.type === 'progress') return onState(data.pct < 100 ? `音声認識の準備 ${data.pct}%` : '');
      if (data.type === 'ready') return onState('');
      if (data.type === 'error') { stop(); return onError(new Error(data.message)); }
      if (data.id !== id) return;
      busy = false;
      if (data.text && !isEcho(data.text)) onText(data.text);
      if (waiting) { const next = waiting; waiting = null; send(next); }
    };
    worker.postMessage({ type: 'load' });
    context = new AudioContext();
    await context.audioWorklet.addModule(new URL('./mic.js', import.meta.url));
    if (stopped) return stop();
    const tap = new AudioWorkletNode(context, 'tap', { numberOfOutputs: 0 });
    let chunks = [], length = 0;
    tap.port.onmessage = ({ data }) => {
      if (stopped) return;
      chunks.push(data);
      length += data.length;
      if (length < context.sampleRate * SECONDS) return;
      const audio = resample(chunks, length, context.sampleRate);
      chunks = []; length = 0;
      const loud = Math.sqrt(audio.reduce((a, v) => a + v * v, 0) / audio.length);
      if (loud < 0.004) return;
      if (busy) waiting = audio; else send(audio); // 遅れた分は最新だけ残す
    };
    context.createMediaStreamSource(stream).connect(tap);
    if (context.state === 'suspended') await context.resume();
  })().catch((e) => { const quiet = stopped; stop(); if (!quiet) onError(e); });
  return stop;
}
