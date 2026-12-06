/**
 * Piarno ドラムモード
 * - DrumDetector : 指ごとに独立した打鍵状態機械（同時打ち・交互打ち対応）
 * - DrumEngine   : Web Audio 合成ドラム音（サンプル不要・低遅延）
 * - DRUM_PRESETS : 指→ドラムパーツの割り当て（A 入門 / B 標準 / C フル）
 * DOM・main.js に依存しないため Node でも単体テストできる。
 */

export const DRUM_PARTS = {
  KICK: { label: "バスドラ", color: "#ff5252" },
  SNARE: { label: "スネア", color: "#ffd740" },
  HIHAT: { label: "ハイハット", color: "#40c4ff" },
  TOM: { label: "タム", color: "#69f0ae" },
  CRASH: { label: "シンバル", color: "#e040fb" }
};

export const DRUM_PRESETS = {
  A: { name: "A 入門(2音)", map: { INDEX: "KICK", MIDDLE: "SNARE" } },
  B: { name: "B 標準(3音)", map: { THUMB: "KICK", INDEX: "SNARE", MIDDLE: "HIHAT" } },
  C: { name: "C フル(5音)", map: { THUMB: "KICK", INDEX: "SNARE", MIDDLE: "HIHAT", RING: "TOM", PINKY: "CRASH" } }
};
export const DRUM_PRESET_ORDER = ["A", "B", "C"];

export class DrumDetector {
  /**
   * @param {object} thresholds { FINGER: { hitRy, liftRy, vyTh } }
   * @param {object} opts { minIntervalMs, earlyVyRatio, earlyRyRatio, dominanceRatio }
   */
  constructor(thresholds, opts = {}) {
    this.th = thresholds;
    this.minIntervalMs = opts.minIntervalMs ?? 60; // 同一指の再発音禁止時間（二重打ち防止）
    this.earlyVyRatio = opts.earlyVyRatio ?? 1.6; // 先行発音: 速度閾値の何倍で変位未達でも発音
    this.earlyRyRatio = opts.earlyRyRatio ?? 0.8; // 先行発音: 変位閾値の何割まで届いていればよいか
    this.dominanceRatio = opts.dominanceRatio ?? 1.5; // 連動動作ガード: 他指の下降速度がこの倍以上なら自指は無視
    this.state = {};
    this.lastHit = {};
  }

  reset() {
    this.state = {};
    this.lastHit = {};
  }

  /**
   * @param {object} feats { FINGER: { ry, vy } }  ry=指先の相対変位, vy=下降速度(px/s, 下向き正)
   * @param {number} nowMs
   * @returns {Array<{finger:string, velocity:number}>} このフレームで発音する打鍵
   */
  update(feats, nowMs) {
    const candidates = [];
    for (const key of Object.keys(feats)) {
      const t = this.th[key];
      if (!t) continue;
      const { ry, vy } = feats[key];
      const st = this.state[key] || "IDLE";
      if (st === "TOUCHED") {
        if (ry <= t.liftRy || (vy <= -100 && ry <= t.hitRy - 0.02)) this.state[key] = "IDLE";
        continue;
      }
      const normal = ry >= t.hitRy && vy >= t.vyTh;
      const early = vy >= t.vyTh * this.earlyVyRatio && ry >= t.hitRy * this.earlyRyRatio;
      if (!(normal || early)) continue;
      if (nowMs - (this.lastHit[key] ?? -1e9) < this.minIntervalMs) continue;
      candidates.push({ finger: key, vy, ratio: vy / t.vyTh });
    }
    // 連動ガード: 他指が明らかに強く振り下ろされている場合、つられて動いた指は無視する
    const hits = [];
    for (const c of candidates) {
      const dominated = candidates.some((o) => o !== c && o.ratio > c.ratio * this.dominanceRatio);
      if (dominated) continue;
      this.state[c.finger] = "TOUCHED";
      this.lastHit[c.finger] = nowMs;
      hits.push({ finger: c.finger, velocity: Math.max(0.35, Math.min(1, c.vy / 900)) });
    }
    return hits;
  }
}

export class DrumEngine {
  /** @param {() => AudioContext} getCtx */
  constructor(getCtx) {
    this.getCtx = getCtx;
    this.noise = null;
  }

  _noiseBuf(ctx) {
    if (!this.noise || this.noise.sampleRate !== ctx.sampleRate) {
      const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.noise = buf;
    }
    return this.noise;
  }

  _noise(ctx, t, dur, filterType, freq, gain, q = 1) {
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuf(ctx);
    const f = ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(ctx.destination);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  _tone(ctx, t, type, f0, f1, dur, gain) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  play(part, velocity = 0.8) {
    const ctx = this.getCtx();
    if (!ctx) return;
    const t = ctx.currentTime;
    const v = velocity;
    switch (part) {
      case "KICK":
        this._tone(ctx, t, "sine", 150, 45, 0.32, 1.0 * v);
        break;
      case "SNARE":
        this._tone(ctx, t, "triangle", 200, 120, 0.12, 0.5 * v);
        this._noise(ctx, t, 0.18, "bandpass", 2500, 0.8 * v, 0.7);
        break;
      case "HIHAT":
        this._noise(ctx, t, 0.05, "highpass", 7500, 0.55 * v);
        break;
      case "TOM":
        this._tone(ctx, t, "sine", 220, 110, 0.28, 0.9 * v);
        break;
      case "CRASH":
        this._noise(ctx, t, 0.9, "highpass", 5000, 0.6 * v);
        break;
    }
  }
}
