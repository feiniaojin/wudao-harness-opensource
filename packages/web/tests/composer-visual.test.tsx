// @vitest-environment jsdom
// M64-visual §2 → inkline Task 7 (spec §2) — the rebuilt input card: the
// 14px-radius composer shell (`.composer`) with the tools row IN-CARD
// (`.composer-tools`: chips left, `.composer-right` holding the `.ctx`
// readout + the 28px square-round send), the chip language (radius-sm,
// hairline --line border, 24px), and ContextMeter re-shelled as the inline
// `.ctx` (12px ring + mono ▲N.Nk). The permission chip + popup menu keep
// riding controlsPrefix, and the token-styled approval card is unchanged.
import { afterEach, describe, expect, it, vi } from "vitest";
// flow-visual's seam: the sheet as raw text (jsdom never sees a file:// URL).
import { stylesCss } from "./styles-source.js";
import { act } from "react";
import { InputBox } from "../src/components/InputBox.js";
import { SimpleComposer } from "../src/components/SimpleComposer.js";
import { SimpleApprovalCard } from "../src/components/SimpleApprovalCard.js";
import { ComposerMore } from "../src/components/ComposerMore.js";
import type { FileOpsClient } from "../src/file-ops.js";
// F9: the shared visual-suite seams (mount/unmount).
import { mount, unmount } from "./css-test-utils.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function type(el: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  const proto = el instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

afterEach(() => {
  unmount();
});

const INPUT_PROPS = {
  busy: false,
  mode: "workspace" as const,
  commands: [],
  connected: true,
  onSubmit: vi.fn(),
  onInterrupt: vi.fn(),
  onShield: vi.fn(),
  onCycleMode: vi.fn(),
};

