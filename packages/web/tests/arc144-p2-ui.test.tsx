// 144 P2 — UI 审计蓝图 P2 层的确定性验收门（调研 144：
// docs/research/144-ui-audit-blueprint.md §3 P2「组件精修——长尾磨损治理」）。
// P1（3d959af5）收了动效/文案层；P2 在最小 DOM 纪律下收三件：
//   ① 双 composer 共享控件层一致性——简洁面是 InputBox 的投影层
//      （SimpleComposer 纯透传），同一控件两面同 class、同一状态机
//      （.send 的 off 随值同拍翻转），差异只留刻意面（/ 芯片只在高级面）；
//   ② 表单族精修——focus 态完整（打字面 accent 边从 key-input 一处扩到
//      全部 .ctl 文本输入）、校验错误人性化（重名守卫常驻错因行、create
//      守卫的禁用保存给 title 错因、＋ 钮可达名）、校验错行高受控
//      （.test-result 走 lh-ui 档）；
//   ③ 括注归一——placeholder/title/aria 的 CJK 半角括注全角化
//      （P1 只收了 notify 串，属性面是残余），census 门防回潮。
// 附：控件四态矩阵在场钉（hover/active/focus-visible/disabled 逐族查漏——
// 本弧补 switch 的 hover；.ctl/.chip/.segctl-opt/.model-pull-opt/.send 的
// 四态由基线与既有规则持有，钉其在场防磨损回潮）。
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { stylesCss, stylesPieceFiles } from "./styles-source.js";
import { act } from "react";
import { InputBox } from "../src/components/InputBox.js";
import { SimpleComposer } from "../src/components/SimpleComposer.js";
import { ProviderDetail } from "../src/components/ProviderDetail.js";
import type { ProviderCard, WudaoClient as WudaoClientType } from "../src/protocol.js";
import { mount, unmount } from "./css-test-utils.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const srcOf = (rel: string): string => readFileSync(join(import.meta.dirname, "..", "src", rel), "utf8");

const piece = (suffix: string): string =>
  readFileSync(stylesPieceFiles.find((f) => f.endsWith(suffix))!, "utf8");

afterEach(() => {
  unmount();
});

// ---------------------------------------------------------------------------
// ① 双 composer 共享控件层
// ---------------------------------------------------------------------------

const BASE = {
  busy: false,
  mode: "workspace" as const,
  commands: [],
  connected: true,
  onSubmit: vi.fn(),
  onInterrupt: vi.fn(),
  onShield: vi.fn(),
  onCycleMode: vi.fn(),
  onDraftApplied: vi.fn(),
};

/** The advanced face's prop set (ChatColumn's shape): slashChip + placeholders. */
const ADVANCED = { ...BASE, slashChip: true, idlePlaceholder: "吩咐悟道——/ 选命令，@ 引用文件" };
/** The simple face's prop set (SimpleMode → SimpleComposer's shape). */
const SIMPLE = {
  ...BASE,
  ctx: { used: 400, window: 1000, nearLimit: false },
  busyPlaceholder: "排队发送 —— 当前任务结束后处理",
  idlePlaceholder: "用大白话描述你想构建什么",
};

