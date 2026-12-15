// 144 P1 — UI 审计蓝图 P1 层的确定性验收门（调研 144：
// docs/research/144-ui-audit-blueprint.md §3 P1）。零 DOM 结构改动层的
// 四组断言：
//   ① 动效反馈基线：00-base 交互基线族扩容（input/select/textarea/summary/
//      [role=button] 与 button/.chip/.icobtn/a 同走 fast 档过渡）+
//      :active 按压反馈（brightness .96，无 transform 无弹跳）；
//   ② 死面起死：55-dashboard 的 :hover ≥ 5（审计：改前 0 hover/0 transition）
//      + provider 面既有 hover 在场钉（.provider-row / .model-pull-opt /
//      .persona-row——审计点名「看得见摸不动」的面）；
//   ③ ToolCallCard 借类名偿还：.act-file-open 在 CSS 面正式立名（与
//      .act-file-reveal 共享动作钮样式），「打开」钮持正式类；
//   ④ 文案规整：notify 串零 slash 术语（/clear|/resume|/edit）、⚠️ 前缀
//      清退后的 census（源码非注释 ⚠️ 仅剩识别层与运行时外部串归一器两处
//      合法残留）、notify 文案的 CJK 括注全角（半角括注归零——代码/路径
//      括注豁免）。
// reduced-motion 安全网（80-provider 的全局 .01ms 塌缩块）覆写本弧新增的
// 全部过渡——钉其在场，防新动效逃逸灭灯律。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { stylesCss, stylesPieceFiles } from "./styles-source.js";

const srcOf = (rel: string): string =>
  readFileSync(fileURLToPath(new URL(`../src/${rel}`, import.meta.url)), "utf8");

const countOf = (haystack: string, needle: string): number =>
  haystack.split(needle).length - 1;

/** 剥注释后的行集（census 管线：ω99-204 ③ 同款行首形态 + 块注释整段剥）。 */
const codeLines = (s: string): readonly string[] =>
  s.replace(/\/\*[\s\S]*?\*\//g, "")
    .split(/\r?\n/)
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l));

const CJK = /[一-龥]/;