describe("inkline Task 7 — the composer card shell (spec §2)", () => {
  it("composer card: the 119 input-card radius (md 8) + tools row inside (no external rows)", () => {
    const css = stylesCss;
    // 116 弧 A: the card is an ELEVATION surface — --elev-2 (hairline stroke
    // INTO the shadow), border retired (the old 1px-edge + heavy-shadow double
    // outline was 116's cheapness source #2). 119 用户反馈修正（圆角统一）：
    // 输入条从 22px 胶囊归卡片族 8px（一套 6/8/12 scale）。
    expect(css).toMatch(/\.composer\s*\{[^}]*var\(--radius-md\)/s);
    expect(css).toMatch(/\.composer\s*\{[^}]*var\(--elev-2\)/s);
    expect(css).toMatch(/\.composer\s*\{[^}]*border:\s*0;/s);
    expect(css).toMatch(/\.composer-tools/);
    // The DOM contract: textarea + tools row are the card's direct children;
    // the old `.row`/`.left`/`.right` toolbar chrome is gone.
    const c = mount(<InputBox {...INPUT_PROPS} />);
    expect(c.querySelector(".composer > .composer-ta")).not.toBeNull();
    expect(c.querySelector(".composer > .composer-tools")).not.toBeNull();
    expect(c.querySelector(".composer .row")).toBeNull();
    expect(c.querySelector(".composer .left")).toBeNull();
    expect(c.querySelector(".composer .right")).toBeNull();
  });

  it("send button 28px square-round, disabled `.off` (弧 K accent 幽灵面) when empty — gone on input, back after submit", async () => {
    const c = mount(<InputBox {...INPUT_PROPS} />);
    const send = c.querySelector("button.send") as HTMLButtonElement;
    expect(send).not.toBeNull();
    expect(send.classList.contains("off")).toBe(true); // empty draft
    expect(send.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true"); // IconArrowUp, decorative
    const input = c.querySelector("textarea.wudao-input") as HTMLTextAreaElement;
    await act(async () => {
      type(input, "hello");
    });
    expect(send.classList.contains("off")).toBe(false);
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(INPUT_PROPS.onSubmit).toHaveBeenCalledWith("hello");
    expect(send.classList.contains("off")).toBe(true); // the cleared draft stands it down again
  });

  // 墨线 T15 终门 — the send's whole state vocabulary is the `.off` suffix:
  // stood-down is exactly `send off`, armed is exactly bare `send` (no third
  // class ever rides the button — the disabled attribute is separate).
  it("T15 gate — send class names: exactly `send off` stood down vs bare `send` armed", async () => {
    const c = mount(<InputBox {...INPUT_PROPS} />);
    const send = c.querySelector("button.send") as HTMLButtonElement;
    expect(send.className).toBe("send off"); // empty draft
    const input = c.querySelector("textarea.wudao-input") as HTMLTextAreaElement;
    await act(async () => {
      type(input, "armed");
    });
    expect(send.className).toBe("send");
  });

  // 2026-12-10 会话流四修 Task8 — 发送钮忙碌态（弧 G ③ 两态化随迁）：
  // busy 两态（2026-12-24 用户裁定随源演进：停止方块「四方的圈」退役——
  // 忙碌恒显呼吸星）：空输入=「停止」（可点走 onInterrupt），有输入=
  //「排队发送」可点（点击走既有 submit，Task4/5 的排队语义）。忙不是
  // 闲空：两态都不 `.off` 死灰（四态不破）。
  it("Task8 busy — empty=停止（呼吸星，点击 onInterrupt）；armed=排队发送（呼吸星 clickable）", async () => {
    const c = mount(<InputBox {...INPUT_PROPS} busy={true} />);
    const send = c.querySelector("button.send") as HTMLButtonElement;
    // 无输入：停止位——可点（停止必须能按），`.off` 死灰退位。
    expect(send.className).toBe("send");
    expect(send.disabled).toBe(false);
    expect(send.getAttribute("aria-label")).toBe("停止");
    // 2026-12-24：恒显呼吸星——空输入位也是 span rAF 壳的实心星（filled），
    // 停止方块 rect 退役。
    expect(send.querySelector("span > svg.ic")).not.toBeNull();
    expect(send.querySelector("span > svg.ic")?.getAttribute("fill")).toBe("currentColor");
    expect(send.querySelector("svg rect")).toBeNull();
    // 有输入：排队发送——可点，点击即排队（onSubmit 收到草稿）。
    const input = c.querySelector("textarea.wudao-input") as HTMLTextAreaElement;
    await act(async () => {
      type(input, "排队");
    });
    expect(send.disabled).toBe(false);
    expect(send.getAttribute("aria-label")).toBe("排队发送");
    // 2026-12-12 真机修×3：BreathingStar 是 JS rAF 驱动的 span 包裹（macOS Reduce
    // Motion 下 CSS 动画被灭灯）——星 svg 在 span 内，class 不再带 .breathe。
    expect(send.querySelector("span > svg.ic")).not.toBeNull();
    await act(async () => {
      send.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(INPUT_PROPS.onSubmit).toHaveBeenCalledWith("排队");
  });

  it("Task8 idle regression — 非 busy 面零变化：箭头 + aria 发送（呼吸星只在忙时出现）", () => {
    const c = mount(<InputBox {...INPUT_PROPS} />);
    const send = c.querySelector("button.send") as HTMLButtonElement;
    expect(send.getAttribute("aria-label")).toBe("发送");
    expect(send.querySelector("svg.breathe")).toBeNull();
  });
});

describe("M64-visual §2 → inkline — InputBox: the composer card", () => {
  it("renders the composer card: borderless textarea on top, tools row below", () => {
    const c = mount(<InputBox {...INPUT_PROPS} />);
    expect(c.querySelector(".composer")).not.toBeNull();
    expect(c.querySelector(".composer-tools")).not.toBeNull();
    // The textarea lives INSIDE the card; the old prompt/inputrow chrome is gone.
    expect(c.querySelector(".inputrow")).toBeNull();
    expect(c.querySelector(".composer textarea.wudao-input")).not.toBeNull();
  });

  it("offline: the send button stands down (disabled) even with a draft", async () => {
    const c = mount(<InputBox {...INPUT_PROPS} connected={false} />);
    const send = c.querySelector("button.send") as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    const input = c.querySelector("textarea.wudao-input") as HTMLTextAreaElement;
    await act(async () => {
      type(input, "draft kept offline");
    });
    expect(send.disabled).toBe(true);
  });

  it("controlsPrefix rides the tools row's LEFT slot; controlsSuffix + send ride the composer-right cluster", () => {
    const c = mount(
      <InputBox
        {...INPUT_PROPS}
        controlsPrefix={<button type="button" className="chip">左</button>}
        controlsSuffix={<span className="mark-suffix">右</span>}
      />,
    );
    // The 📎 chip leads the left slot now, so the prefix chip is matched by
    // its text, not by position.
    const chips = [...c.querySelectorAll(".composer-tools > .chip")] as HTMLButtonElement[];
    expect(chips.map((b) => b.textContent)).toContain("左");
    expect(c.querySelector(".composer-tools .composer-right .mark-suffix")).not.toBeNull();
    expect(c.querySelector(".composer-tools .composer-right button.send")).not.toBeNull();
  });

  // Final-review F2 → M79b → 146 走查弧 A：附件双钮合一——一个「附件」chip
  // 开一个不限类型的 picker，按 MIME 分道（图片→图片轨，其余→文件轨；拖放
  // 同一路由）。disabled only while offline。计数 = 两轨之和（m79b/ω99-55 钉）。
  it("the merged attach chip opens one type-free picker (146); offline it stands down", () => {
    const c = mount(<InputBox {...INPUT_PROPS} />);
    const clip = c.querySelector(".composer-tools button.chip.attach") as HTMLButtonElement;
    expect(clip).not.toBeNull();
    expect(clip.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true"); // P5: decorative
    expect(clip.disabled).toBe(false);
    expect(clip.title).toContain("添加附件");
    const input = c.querySelector(".composer input[type=file]") as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(input.hasAttribute("accept")).toBe(false); // 不限类型——按 MIME 分道
    expect(input.hasAttribute("multiple")).toBe(true);
    expect(c.querySelector(".composer-tools button.chip.attachfile")).toBeNull(); // 双钮退役
    const offline = mount(<InputBox {...INPUT_PROPS} connected={false} />);
    expect((offline.querySelector("button.chip.attach") as HTMLButtonElement).disabled).toBe(true);
  });

  it("the `/` chip is advanced-only (slashChip); clicking focuses the textarea and starts the draft with /", async () => {
    const bare = mount(<InputBox {...INPUT_PROPS} />);
    expect(bare.querySelector(".composer-tools button.slash")).toBeNull();
    const c = mount(<InputBox {...INPUT_PROPS} slashChip={true} />);
    const chip = c.querySelector(".composer-tools button.slash") as HTMLButtonElement;
    expect(chip).not.toBeNull();
    expect(chip.textContent).toBe("/");
    // The mount effect already focuses the textarea — blur so the click's
    // focus is observable on its own.
    const ta = c.querySelector("textarea.wudao-input") as HTMLTextAreaElement;
    await act(async () => {
      ta.blur();
    });
    expect(document.activeElement).not.toBe(ta);
    await act(async () => {
      chip.click();
    });
    expect(document.activeElement).toBe(ta);
    expect(ta.value.startsWith("/")).toBe(true);
    // Idempotent: a second click neither doubles the "/" nor blurs.
    await act(async () => {
      chip.click();
    });
    expect(ta.value).toBe("/");
    // The "/" draft opens the command menu on its token (commands supplied).
    const withCommands = mount(
      <InputBox {...INPUT_PROPS} slashChip={true} commands={[{ name: "help", description: "列出命令", source: "builtin" }]} />,
    );
    await act(async () => {
      (withCommands.querySelector("button.slash") as HTMLButtonElement).click();
    });
    expect(withCommands.querySelector(".slashmenu")).not.toBeNull();
  });
});

// M65-space §2 — the line under the composer is conditional-only: the
// standing keys hint ("Enter to send · / commands · esc interrupt") is
// deleted; just the @-mention and the offline notice ever render.
describe("M65-space §2 — InputBox: no standing hint below the composer", () => {
  it("connected, no mention: NO .hint line below the composer", () => {
    const c = mount(<InputBox {...INPUT_PROPS} />);
    expect(c.querySelector(".inputarea > .hint")).toBeNull();
  });

  it("an @-token shows the mention hint; collapsing the token hides it", async () => {
    const c = mount(<InputBox {...INPUT_PROPS} />);
    const input = c.querySelector("textarea.wudao-input") as HTMLTextAreaElement;
    await act(async () => {
      type(input, "see @src/app.tsx");
    });
    // ω99-152: mention hint 模板中文化（原 "attached on send (expanded
    // relative to the workspace root)"）——钉的是 @token ⇒ hint 行，文案随源走。
    expect(c.querySelector(".inputarea > .hint")?.textContent).toContain("@src/app.tsx → 发送时会附上");
    // A trailing space ends the @-token: the hint folds again.
    await act(async () => {
      type(input, "see @src/app.tsx ");
    });
    expect(c.querySelector(".inputarea > .hint")).toBeNull();
  });

  it("offline: the offline notice rides the .hint line (2026-12-16 迟滞门：持续 ≥1.5s 才亮)", () => {
    // 用户实报闪烁修：notice 走 useOfflineNotice 迟滞——mount 即断言会假红，
    // 先走满门宽再钉（瞬断不亮由 offline-notice-hysteresis.test.tsx 锁）。
    vi.useFakeTimers();
    try {
      const c = mount(<InputBox {...INPUT_PROPS} connected={false} />);
      act(() => {
        vi.advanceTimersByTime(1500);
      });
      expect(c.querySelector(".inputarea > .hint")?.textContent).toContain("离线——正在等待服务恢复；草稿已保留");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("inkline Task 7 → 146 走查弧 A — SimpleComposer: the chip toolbar + the inline .ctx", () => {
  const COMPOSER_PROPS = {
    busy: false,
    mode: "workspace" as const,
    commands: [],
    connected: true,
    ctx: { used: 400, window: 1000, nearLimit: false },
    onSubmit: vi.fn(),
    onInterrupt: vi.fn(),
    onCycleMode: vi.fn(),
    onShield: vi.fn(),
    onDraftApplied: vi.fn(),
  };

  it("renders NO `.shield-row`; 146 toolbarCompact — the inline permission chip is gone, the ⋯ (controlsMore) owns it", () => {
    const c = mount(<SimpleComposer {...COMPOSER_PROPS} />);
    expect(c.querySelector(".shield-row")).toBeNull();
    // 146：简洁面工具行不再内联权限 chip（收进「⋯ 更多」）。
    expect(c.querySelector(".composer-tools .pop > button.chip")).toBeNull();
    expect(c.querySelector(".composer-tools button.chip.attach")).not.toBeNull();
  });

  it("the ⋯ popup (controlsMore) opens the four tiers flat; auto carries the 需确认 badge", async () => {
    const more = (
      <ComposerMore
        connected={true}
        client={{ fileTree: async () => ({ entries: [] }), fileRead: async () => ({ content: "", truncated: false, totalBytes: 0, lines: 0, language: "ts" }) } as FileOpsClient}
        root="/w"
        onPickWorkspace={() => {}}
        onOpenOtherWorkspace={() => {}}
        mode="workspace"
        onShield={() => {}}
        sideAskArmed={false}
        onToggleSideAsk={() => {}}
        sideAskAvailable={false}
      />
    );
    const c = mount(<SimpleComposer {...COMPOSER_PROPS} controlsMore={more} />);
    const trigger = c.querySelector(".composer-tools .pop.more-pop > button.chip.more") as HTMLButtonElement;
    expect(trigger).not.toBeNull();
    await act(async () => {
      trigger.click();
    });
    const menu = c.querySelector(".pop .menu.composer-more") as HTMLElement;
    expect(menu).not.toBeNull();
    const items = [...c.querySelectorAll(".composer-more .mi[data-mode]")] as HTMLButtonElement[];
    expect(items.map((m) => m.getAttribute("data-mode"))).toEqual(["ask", "workspace", "auto", "plan"]);
    expect(c.querySelector('.composer-more .mi[data-mode="auto"] .warned')?.textContent).toContain("需确认");
  });

  it("the context readout is the inline `.ctx` beside send: 12px ring + mono ▲N.Nk", () => {
    const c = mount(<SimpleComposer {...COMPOSER_PROPS} />);
    const ctx = c.querySelector(".composer-tools .composer-right .ctx") as HTMLElement;
    expect(ctx).not.toBeNull();
    const ring = ctx.querySelector(".ctx-btn svg") as SVGSVGElement;
    expect(ring.getAttribute("width")).toBe("12");
    expect(ring.getAttribute("height")).toBe("12");
    // formatTokensK(400) → "0.4k": the mono label rides the trigger.
    expect(ctx.querySelector(".ctx-num")?.textContent).toBe("▲0.4k");
    // The legend popover keeps the M63 §D aggregate (click to open).
    expect(c.querySelector(".ctxmeter-legend")).toBeNull();
  });

  it("the send button stands `.off` on the empty draft (弧 K: accent 幽灵面)", () => {
    const c = mount(<SimpleComposer {...COMPOSER_PROPS} />);
    expect(c.querySelector(".composer-right .send")?.classList.contains("off")).toBe(true);
  });

  // 弧 K（走查 1/2 decl 钉）——简洁面输入位的两处走查打磨入册：
  // ① off 面：.send.off 改 accent 幽灵面（--accent-weak 底 + --accent 字
  //    形 + pointer-events 冻结）——opacity .4 的整钮淡化把饱和绿留在钮位
  //    （走查读作「可用」）。两态语义（弧 G ③：busy 停止/排队不带 .off，
  //    T15 门在上面单独钉）零触碰。
  // ② 图标钮对：📎 附件与 ⋯ 更多统一 .chip 家族静息形——hair-1 在白卡上
  //    近隐形，密字形（回形针）把描边吃掉读作裸图标、疏字形（⋯）读作
  //    描边盒。两钮静息底升 surface-2 嵌面（.file-card/.img-thumb 的既有
  //    小件面），描边仍全局 hair-1；作用域钉 .simple（⋯ 仅简洁面装配，
  //    advanced 文本 chip 族保持弧 E 透明静息——不引入行内第二静息档）。
  it("弧 K decl 钉 — .send.off 幽灵面三声明 + 图标钮对 surface-2 静息嵌面（.simple 作用域）", () => {
    const css = stylesCss;
    expect(css).toMatch(/\.send\.off \{ background: var\(--accent-weak\); color: var\(--accent\); pointer-events: none; \}/);
    expect(css).toMatch(
      /\.simple \.composer-tools \.chip\.attach,\s*\.simple \.composer-tools \.chip\.more \{ background: var\(--surface-2\); \}/,
    );
    // 旧 opacity 手法随弧 K 退役——淡化面不许回潮（规则文本里不再有
    // .send.off 的 opacity 声明）。
    expect(css).not.toMatch(/\.send\.off\s*\{[^}]*opacity/s);
  });

  it("Task6: while busy NO lane chips ride the tools row — the busy placeholder carries the queue semantics", () => {
    const c = mount(<SimpleComposer {...COMPOSER_PROPS} busy={true} />);
    expect(c.querySelector(".lane-toggle")).toBeNull();
    expect(c.querySelector(".parked-chip")).toBeNull();
    const ta = c.querySelector("textarea.wudao-input") as HTMLTextAreaElement;
    expect(ta.placeholder).toContain("排队发送");
  });
});

describe("M64-visual §2 — SimpleApprovalCard: the token-styled `.approval` card", () => {
  const ASK = {
    toolName: "shell",
    summary: "运行测试以验证修复(只读命令,不修改文件)",
    input: { command: "pnpm --filter app test -- Login.test.tsx" },
  } as const;

  it("renders strip + one-line reason + mono command block + right-aligned buttons", () => {
    const c = mount(<SimpleApprovalCard ask={ASK} onChoose={() => {}} />);
    expect(c.querySelector(".approval")).not.toBeNull();
    expect(c.querySelector(".approval .strip")?.textContent).toContain("等待");
    expect(c.querySelector(".approval .why")?.textContent).toContain("运行测试以验证修复");
    const cmd = c.querySelector(".approval .cmd") as HTMLElement;
    expect(cmd.textContent).toContain("pnpm --filter app test");
    // 拒绝 / 允许一次 sit OUTSIDE the command's scroll region.
    const btns = c.querySelector(".approval .btns") as HTMLElement;
    expect(btns.querySelector("button.deny")).not.toBeNull();
    expect(btns.querySelector("button.allow")).not.toBeNull();
    expect(btns.querySelector("button.allow")?.textContent).toContain("允许一次");
    expect(cmd.contains(btns)).toBe(false);
  });

  it("the two answer paths fire; busy (op in flight) stands both buttons down", async () => {
    const onChoose = vi.fn();
    const c = mount(<SimpleApprovalCard ask={ASK} onChoose={onChoose} />);
    await act(async () => {
      (c.querySelector(".approval .btns button.deny") as HTMLButtonElement).click();
    });
    expect(onChoose).toHaveBeenCalledWith({ allow: false });
    await act(async () => {
      (c.querySelector(".approval .btns button.allow") as HTMLButtonElement).click();
    });
    expect(onChoose).toHaveBeenCalledWith({ allow: true });
    const busy = mount(<SimpleApprovalCard ask={ASK} busy={true} onChoose={onChoose} />);
    expect((busy.querySelector(".approval .btns button.deny") as HTMLButtonElement).disabled).toBe(true);
    expect((busy.querySelector(".approval .btns button.allow") as HTMLButtonElement).disabled).toBe(true);
  });
});