function type(ta: HTMLTextAreaElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
  setter?.call(ta, text);
  ta.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("144 P2 ① — 双 composer 共享控件层（同一控件两面同 class）", () => {
  it("共享控件族：两面渲染同一批控件且 class 逐一同名（附件钮/工具行/发送键/输入面）——146 附件双钮合一", () => {
    const adv = mount(<InputBox {...ADVANCED} />);
    const simple = mount(<SimpleComposer {...SIMPLE} />);
    // The shared control set — same selector, same className, both faces.
    // 146 走查弧 A：附件 image/file 双钮合一为单个「附件」chip（两面同改）。
    const pick = (c: HTMLElement, sel: string): string => (c.querySelector(sel) as HTMLElement).className;
    for (const sel of [".composer-ta", ".chip.attach", ".composer-right .send"]) {
      const a = adv.querySelector(sel);
      const s = simple.querySelector(sel);
      expect(a, `advanced missing ${sel}`).not.toBeNull();
      expect(s, `simple missing ${sel}`).not.toBeNull();
      expect(pick(adv, sel), `${sel} class diverges between faces`).toBe(pick(simple, sel));
    }
    expect(adv.querySelectorAll(".composer input[type=file]").length).toBe(1);
    expect(simple.querySelectorAll(".composer input[type=file]").length).toBe(1);
    // The card shell itself is one vocabulary.
    expect(adv.querySelector(".inputarea > .composer")).not.toBeNull();
    expect(simple.querySelector(".inputarea > .composer")).not.toBeNull();
    expect(adv.querySelector(".composer > .composer-tools")).not.toBeNull();
    expect(simple.querySelector(".composer > .composer-tools")).not.toBeNull();
  });

  it("发送键状态机一致：.off 随值同拍翻转，两面同拍（空→off，输入→亮，提交→回 off）", async () => {
    for (const c of [mount(<InputBox {...ADVANCED} />), mount(<SimpleComposer {...SIMPLE} />)]) {
      const send = c.querySelector("button.send") as HTMLButtonElement;
      const ta = c.querySelector("textarea.composer-ta") as HTMLTextAreaElement;
      expect(send.classList.contains("off")).toBe(true); // empty draft stands it down
      await act(async () => {
        type(ta, "hello");
      });
      expect(send.classList.contains("off")).toBe(false);
      await act(async () => {
        ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
      expect(send.classList.contains("off")).toBe(true); // the cleared draft stands it down again
    }
    expect(BASE.onSubmit).toHaveBeenCalledTimes(2); // one send per face — the same machine, twice
  });

  it("busy 态同款：两面 stop 位同款（interrupt chip 随弧 G ③ 退役），附件钮同受 connected 门", () => {
    const adv = mount(<InputBox {...ADVANCED} busy={true} connected={false} />);
    const simple = mount(<SimpleComposer {...SIMPLE} busy={true} connected={false} />);
    for (const c of [adv, simple]) {
      // 弧 G ③：停止 affordance 迁到发送主钮——独立 interrupt chip 两面退役。
      expect(c.querySelector(".chip.interrupt")).toBeNull();
      const send = c.querySelector("button.send") as HTMLButtonElement;
      expect(send.getAttribute("aria-label")).toBe("停止");
      expect(send.disabled).toBe(true); // stop 同吃 connected 门——死连接上中断无意义
      expect((c.querySelector(".chip.attach") as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it("差异只留刻意面：/ 芯片只在高级面；简洁面的上下文读数骑 controlsSuffix", () => {
    const adv = mount(<InputBox {...ADVANCED} />);
    const simple = mount(<SimpleComposer {...SIMPLE} />);
    expect(adv.querySelector(".chip.slash")).not.toBeNull(); // the advanced face's deliberate extra
    expect(simple.querySelector(".chip.slash")).toBeNull(); // hidden, not degraded
    expect(simple.querySelector(".composer-right .ctx")).not.toBeNull(); // ContextMeter rides the suffix slot
    expect(adv.querySelector(".composer-right .ctx")).toBeNull(); // the advanced face reads ctx on the status bar
  });

  it("投影层结构钉：SimpleComposer 恰渲染一个 InputBox，自身零控件再实现（无降级复制）", () => {
    const sc = srcOf("components/SimpleComposer.tsx");
    expect(sc.split("<InputBox").length - 1).toBe(1);
    expect(sc).not.toMatch(/<textarea|<button|<input\s/); // a projection, not a reimplementation
  });
});

// ---------------------------------------------------------------------------
// ② 表单族 focus 态完整
// ---------------------------------------------------------------------------

describe("144 P2 ② — 表单族 focus 态（打字面 accent 边统一）", () => {
  it("accent 边焦点态扩到全部 .ctl 文本输入（key-input 私规退役为族规则）", () => {
    expect(piece("40-settings.css")).toMatch(
      /input\.wudao-input\.ctl:focus \{ border-color: var\(--accent\); \}/,
    );
    // The old one-off selector is gone — the family owns the rule now.
    expect(piece("40-settings.css")).not.toMatch(/input\.wudao-input\.key-input:focus/);
  });

  it("select 不在打字面习语内（ω99-297 裁定保持：picker 只走全局环）", () => {
    expect(piece("40-settings.css")).not.toMatch(/select\.ctl:focus\b/);
  });

  it("全局四态基座在场：.ctl 的 focus-visible 环 + disabled 降透明（00-base 持有）", () => {
    expect(stylesCss).toMatch(/\.ctl:focus-visible \{ outline: 1px solid var\(--accent\); outline-offset: 1px; \}/);
    expect(stylesCss).toMatch(/\.ctl:disabled \{ opacity: \.45; cursor: default; \}/);
  });
});

// ---------------------------------------------------------------------------
// ③ 表单族校验错误人性化（行为 + CSS）
// ---------------------------------------------------------------------------

const CARD: ProviderCard = {
  provider: "ollama",
  label: "Ollama",
  status: "ready",
  keySource: null,
  endpoint: "http://localhost:11434/v1",
  baseUrl: "http://localhost:11434/v1",
  defaultModel: "qwen3:8b",
  custom: true,
  keyless: true,
  models: [{ name: "qwen3:8b", contextLength: 131072 }],
};

const fakeClient = (): Record<string, ReturnType<typeof vi.fn>> => ({
  personaList: vi.fn(() => Promise.resolve({ personas: [] })),
  settingsSaveProvider: vi.fn(() => Promise.resolve({ ok: true, provider: "ollama" })),
  settingsSaveKey: vi.fn(() => Promise.resolve({ provider: "ollama", saved: true, keyCount: 1 })),
  settingsDeleteKey: vi.fn(() => Promise.resolve({ provider: "ollama", deleted: true, keyCount: 0 })),
  settingsTestConnection: vi.fn(() => Promise.resolve({ ok: true, state: "ok", message: "连接成功" })),
  submit: vi.fn(() => Promise.resolve("started")),
  settingsSet: vi.fn(() => Promise.resolve({ key: "", saved: true })),
  settingsListModels: vi.fn(() => Promise.resolve({ ok: true, models: [] })),
});

const flush = async (): Promise<void> => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
};

const typeInput = (el: HTMLInputElement, text: string): void => {
  act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

async function renderDetail(elCard: ProviderCard | null): Promise<HTMLElement> {
  const c = mount(
    <ProviderDetail
      client={fakeClient() as unknown as WudaoClientType}
      card={elCard}
      models={elCard !== null && elCard.defaultModel !== "" ? [elCard.defaultModel] : []}
      notify={vi.fn()}
      refresh={vi.fn()}
      draftId={elCard === null ? "d1" : undefined}
    />,
  );
  await flush();
  return c;
}

describe("144 P2 ③ — 校验错误人性化（错因可见，不是裸禁用/裸红框）", () => {
  it("重名守卫：输入已配置模型名 → ＋ 禁用且常驻错因行点名；唯一名 → 错因行退场、＋ 可用", async () => {
    const c = await renderDetail(CARD);
    // 用户指令 12-17：手输行经拉取菜单「手动输入…」展开（次级路径）。
    await act(async () => {
      (c.querySelector("button.model-pull-toggle") as HTMLButtonElement).click();
    });
    await flush();
    await act(async () => {
      (c.querySelector("button.model-pull-manual") as HTMLButtonElement).click();
    });
    await flush();
    const name = c.querySelector("input.model-add-name") as HTMLInputElement;
    const ok = c.querySelector("button.model-add-ok") as HTMLButtonElement;
    expect(ok.getAttribute("aria-label")).toBe("添加模型"); // the ＋ has an accessible name now
    expect(c.querySelector(".model-add-hint")).toBeNull(); // nothing typed → no hint
    await act(async () => {
      typeInput(name, "qwen3:8b"); // already configured on the card
    });
    expect(ok.disabled).toBe(true);
    const hint = c.querySelector(".model-add-hint");
    expect(hint).not.toBeNull();
    expect(hint?.textContent).toContain("该名称已配置");
    expect(hint?.textContent).toContain("qwen3:8b"); // names the conflict, not just "invalid"
    await act(async () => {
      typeInput(name, "qwen3:32b"); // unique again
    });
    expect(ok.disabled).toBe(false);
    expect(c.querySelector(".model-add-hint")).toBeNull();
  });

  it("create 守卫：必填未填 → 保存禁用 + title 错因；填完 → 可保存、错因退场", async () => {
    const c = await renderDetail(null);
    const save = [...c.querySelectorAll("button")].find((b) => b.textContent === "保存") as HTMLButtonElement;
    expect(save.disabled).toBe(true); // id + baseUrl both empty
    expect(save.getAttribute("title")).toContain("必填项未填完");
    await act(async () => {
      typeInput(c.querySelector("input.add-id") as HTMLInputElement, "my-gateway");
    });
    expect(save.disabled).toBe(true); // baseUrl still empty
    await act(async () => {
      typeInput(c.querySelector("input.detail-baseurl") as HTMLInputElement, "http://localhost:11434/v1");
    });
    expect(save.disabled).toBe(false);
    expect(save.getAttribute("title")).toBeNull(); // the guard's reason leaves with the guard
  });

  it("校验错呈现的 CSS 在场钉：语义色 + lh-ui 行高（结论行/重名行）＋ persona 行级错误红边", () => {
    expect(piece("40-settings.css")).toMatch(/\.test-result \{ font-size: var\(--fs-ui\); line-height: var\(--lh-ui\); \}/);
    expect(piece("40-settings.css")).toMatch(/\.test-result\.fail \{ color: var\(--danger\); \}/);
    expect(piece("80-provider.css")).toMatch(/\.provider-detail \.model-add \.model-add-hint \{/);
    expect(piece("80-provider.css")).toMatch(/\.persona-form \.row\.keyrow\.error > \.ctl \{ border-color: var\(--danger\); \}/);
  });
});

// ---------------------------------------------------------------------------
// ④ 括注归一（placeholder/title/aria 的 CJK 半角括注归零）
// ---------------------------------------------------------------------------

const CJK = /[一-龥]/;

describe("144 P2 ④ — placeholder/title/aria 括注全角归一（census + 抽钉）", () => {
  it("census：属性面字符串里 CJK 半角括注/半角逗号分号归零（代码/路径括注豁免＝括注内无 CJK）", () => {
    const files: string[] = [];
    const walk = (d: string): void => {
      for (const e of readdirSync(d)) {
        const p = join(d, e);
        if (statSync(p).isDirectory()) walk(p);
        else if (e.endsWith(".tsx")) files.push(p);
      }
    };
    walk(join(import.meta.dirname, "..", "src"));
    let scanned = 0;
    for (const f of files) {
      const lines = srcOf(f.replace(/^.*src\//, "")).replace(/\/\*[\s\S]*?\*\//g, "").split(/\r?\n/);
      lines.forEach((l, i) => {
        if (/^\s*(\/\/|\*)/.test(l)) return;
        if (!/(placeholder|title|aria-label|aria-labelledby)=/.test(l)) return;
        for (const m of l.matchAll(/"([^"\\]*)"|`([^`\\]*)`/g)) {
          const lit = m[1] ?? m[2] ?? "";
          if (!CJK.test(lit)) continue;
          scanned++;
          expect(
            /\([^()]*[一-龥][^()]*\)/.test(lit) || /[一-龥][,;]|[,;][一-龥]/.test(lit),
            `${f}:${i + 1}: ${lit.slice(0, 60)}`,
          ).toBe(false);
        }
      });
    }
    expect(scanned).toBeGreaterThan(200); // the census actually scanned the attribute surface
  });

  it("抽钉：归一后的关键文案在场（EffortSelector/TopBar/ProviderDetail id）", () => {
    expect(srcOf("components/EffortSelector.tsx")).toContain('title="推理强度（会话内，下一轮生效）"');
    expect(srcOf("components/TopBar.tsx")).toContain('title="新对话（清空当前会话）"');
    expect(srcOf("components/ProviderDetail.tsx")).toContain('placeholder="id（字母开头，如 my-gateway）"');
    // 146 走查弧 A：附件双钮合一——全角括注归一的形随新文案钉。
    expect(srcOf("components/InputBox.tsx")).toContain('title="添加附件（图片或文件，最多各 9 张/个；也可直接拖入）"');
    expect(srcOf("components/ToolCallCard.tsx")).toContain('"（无参数摘要）"');
    expect(srcOf("components/ToolCallCard.tsx")).toContain('"（无输出）"');
  });
});

// ---------------------------------------------------------------------------
// ⑤ 控件四态矩阵在场钉（hover / active / focus-visible / disabled 逐族）
// ---------------------------------------------------------------------------

describe("144 P2 ⑤ — 控件四态矩阵在场（防逐类手工维护的磨损回潮）", () => {
  const FAMILIES: readonly { readonly name: string; readonly sheet: string; readonly rules: readonly [string, RegExp][] }[] = [
    {
      name: ".ctl（表单基座）",
      sheet: "40-settings.css",
      rules: [
        ["hover", /\.ctl:hover \{ border-color: var\(--hair-2\); \}/],
        ["focus(打字面 accent 边)", /input\.wudao-input\.ctl:focus/],
      ],
    },
    {
      name: ".chip（composer 芯片）",
      sheet: "20-composer.css",
      rules: [
        ["hover", /\.chip:hover:not\(:disabled\):not\(\.on\):not\(\.sel\)/],
        ["disabled", /\.chip:disabled \{ opacity: \.5; cursor: default; \}/],
      ],
    },
    {
      name: ".segctl-opt（分段选择）",
      sheet: "40-settings.css",
      rules: [
        ["hover", /\.segctl-opt:hover:not\(:disabled\):not\(\.on\)/],
        ["disabled", /\.segctl-opt:disabled \{ opacity: \.45; cursor: default; \}/],
      ],
    },
    {
      name: ".model-pull-opt（拉取菜单行）",
      sheet: "80-provider.css",
      rules: [
        ["hover", /\.provider-detail \.model-pull-opt:not\(:disabled\):hover/],
        ["disabled", /\.provider-detail \.model-pull-opt:disabled \{ color: var\(--text-3\); cursor: default; \}/],
      ],
    },
    {
      name: ".send（发送键）",
      sheet: "20-composer.css",
      rules: [
        ["hover", /\.send:hover:not\(:disabled\) \{ filter: brightness\(1\.08\); \}/],
        ["off(空档·弧 K accent 幽灵面)", /\.send\.off \{ background: var\(--accent-weak\); color: var\(--accent\); pointer-events: none; \}/],
        ["disabled", /\.send:disabled \{ cursor: default; \}/],
      ],
    },
    {
      name: "input.wudao-switch（二元开关）",
      sheet: "40-settings.css",
      rules: [
        ["checked", /input\.wudao-switch:checked \{ background: var\(--accent\); \}/],
        ["hover(本弧补)", /input\.wudao-switch:not\(:disabled\):hover \{ filter: brightness\(1\.08\); \}/],
        ["disabled", /input\.wudao-switch:disabled \{ opacity: \.45; cursor: default; \}/],
      ],
    },
  ];

  it("逐族：hover/active/focus-visible/disabled 规则在场（active+focus-visible 走全局基线，钉基线本身）", () => {
    for (const fam of FAMILIES) {
      const css = piece(fam.sheet);
      for (const [state, re] of fam.rules) {
        expect(css, `${fam.name} 缺 ${state}`).toMatch(re);
      }
    }
    // The two GLOBAL halves every family leans on: the keyboard ring + the
    // press-feedback baseline (144 P1) — pinned once for the whole matrix.
    // (The ring rule carries its DESIGN-SYSTEM comment inline — match across it.)
    expect(stylesCss).toMatch(/^:focus-visible \{[^}]*outline: 1\.5px solid var\(--accent\);/ms);
    expect(stylesCss).toMatch(/button:not\(:disabled\):active/);
  });
});
