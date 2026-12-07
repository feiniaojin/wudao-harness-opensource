// @vitest-environment jsdom
// M-Fly L12 —— 精灵脑光点验收（真实果蝇图谱唤醒色调 → 精灵身上的一点光）。
// 通道链路：cli 侧 graph 读出 arousalTint → 快照 brainWaves → 主窗 60s 轮询
// companionSnapshot → Tauri 事件 wudao-pet-brain → usePetBrainSignal →
// PetSprite brainArousal → data-brain 三档 + .pet-brain-glow 呼吸。
// 钉三面（沿 omega99-278 源级钉 + css-test-utils 挂载面范式）：
// ① pet.css 契约：光点规则（通道令牌纪律——零 color-mix，引擎兼容教训）、
//    三档呼吸（慢→快）、keyframes 有界、paused/reduce 双停摆、全文件唯一
//    reduce 块（折进既有块，不开新块）。
// ② PetSprite 挂载面：null=无光点无 stamp（无脑波不亮——绝不假装大脑在响）；
//    三档 stamp low/mid/high 与光点在场。
// ③ 接线源级：main.tsx 轮询块（companionSnapshot→wudao-pet-brain，成功才
//    emit）、signals.ts 坏载荷整丢 + state 帧殿后不破坏、PetApp 下传。
import { afterEach, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { mount, decl, unmount } from "./css-test-utils.js";
import { PetSprite } from "../src/pet/PetSprite.js";
import "../src/pet/pet.css";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom 的 fs 锚用 process.cwd() 候选位（178/203 两证）。
const readSrc = (rel: string): string => {
  const hit = ["src", "packages/web/src"]
    .map((d) => `${process.cwd()}/${d}/${rel}`)
    .find((p) => existsSync(p));
  if (hit === undefined) throw new Error(`source not found: ${rel}`);
  return readFileSync(hit, "utf8");
};
/** 选择器规则体（`{`…首个 `}`）——单层规则块专用。 */
const ruleBody = (css: string, selector: string): string => {
  const at = css.indexOf(selector);
  if (at === -1) throw new Error(`selector not found: ${selector}`);
  const open = css.indexOf("{", at);
  return css.slice(open, css.indexOf("}", open));
};
/** 括号配平的整块提取（@keyframes/@media 嵌套体用）。 */
const block = (css: string, head: string): string => {
  const at = css.indexOf(head);
  if (at === -1) throw new Error(`block not found: ${head}`);
  const open = css.indexOf("{", at);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}") {
      depth--;
      if (depth === 0) return css.slice(at, i + 1);
    }
  }
  throw new Error(`unbalanced block: ${head}`);
};

afterEach(unmount);

describe("M-Fly L12 ① pet.css 脑光点契约", () => {
  const css = readSrc("pet/pet.css");
  // 主规则段：reduce 块里的 .pet-brain-glow 停摆行在前（287 行块），主规则
  // 以 L12 段注释锚定切片再取——indexOf 首中会撞上 reduce 行。
  const l12 = css.slice(css.indexOf("/* M-Fly L12 —— 脑光点"));

  it(".pet-brain-glow：绝对定位小光点 + 通道令牌着色（零 color-mix）+ 指针穿透", () => {
    const body = ruleBody(l12, ".pet-brain-glow {");
    expect(body).toContain("position: absolute");
    expect(body).toContain("pointer-events: none");
    // 通道令牌纪律（0.3.88 教训）：pet 域品牌通道 alpha 形（119b ②④ 修后
    // 的合规形——rgba 数字兜底退役），绝不 color-mix（老 WKWebView 静默
    // 丢声明——光点直接消失）。
    expect(body).toContain("rgb(var(--pet-accent) / 0.85)");
    expect(body).not.toContain("color-mix");
    // CSSOM 读数（import 的 pet.css 已挂载）：规则真实在样式表里。
    expect(decl(".pet-brain-glow", "position")).toBe("absolute");
    expect(decl(".pet-brain-glow", "pointer-events")).toBe("none");
  });

  it("三档呼吸：low 4.2s / mid 2.6s / high 1.4s，亮度阶梯 0.5→0.65→0.85（觉醒越高呼吸越快越亮）", () => {
    expect(ruleBody(l12, ".pet-brain-glow {")).toContain("pet-brain-breathe 4.2s ease-in-out infinite");
    expect(ruleBody(css, '[data-brain="mid"]')).toContain("animation-duration: 2.6s");
    expect(ruleBody(css, '[data-brain="mid"]')).toContain("opacity: 0.65");
    expect(ruleBody(css, '[data-brain="high"]')).toContain("animation-duration: 1.4s");
    expect(ruleBody(css, '[data-brain="high"]')).toContain("opacity: 0.85");
  });

  it("keyframes pet-brain-breathe：缩放有界（0.8↔1.15），透明度两端低中间起", () => {
    const kf = block(css, "@keyframes pet-brain-breathe");
    expect(kf).toContain("scale(0.8)");
    expect(kf).toContain("scale(1.15)");
    expect(kf).toContain("opacity: 0.35");
  });

  it("双停摆：paused（用户按停）与 reduce（前庭保护）都停动画；reduce 块全文件唯一（折进既有块）", () => {
    expect(ruleBody(css, ".pet-root[data-paused] .pet-brain-glow")).toContain("animation: none");
    const reduceCount = css.split("@media (prefers-reduced-motion: reduce)").length - 1;
    expect(reduceCount).toBe(1); // 唯一 reduce 块纪律（L12 折进 287 行既有块）
    const reduce = block(css, "@media (prefers-reduced-motion: reduce)");
    expect(reduce).toContain(".pet-brain-glow");
    expect(ruleBody(reduce, ".pet-brain-glow")).toContain("animation: none");
  });
});

