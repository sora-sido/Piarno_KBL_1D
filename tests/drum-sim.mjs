// 打鍵速度シミュレーション: node tests/drum-sim.mjs
// main.js の OneEuroFilter(1.2, 0.008) をそのまま抽出し、人工的な指先軌道で DrumDetector の検出率を測る。
import fs from "node:fs";
import { DrumDetector } from "../drum.js";

const src = fs.readFileSync(new URL("../main.js", import.meta.url), "utf8");
const cls = src.match(/class OneEuroFilter \{[\s\S]*?\n\}\n/)[0];
const OneEuroFilter = new Function(`${cls}; return OneEuroFilter;`)();

function run({ fps, hz, amp, noisePx = 1.5, baseDist = 200, seconds = 6, lagFrames = 0 }) {
  const f = new OneEuroFilter(1.2, 0.008);
  const th = { INDEX: { hitRy: 0.6, liftRy: 0.52, vyTh: 220 } };
  const det = new DrumDetector(th);
  const dtMs = 1000 / fps;
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32 - 0.5) * 2;
  let hits = 0, expected = 0, lastPhase = -1;
  const lat = [];
  const N = Math.floor(seconds * fps);
  let lastPeak = null;
  for (let i = 0; i < N; i++) {
    const t = i * dtMs;
    const phase = (t / 1000) * hz;
    // ry: 中心0.55, 振幅amp。位相0で最下点(打鍵)
    const ry = 0.55 + amp * Math.cos(2 * Math.PI * phase);
    if (Math.floor(phase) !== lastPhase) { lastPhase = Math.floor(phase); expected++; lastPeak = t; }
    const yPx = ry * baseDist + rnd() * noisePx;
    const fy = f.filter(yPx, t);
    const out = det.update({ INDEX: { ry: fy / baseDist, vy: f.dxPrev } }, t);
    if (out.length) { hits++; if (lastPeak !== null) lat.push(t - lastPeak); }
  }
  return { expected: expected - 1, hits, rate: hits / (expected - 1) };
}

console.log("fps  Hz   振幅   検出/期待  検出率");
for (const fps of [60, 30]) for (const amp of [0.35, 0.2]) {
  for (const hz of [2, 3, 4, 5, 6, 7, 8, 10]) {
    const r = run({ fps, hz, amp });
    console.log(`${String(fps).padEnd(4)} ${String(hz).padEnd(4)} ${String(amp).padEnd(6)} ${String(r.hits).padStart(3)}/${String(r.expected).padEnd(3)}   ${(r.rate * 100).toFixed(0)}%`);
  }
}