describe("144 P1 ① — 动效反馈基线（交互族过渡 + 按压态）", () => {
  it("00-base 交互基线族扩容：输入族/披露行/div 型可点行与按钮族同走 fast 档过渡", () => {
    expect(stylesCss).toMatch(
      /button, \.sb-i, \.sb-search, \.chip, \.icobtn, a,\s*\ninput, select, textarea, summary, \[role="button"\] \{\s*\n\s*transition: background-color var\(--dur-fast\) var\(--ease\),/s,
    );
  });

  it("按压反馈：基线族 :active 走 brightness(.96)（承 setrow:active 先例；无 transform）；disabled 不参与", () => {
    expect(stylesCss).toMatch(
      /button:not\(:disabled\):active, \.sb-i:active, \.sb-search:active,\s*\n\.chip:not\(:disabled\):active, \.icobtn:not\(:disabled\):active, a:active,\s*\nsummary:active, \[role="button"\]:active \{\s*\n\s*filter: brightness\(\.96\);/s,
    );
    // 无弹跳纪律：本弧不得引入 transform 型按压/悬停动效。
    const arcBlock = /button:not\(:disabled\):active[\s\S]*?\}/.exec(stylesCss)?.[0] ?? "";
    expect(arcBlock).not.toMatch(/transform/);
  });

  it("reduced-motion 安全网在场：全局塌缩块覆写过渡时长（新过渡不逃逸灭灯律）", () => {
    expect(stylesCss).toMatch(/prefers-reduced-motion[\s\S]*?transition-duration:\s*\.01ms\s*!important/);
  });
});

describe("144 P1 ② — 死面起死（dashboard / provider）", () => {
  it("55-dashboard 的 :hover ≥ 5（审计基线 0——分类胶囊/横幅钮/两级披露行）", () => {
    const dash = readFileSync(stylesPieceFiles.find((f) => f.endsWith("55-dashboard.css"))!, "utf8");
    expect(countOf(codeLines(dash).join("\n"), ":hover")).toBeGreaterThanOrEqual(5);
    expect(dash).toMatch(/\.dash-cat-chips button:hover:not\(\.on\)/);
    expect(dash).toMatch(/\.dash-banner button:hover/);
    expect(dash).toMatch(/\.dash-prompt summary:hover/);
    expect(dash).toMatch(/\.dash-detail summary:hover/);
  });

  it("provider 面 hover 在场钉：主列行/拉取菜单行/persona 行（表单族过渡走 .ctl 基线）", () => {
    expect(stylesCss).toMatch(/\.provider-row:hover \{ background: var\(--hover\); \}/);
    expect(stylesCss).toMatch(/\.provider-detail \.model-pull-opt:not\(:disabled\):hover/);
    expect(stylesCss).toMatch(/\.persona-row:hover \{ border-color: var\(--hair-2\); \}/);
    // 表单族（.ctl）在 00-base 基线内（input/select/button 三元素面）。
    expect(stylesCss).toMatch(/input, select, textarea, summary, \[role="button"\]/);
  });
});

describe("144 P1 ③ — ToolCallCard 借类名偿还", () => {
  it("CSS 面正式立 .act-file-open，与 .act-file-reveal 共享动作钮样式（视觉零变化）", () => {
    expect(stylesCss).toMatch(/\.act-file-reveal,\s*\n\.act-file-open \{/);
    expect(stylesCss).toMatch(/\.act-file-reveal:hover,\s*\n\.act-file-open:hover/);
  });

  it("「打开」钮持正式类名；借类名的自述注释退役", () => {
    const tc = srcOf("components/ToolCallCard.tsx");
    expect(tc).toContain('className="act-file-open"');
    expect(tc).not.toContain("OUTSIDE this arc's whitelist");
    // 在访达中显示（reveal_path）保持原类——类名对它是正名不是借用。
    expect(countOf(tc, 'className="act-file-reveal"')).toBe(1);
    expect(countOf(tc, 'className="act-file-open"')).toBe(1);
  });
});

describe("144 P1 ④ — 文案规整（slash 术语 / ⚠️ 前缀 / 标点）", () => {
  const WEB_SRC = [
    "components/App.tsx", "components/TopBar.tsx", "use-session-panels.ts",
    "use-model-defaults.ts", "use-branch-face.ts", "use-workspace-roots.ts",
    "use-side-lane.ts", "use-schedules.ts", "use-composer-drafts.ts",
    "components/ProviderDetail.tsx", "components/ProviderTab.tsx", "components/PersonaPanel.tsx",
    "components/PreferencesTab.tsx", "components/AppearanceTab.tsx", "components/PermissionsTab.tsx",
    "components/PluginTab.tsx", "components/Wizard.tsx", "components/SimpleMode.tsx",
    "components/ChatColumn.tsx", "components/SettingsPage.tsx", "components/HistoryList.tsx",
    "components/MemoryReviewCard.tsx", "components/BranchPanel.tsx", "components/AppModals.tsx",
    "attachments.ts", "components/app-consts.tsx",
  ] as const;

  it("slash 术语出清：notify 用户文案零 /clear|/resume|/edit（按钮点选面不回显命令名）", () => {
    for (const f of WEB_SRC) {
      const lines = codeLines(srcOf(f));
      for (const l of lines) {
        if (!/notify\(|wipeView\(/.test(l)) continue;
        expect(l, `${f}: ${l.trim().slice(0, 80)}`).not.toMatch(/["`][^"`]*\/(clear|resume|edit)[^"`]*["`]/);
      }
    }
  });

  it("关键改后文案在场（抽钉）：busy 拒绝族走用户语言 + 显式 warn", () => {
    //（145 下弧③：onSubmit 的 busy 拒绝族随动作族外提 use-app-actions.ts
    //  ——钉随源迁移，词面/插值形原样。）
    const app = srcOf("use-app-actions.ts");
    expect(app).toContain('notify("运行中无法清空对话（任务进行中）", "warn", { transient: true })'); // 144 P4 §4：拒绝族降 toast-only（第三参随迁）
    expect(app).toContain('notify("运行中无法恢复会话（任务进行中）", "warn", { transient: true })');
    expect(app).toContain('notify("运行中无法编辑上一条（任务进行中）", "warn", { transient: true })');
    expect(app).toContain('notify(`恢复会话失败：${e instanceof Error ? e.message : String(e)}`, "warn")');
    expect(srcOf("components/TopBar.tsx")).toContain('notify("运行中无法清空对话（任务进行中）", "warn", { transient: true })');
    expect(srcOf("use-session-panels.ts")).toContain('notify(`恢复会话失败：${e instanceof Error ? e.message : String(e)}`, "warn")');
  });

  it("⚠️ 前缀清退 census：非注释 ⚠️ 仅剩两处合法残留——识别层（notice-variant）与运行时外部串归一器（PluginTab.warnText）", () => {
    for (const f of WEB_SRC) {
      for (const l of codeLines(srcOf(f))) {
        if (!l.includes("⚠️")) continue;
        expect(l.trim().startsWith("const warnText"), `${f}: ${l.trim().slice(0, 60)}`).toBe(true);
      }
    }
    // 识别层本体：前缀表仍在（兜底路线不拆）。
    expect(srcOf("notice-variant.ts")).toMatch(/\["warn", \/\^⚠️\?\\s\*\/u\]/);
  });

  it("标点归一：notify/回执文案的 CJK 括注全角（半角括注归零；纯代码/路径括注豁免）", () => {
    for (const f of WEB_SRC) {
      for (const l of codeLines(srcOf(f))) {
        if (!/notify\(|wipeView\(|submitCommand\(/.test(l)) continue;
        const lits = [...l.matchAll(/"([^"\\]*)"|`([^`\\]*)`/g)].map((m) => m[1] ?? m[2] ?? "");
        for (const lit of lits) {
          const half = /\(([^()]*)\)/.exec(lit)?.[1] ?? "";
          expect(half === "" || !CJK.test(half), `${f}: ${lit.slice(0, 60)}`).toBe(true);
        }
      }
    }
  });

  it("变体语义不回退：管线携带显式 variant（LocalNote→StampedNotice→渲染面优先读）", () => {
    expect(srcOf("components/app-consts.tsx")).toContain("readonly variant?: NoticeVariant;");
    expect(srcOf("components/app-consts.tsx")).toContain("export type StampedNotice");
    expect(srcOf("components/HistoryList.tsx")).toContain("const notice = noticeOf(entry);");
    // notify 双参形态在场（App 边界）。
    //（145 下弧③：notify 缝随三壳拆分外提 use-app-notify.ts——钉随源迁移。）
    expect(srcOf("use-app-notify.ts")).toContain("(text: string, variant?: NoticeVariant, opts?: NotifyOptions): void"); // 144 P4 §4：签名加 transient 缝
  });
});