describe("M-Fly L12 ② PetSprite 挂载面（null=无光，绝不假装大脑在响）", () => {
  const rootOf = (c: HTMLElement): HTMLElement => {
    const r = c.querySelector<HTMLElement>("[data-pet-root]");
    if (r === null) throw new Error("pet root not mounted");
    return r;
  };

  it("缺省（无 brainArousal）与显式 null：无光点、无 data-brain stamp", () => {
    const c1 = mount(<PetSprite display="idle" />);
    expect(rootOf(c1).querySelector(".pet-brain-glow")).toBeNull();
    expect(rootOf(c1).getAttribute("data-brain")).toBeNull();
    const c2 = mount(<PetSprite display="idle" brainArousal={null} />);
    expect(rootOf(c2).querySelector(".pet-brain-glow")).toBeNull();
    expect(rootOf(c2).getAttribute("data-brain")).toBeNull();
  });

  it("三档 stamp：0.1→low / 0.4→mid / 0.8→high；光点在场且在 poke 层之前（兄弟序）", () => {
    for (const [v, bucket] of [[0.1, "low"], [0.4, "mid"], [0.8, "high"]] as const) {
      const c = mount(<PetSprite display="idle" brainArousal={v} />);
      const root = rootOf(c);
      expect(root.getAttribute("data-brain")).toBe(bucket);
      const glow = root.querySelector<HTMLElement>(".pet-brain-glow");
      if (glow === null) throw new Error(`glow missing at arousal=${v}`);
      expect(glow.getAttribute("aria-hidden")).toBe("true"); // 纯装饰（信息在档位），读屏免打扰
      // 光点是 .pet-root 的直接子节点，且排在 poke 层之前（不参与 squash 重挂）。
      expect(glow.parentElement).toBe(root);
      const poke = root.querySelector(".pet-poke-layer");
      if (poke === null) throw new Error("poke layer missing");
      expect(glow.compareDocumentPosition(poke) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });
});

describe("M-Fly L12 ③ 通道接线源级钉", () => {
  it("main.tsx：companionSnapshot 轮询 → wudao-pet-brain 广播；brainWaves 非空才 emit（拒绝/缺脑波=静默）", () => {
    const main = readSrc("main.tsx");
    expect(main).toContain("client.companionSnapshot()");
    expect(main).toContain('tauriEmitEvent("wudao-pet-brain"');
    expect(main).toContain("s.brainWaves !== null");
    expect(main).toContain("60_000"); // 慢轮询——脑波是氛围信号不是实时遥测
  });

  it("signals.ts：usePetBrainSignal 坏载荷整丢（两字段都须有限数）；state 帧殿后不被破坏", () => {
    const signals = readSrc("pet/signals.ts");
    expect(signals).toContain('tauriListenEvent("wudao-pet-brain"');
    expect(signals).toContain("Number.isFinite(p.arousalTint)");
    expect(signals).toContain("Number.isFinite(p.valenceTint)");
    // 注册序契约（ω99-291）：state 帧的 listen 仍是全文件最后一个。
    const stateListen = signals.lastIndexOf("tauriListenEvent(WUDAO_PET_STATE_EVENT");
    const brainListen = signals.indexOf('tauriListenEvent("wudao-pet-brain"');
    expect(brainListen).toBeGreaterThan(-1);
    expect(brainListen).toBeLessThan(stateListen);
  });

  it("PetApp.tsx：brain 下传精灵（arousalTint ?? null——无脑波不亮）", () => {
    const app = readSrc("pet/PetApp.tsx");
    expect(app).toContain("usePetBrainSignal()");
    expect(app).toContain("brainArousal={brain?.arousalTint ?? null}");
  });

  it("面板接线：wire 面 dominant 字段 + 脑状态面板展示（此刻响应最强的是谁）", () => {
    const proto = readSrc("../../engine/src/protocol/core.ts");
    expect(proto).toContain("readonly dominant: string;");
    const panel = readSrc("components/PreferencesTab.tsx");
    expect(panel).toContain("snap.brainWaves.dominant !== \"\"");
    expect(panel).toContain("此刻响应最强的是 ${snap.brainWaves.dominant}");
  });

  it("L24 脑迹与昨夜梦：wire trail/lastDream + 面板两行（脑迹剪影 + 昨夜梦）", () => {
    const proto = readSrc("../../engine/src/protocol/core.ts");
    expect(proto).toContain("readonly trail: string;");
    expect(proto).toContain("readonly lastDream: { readonly dayUtc: string; readonly headline: string } | null;");
    const panel = readSrc("components/PreferencesTab.tsx");
    expect(panel).toContain("snap.brainWaves.trail !== \"\"");
    expect(panel).toContain("最近的脑迹：");
    expect(panel).toContain("snap.lastDream !== null");
    expect(panel).toContain("昨夜：{snap.lastDream.headline}");
  });

  it("L49 周脑迹：wire weekTrail + 面板一行（这一周）", () => {
    const proto = readSrc("../../engine/src/protocol/core.ts");
    expect(proto).toContain("readonly weekTrail: string;");
    const panel = readSrc("components/PreferencesTab.tsx");
    expect(panel).toContain('snap.weekTrail !== ""');
    expect(panel).toContain("这一周：{snap.weekTrail}");
  });

  it("L20 可见面：wire 三件（novelty/spotlight/temperament）+ 面板渲染行", () => {
    const proto = readSrc("../../engine/src/protocol/core.ts");
    expect(proto).toContain("readonly novelty: number;");
    expect(proto).toContain("readonly spotlight: string;");
    expect(proto).toContain("readonly temperament: string;");
    const panel = readSrc("components/PreferencesTab.tsx");
    expect(panel).toContain("snap.brainWaves.novelty > 0.5");
    expect(panel).toContain("最近常有新鲜事在脑子里过");
    expect(panel).toContain('snap.brainWaves.spotlight !== ""');
    expect(panel).toContain('snap.brainWaves.temperament !== ""');
    // 文案红线（面板是用户可见面）：机制词不出现。
    expect(panel).not.toContain("惊奇度");
    expect(panel).not.toContain("点燃");
  });
});


describe("M-Fly L53 — 面板信息分组（三段式）", () => {
  it("三段标题在场（此刻/时间轴/自我），组内序快→慢：心跳在「此刻」、气性在「时间轴」", () => {
    const panel = readSrc("components/PreferencesTab.tsx");
    expect(panel).toContain(">此刻</div>");
    expect(panel).toContain(">时间轴</div>");
    expect(panel).toContain(">自我</div>");
    // 序：今日心跳（此刻组末）在 temperament（时间轴组首）之前。
    const heartbeatAt = panel.indexOf("今日心跳 {snap.beatsToday}");
    const temperamentAt = panel.indexOf("snap.brainWaves.temperament !== \"\"");
    expect(heartbeatAt).toBeGreaterThan(-1);
    expect(temperamentAt).toBeGreaterThan(-1);
    expect(heartbeatAt).toBeLessThan(temperamentAt);
  });
});


describe("M-Fly L60 — 面板周脑迹统计行", () => {
  it("wire weekTrail 统计（亮 N 天/暗 N 天——周趋势一眼可见）", () => {
    const panel = readSrc("components/PreferencesTab.tsx");
    expect(panel).toContain("亮 {snap.weekTrail.split");
    expect(panel).toContain("暗 {snap.weekTrail.split");
  });
});
