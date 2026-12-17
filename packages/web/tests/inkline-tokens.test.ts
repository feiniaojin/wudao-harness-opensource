import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

// tokens v2 — 墨线地基（spec §1.1-1.3/1.6）：字号五档/间距/动效/圆角四档齐备，
// 旧 pill|card|chip 圆角与 shadow 令牌退役。纯文本断言（CSSOM 断言在 tokens.test.ts）。
const css = readFileSync(new URL("../src/tokens.css", import.meta.url), "utf8");

describe("inkline tokens v2", () => {
  it("has the 5-step type scale + line-heights", () => {
    // 2026-12-10 UI 弧 Task1（方向 D 令牌收敛）：五档收到 11/12/13/15/20
    // （spec §2.2）——head 档并入 display，行高 head 档随之退役。
    for (const v of ["--fs-caption:11px", "--fs-ui:12px", "--fs-body:14px",
      "--fs-title:16px", "--fs-display:20px",
      // 0.5.9 用户反馈「文字太紧凑、行距小、压抑」——正文行高 1.72 保留；
      // display 行高按「大字号紧一点」配 1.2。
      "--lh-body:1.72", "--lh-display:1.2",
      "--lh-caption:1.45", "--lh-ui:1.5",
      "--fw-regular:400", "--fw-medium:500", "--fw-strong:600"]) {
      expect(css).toContain(v);
    }
  });
  it("has the spacing grid, motion tokens, and the 119 radius scale (3 tiers + bubble)", () => {
    // 2026-12-10 Task1：间距梯子收敛 4/8/12/16/24/32（20px 中间档退役）、
    // 时长两档 120/200（slow 退役）、圆角三档 6/10/14（spec §2.2/§7）。
    for (const v of ["--sp-1:4px", "--sp-8:32px", "--dur-fast:120ms", "--dur-med:200ms",
      "--ease:cubic-bezier(.2,.8,.2,1)",
      // 2026-12-10 会话流四修 Task7（spec §4）：sparkle 呼吸长周期档——
      // 循环节拍同 shimmer/sweep 家族，不入 120/200 交互档。
      "--dur-breathe:3200ms", "--dur-breathe-strong:1600ms", "--dur-breathe-tone:800ms",
      // 弧 T1 用户裁定 12-17 官网视觉语言：圆角档升官网大圆角——sm 6→8 /
      // md 10→14 / lg 14→20（官网：卡 14、窗口 20）；scale 单源共享，
      // 值升档不动结构。
      "--radius-sm:8px", "--radius-md:14px", "--radius-lg:20px"]) {
      expect(css).toContain(v);
    }
    // 气泡语义档——2026-12-10 Task3（D 语言）：复合角（尾角落回对话侧；
    // sm/md/lg 三单值档不变，语义档单名单独承载）。弧 T1：主角升官网
    // 「气泡 20」档，尾角签名 4px 保留。
    expect(css).toContain("--radius-bubble: 20px 20px 4px 20px");
    // 退役档零出现（防复活；注释里的历史叙述允许——定义形态才算）。
    expect(css).not.toMatch(/--radius-pill:\s*22px/);
    expect(css).not.toMatch(/--fs-head:\s*\d/);
    expect(css).not.toMatch(/--sp-5:\s*20px/);
    expect(css).not.toMatch(/--dur-slow:\s*\d/);
    expect(css).not.toMatch(/--elev-1:/);
    expect(css).not.toMatch(/--elev-2-soft:/);
  });
  // 116 弧 A：单档重投影 --shadow-2 退役（廉价感 TOP5 #2），elevation 接位
  // ——0.5px 发丝描边画进 box-shadow + 两层 .02~.05 柔光（dsh 配方）。
  // re-pin 到精确值（不是删断言）：2026-12-10 Task1 收敛两档（elev-2 浮层/
  // elev-3 弹窗，spec §2.2），双主题都定义；旧名零出现（防复活）。
  it("elevation pair replaces the retired single heavy shadow (116 弧 A)", () => {
    expect(css).not.toMatch(/--radius-(card|chip)/);
    expect(css).not.toContain("--radius-composer");
    expect(css).not.toContain("--shadow-2");
    // 墨玉 §B1：每档 elevation 前置 --edge-hi（顶光）——「浮起=受光」。
    // 弧 T1 用户裁定 12-17 官网视觉语言：浅色侧换官网双层柔影
    // （0 1px 2px rgba(0,0,0,.04) + 0 12px 32px rgba(15,23,42,.08)），
    // 0.5px 发丝描边照旧画进影里（elev 消费面 border:0 成文律）；elev-3
    // 为同配方加重的模态档。暗色侧逐字未动（T3 收口）。
    expect(css).toContain("--elev-2: var(--edge-hi), 0 0 0 .5px rgba(255,255,255,.11), 0 4px 16px 0 rgba(0,0,0,.05), 0 0 24px 0 rgba(0,0,0,.03)");
    expect(css).toContain("--elev-3: var(--edge-hi), 0 0 0 .5px rgba(255,255,255,.13), 0 8px 24px 0 rgba(0,0,0,.05), 0 0 40px 0 rgba(0,0,0,.04)");
    expect(css).toContain("--elev-2: var(--edge-hi), 0 0 0 .5px rgba(0,0,0,.08), 0 1px 2px rgba(0,0,0,.04), 0 12px 32px rgba(15,23,42,.08)");
    expect(css).toContain("--elev-3: var(--edge-hi), 0 0 0 .5px rgba(0,0,0,.08), 0 1px 2px rgba(0,0,0,.05), 0 16px 48px rgba(15,23,42,.12)");
  });

  // 116 弧 A：发丝线三档（黑白 alpha 叠层）接管全部中性边框；实色线退役。
  it("hairline tiers are alpha overlays in both themes; the solid line tokens are gone", () => {
    expect(css).not.toContain("--line:");
    expect(css).not.toContain("--line-2:");
    expect(css).toContain("--hair-1: rgba(255,255,255,.07); --hair-2: rgba(255,255,255,.13); --hair-3: rgba(255,255,255,.22);");
    expect(css).toContain("--hair-1: rgba(0,0,0,.08); --hair-2: rgba(0,0,0,.14); --hair-3: rgba(0,0,0,.22);");
    expect(css).toContain("--hover: rgba(255,255,255,.08);");
    expect(css).toContain("--hover: rgba(0,0,0,.05);");
  });
  it("the frozen semantic palette rides the 墨玉 (ink-jade) ladder", () => {
    // 墨玉（DESIGN-LANGUAGE §A1，2026-11-25）：表面三阶从 dsh 的蓝调冷灰
    // 迁到玉灰。弧 T1 用户裁定 12-17 官网视觉语言：浅色侧按官网示意图换血
    // ——暖灰白 #F5F5F2 / 纯白面板 / 官网卡片灰带 #F6F6F2。弧 T3 同构收口
    // 深色侧：纯黑感深暖灰化（#1B1E1D/#232725/#2B302E——绿饱和减半、亮度
    // 升一档，玉灰 G 最高指纹保留）。
    // 语义色（ok/warn/danger/accent）浅色侧 accent 归一祖母绿（深字档
    // #0E7A4C）、暗色侧同源亮档 #0FB269（见 tokens.css 注记），风险面由
    // tokens-contrast 的六组合门钉死。
    for (const v of [
      "--bg: #1B1E1D; --surface: #232725; --surface-2: #2B302E", // dark（弧 T3 深暖灰）
      "--bg: #F5F5F2; --surface: #FFFFFF; --surface-2: #F6F6F2", // light（弧 T1 官网暖灰）
      "--accent: #0FB269", "--danger: #F87171",
    ]) {
      expect(css).toContain(v);
    }
  });
});
