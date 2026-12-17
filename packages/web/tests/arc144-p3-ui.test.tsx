// 144 P3 — UI 审计蓝图 P3 层「交互人性化 + 会话列表双形收敛」的确定性
// 验收门（调研 144：docs/research/144-ui-audit-blueprint.md §3 P3 +
// 审计 §1.3 证据；P1=3d959af5、P2=525bff75 已落地）。本弧四件：
//   ① 会话列表双形收敛——SessionSidebar 与 ResumePicker（连同 📋 picker）
//     并轨 session-vocab 单一词源：标题三梯/相对时间/预览/分组词表同源，
//     空态/组头同控件同 class（.tree-empty/.sb-g），弹框保留 rank/1..N/
//     消息计数的刻意差异面；
//   ② 反馈即时性——toast 栈从设置页推广主面（App 壳层，三面共享），
//     .app-toast 面与设置页同 class 同组件；出现/自隐/点击关/≤3 帽/变体
//     语义钉；破坏性操作（删除会话/新对话）的完成回执走 ok 变体上浮层；
//   ③ 错误恢复路径——warn toast 的失败族正文后接「下一步」行
//     （nextStepFor 纯函数：Key→设置、连接/网络→检查网络、其余失败→重试
//     +设置指路；拒绝类不给假指引）；provider 测试连接 fail verdict 按
//     结构化 state 指路（probeFailHint）；既有连接面（reconnecting/
//     gave-up 横幅 + ConnectScreen）的指路在场钉；
//   ④ census 扩域——括注/标点规约从属性面/notify 调用行扩到**全部函数体
//     字面量**（渲染内容面：modeReceipt、recoveryFor 提示、ToolCallCard
//     折叠行等 P2 披露的漏网面），CJK 半角括注/半角逗号分号归零。
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { ResumePicker } from "../src/components/ResumePicker.js";
import { SessionSidebar } from "../src/components/SessionSidebar.js";
import { ToastStack, nextStepFor, useToastStack } from "../src/components/ToastStack.js";
import { probeFailHint } from "../src/components/provider-detail-fields.js";
import {
  SessionListEmpty,
  SessionGroupHead,
  relativeTime,
  sessionGroup,
  sessionPreview,
  sessionTitle,
} from "../src/components/session-vocab.js";
import {
  relativeTime as sidebarRelativeTime,
  sessionPreview as sidebarPreview,
  sessionTitle as sidebarTitle,
} from "../src/components/SessionSidebar.js";
import { relTime as pickerRelTime, sessionPreview as pickerPreview } from "../src/components/app-panels.js";
import type { SessionRow } from "../src/protocol.js";
import { mount, unmount } from "./css-test-utils.js";
import { stylesPieceFiles } from "./styles-source.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const srcOf = (rel: string): string => readFileSync(join(import.meta.dirname, "..", "src", rel), "utf8");
const piece = (suffix: string): string =>
  readFileSync(stylesPieceFiles.find((f) => f.endsWith(suffix))!, "utf8");

afterEach(() => {
  unmount();
});

const row = (over: Partial<SessionRow> = {}): SessionRow => ({
  id: "aaaaaaaa-1111-2222-3333-444444444444",
  mtime: new Date(Date.now() - 5 * 60_000).toISOString(),
  messages: 7,
  firstUser: "整理一下这个仓库",
  model: "deepseek-chat",
  ...over,
});

// ---------------------------------------------------------------------------
// ① 会话列表双形收敛
// ---------------------------------------------------------------------------
describe("144 P3 ① — 会话列表双形收敛（SessionSidebar ↔ ResumePicker）", () => {
  it("单一词源：三面（侧栏/📋/resume 弹框）的标题/时间/预览经 re-export 同源（双实现清零）", () => {
    expect(sidebarRelativeTime).toBe(relativeTime);
    expect(sidebarTitle).toBe(sessionTitle);
    expect(sidebarPreview).toBe(sessionPreview);
    expect(pickerRelTime).toBe(relativeTime);
    expect(pickerPreview).toBe(sessionPreview);
    // 旧双实现的形态差异已死：app-panels 不再有本地 relTime/sessionPreview 函数体。
    expect(srcOf("components/app-panels.tsx")).not.toMatch(/export function relTime\(/);
    expect(srcOf("components/app-panels.tsx")).not.toMatch(/export function sessionPreview\(/);
  });

  it("弹框行并轨词源：标题三梯 + 分组时间单元格（ISO formatMtime 退役；146 弧 D：非今天组不显行内时间）；rank/消息计数保留（刻意差异）", () => {
    const named = row({ name: "修 bug 计划", mtime: new Date(Date.now() - 3 * 86_400_000).toISOString() });
    const c = mount(
      <ResumePicker rows={[named, row({ name: undefined, firstUser: "", id: "bbbbbbbb-0000" })]} onPick={() => {}} onCancel={() => {}} />,
    );
    const rows = [...c.querySelectorAll(".pickrow")];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("修 bug 计划");
    /* 146 弧 D（时间语义去重）收据重录：3 天前行落「7 天内」组——行内
       「3天前」复读退役（天语义归组头 .sb-g），旧 ISO 串同样不直出。 */
    expect(rows[0]?.textContent).not.toContain("3天前");
    expect(rows[0]?.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
    expect(rows[0]?.textContent).toContain("7 条消息"); // 弹框刻意保留的计数
    expect(rows[0]?.querySelector(".rank")?.textContent).toBe("1)"); // 数字拣选契约保留
    expect(rows[1]?.textContent).toContain("新对话"); // 146 弧 B：三梯末位换形（裸 id8 退役）；弧 C：弱标识后缀退役
  });

  it("空态/组头同控件同 class：弹框空行集渲染 .tree-empty「暂无会话」；日期分组渲染 .sb-g 四词", () => {
    const empty = mount(<ResumePicker rows={[]} onPick={() => {}} onCancel={() => {}} />);
    expect(empty.querySelector(".picker .tree-empty")?.textContent).toBe("暂无会话");
    // 用户报障 12-17 修订：sessionGroup 桶界 = 本地日历日——d2 改「本地昨天
    // 正午」构造（旧 -30h 在日历界下随跑测钟点漂桶：00:00-06:00 跑测落前
    // 天；正午锚定任何钟点都恒昨天）。d3（恰 2 个日历日）/d4（恰 10 个）
    // 的整日差在日历界下天然确定，随旧构造不动。
    const yesterdayNoon = new Date();
    yesterdayNoon.setDate(yesterdayNoon.getDate() - 1);
    yesterdayNoon.setHours(12, 0, 0, 0);
    const days = [
      row({ id: "d1", mtime: new Date(Date.now() - 60_000).toISOString() }),
      row({ id: "d2", mtime: yesterdayNoon.toISOString() }),
      row({ id: "d3", mtime: new Date(Date.now() - 2 * 86_400_000).toISOString() }),
      row({ id: "d4", mtime: new Date(Date.now() - 10 * 86_400_000).toISOString() }),
    ];
    const c = mount(<ResumePicker rows={days} onPick={() => {}} onCancel={() => {}} />);
    expect([...c.querySelectorAll(".sb-g")].map((g) => g.textContent)).toEqual(["今天", "昨天", "7 天内", "更早"]);
    // 可见序跨组连续：1..N 键与 rank 同走「可见行序」。
    expect([...c.querySelectorAll(".rank")].map((r) => r.textContent)).toEqual(["1)", "2)", "3)", "4)"]);
  });

  it("共享空态/组头组件：SessionListEmpty/SessionGroupHead 的 class 与侧栏行内一致", () => {
    const e = mount(<SessionListEmpty />);
    expect(e.querySelector(".tree-empty")?.getAttribute("role")).toBe("status");
    const g = mount(<SessionGroupHead label="今天" />);
    expect(g.querySelector(".sb-g")?.getAttribute("role")).toBe("presentation");
    // 侧栏消费同一组件（源钉：不再自带同形 JSX）。
    expect(srcOf("components/SessionSidebar.tsx")).toMatch(/<SessionListEmpty \/>/);
    expect(srcOf("components/SessionSidebar.tsx")).toMatch(/<SessionGroupHead label=\{g\.label\} \/>/);
  });

  it("弹框就地过滤：搜索词与侧栏一致（搜索会话…）；命中过滤、组头退场、数字键按可见序寻址", async () => {
    const onPick = vi.fn();
    const c = mount(
      <ResumePicker
        rows={[row({ id: "hit-1", name: "修 bug" }), row({ id: "miss-2", name: "写文档" })]}
        onPick={onPick}
        onCancel={() => {}}
      />,
    );
    expect(c.querySelector(".picker-search input")?.getAttribute("placeholder")).toBe("搜索会话…");
    // 侧栏搜索行同词（词共享；形态差异=启动器 vs 就地过滤，刻意保留）。
    expect(srcOf("components/SessionSidebar.tsx")).toContain("<span>搜索会话…</span>");
    const input = c.querySelector(".picker-search input") as HTMLInputElement;
    await act(async () => {
      // React 受控输入的 native setter 直写（jsdom 无 testing-library）。
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "修");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const rows = [...c.querySelectorAll(".pickrow")];
    expect(rows).toHaveLength(1);
    expect(rows[0]?.textContent).toContain("修 bug");
    expect(c.querySelectorAll(".sb-g")).toHaveLength(0); // 过滤态组头退场
    // 数字键按可见序：1 = 命中行（焦点在卡上，不在输入框内）。
    const card = c.querySelector(".modal-card") as HTMLElement;
    card.focus();
    await act(async () => {
      card.dispatchEvent(new KeyboardEvent("keydown", { key: "1", bubbles: true }));
    });
    expect(onPick).toHaveBeenCalledWith("hit-1");
  });
});

// ---------------------------------------------------------------------------
// ② toast 层（主面推广 + 共享面）
// ---------------------------------------------------------------------------
describe("144 P3 ② — 全局 toast 层（.app-toast 共享面：出现/消失/variant）", () => {
  it("出现/variant：warn/ok 携语义色与 data-variant；主面 warn 另带「下一步」行，设置页（无 hintFor）不带", () => {
    const warn = mount(<ToastStack toasts={[{ id: 1, text: "submit 失败：fetch failed", variant: "warn" }]} dismiss={() => {}} hintFor={nextStepFor} />);
    const el = warn.querySelector(".app-toast") as HTMLElement;
    expect(el.getAttribute("data-variant")).toBe("warn");
    expect(el.querySelector(".app-toast-hint")?.textContent).toContain("下一步：");
    expect(el.querySelector(".app-toast-hint")?.textContent).toContain("网络");
    const ok = mount(<ToastStack toasts={[{ id: 2, text: "已删除会话", variant: "ok" }]} dismiss={() => {}} />);
    expect(ok.querySelector(".app-toast")?.getAttribute("data-variant")).toBe("ok");
    const info = mount(<ToastStack toasts={[{ id: 3, text: "已取消清空" }]} dismiss={() => {}} />);
    expect(info.querySelector(".app-toast")?.getAttribute("data-variant")).toBe("info");
    expect(info.querySelector(".app-toast-hint")).toBeNull();
  });

  it("消失：4000ms 自隐 + 点击关 + ≤3 帽（最老被挤掉）——共享机制（Probe 常驻重渲，行为逐面直读）", async () => {
    vi.useFakeTimers();
    try {
      let api: ReturnType<typeof useToastStack> | null = null;
      const Probe = (): React.JSX.Element => {
        const stack = useToastStack();
        api = stack;
        return <ToastStack toasts={stack.toasts} dismiss={stack.dismiss} />;
      };
      const c = mount(<Probe />);
      const read = (): HTMLElement[] => [...c.querySelectorAll(".app-toast")] as HTMLElement[];
      act(() => {
        api!.push("一", "warn");
        api!.push("二", "warn");
        api!.push("三", "warn");
        api!.push("四", "warn");
      });
      expect(read()).toHaveLength(3); // 帽：最老被挤掉
      expect(read()[0]?.textContent).toContain("二");
      act(() => {
        (read()[2]?.querySelector(".app-toast-close") as HTMLButtonElement).click();
      });
      expect(read()).toHaveLength(2);
      act(() => {
        vi.advanceTimersByTime(4000);
      });
      expect(read()).toHaveLength(0); // 4000ms 自隐
    } finally {
      vi.useRealTimers();
    }
  });

  it("App 接线钉：notify 带 variant 双写（持久 note 语义零变 + toast 加法层）；破坏性回执走 ok", () => {
    //（145 下弧③：notify 缝随三壳拆分外提 use-app-notify.ts——钉随源迁移，
    //  语义不变；ToastStack 挂载/useToastStack 消费仍钉 App 装配层。）
    const notifySrc = srcOf("use-app-notify.ts");
    expect(notifySrc).toContain("if (variant !== undefined) pushToast(text, variant);");
    const app = srcOf("components/App.tsx");
    expect(app).toMatch(/<ToastStack toasts=\{appToasts\} dismiss=\{dismissToast\} hintFor=\{nextStepFor\} \/>/);
    expect(app).toContain("useToastStack()");
    // 破坏性操作的完成确认（144 P3 §2）：清空/新对话与删除会话的回执显式 ok。
    expect(srcOf("use-session-panels.ts")).toMatch(/notify\(`（\$\{head\} —— 全新会话；\$\{tail\}）`, "ok"\)/);
    expect(srcOf("use-session-panels.ts")).toContain('notify("已删除会话", "ok")');
  });

  it("设置页共享面钉：同一 ToastStack 组件 + 同 class（.app-toast）；旧 .settings-toast 面退役", () => {
    expect(srcOf("components/SettingsPage.tsx")).toMatch(/<ToastStack toasts=\{toasts\} dismiss=\{dismissToast\} \/>/);
    expect(srcOf("components/SettingsPage.tsx")).toContain("useToastStack()");
    expect(srcOf("components/SettingsPage.tsx")).not.toContain("settings-toast");
  });

  it("CSS：.app-toasts 在 00-base（fixed 右下 + z-float + toast-in 一档）；40-settings 旧面清场", () => {
    const base = piece("00-base.css");
    expect(base).toMatch(/\.app-toasts \{\s*\n\s*position: fixed;/);
    expect(base).toMatch(/\.app-toast \{[\s\S]*?animation: toast-in var\(--dur-med\) var\(--ease\);/);
    expect(base).toMatch(/\.app-toast\[data-variant="warn"\] \{ color: var\(--warn\); \}/);
    expect(base).toMatch(/\.app-toast-hint \{ color: var\(--text-2\); font-size: var\(--fs-caption\); white-space: normal; \}/);
    expect(piece("40-settings.css")).not.toMatch(/\.settings-toast/);
  });
});

/** fake-timer 下驱动共享栈机制的测试替身已并入 ② 第二用例（Probe 常驻）。 */

// ---------------------------------------------------------------------------
// ③ 错误恢复路径
// ---------------------------------------------------------------------------
describe("144 P3 ③ — 错误恢复路径（报错文案后接「下一步」）", () => {
  it("nextStepFor：失败族指路（Key→设置；连接/网络→检查网络；其余失败→重试+设置）；拒绝类不给假指引", () => {
    expect(nextStepFor("图片发送失败：HTTP 401 unauthorized")).toContain("「设置」");
    expect(nextStepFor("submit 失败：fetch failed: network timeout")).toContain("检查网络");
    expect(nextStepFor("恢复会话失败：boom")).toContain("重试");
    expect(nextStepFor("命名失败：boom")).toContain("「设置」");
    expect(nextStepFor("运行中无法清空对话（任务进行中）")).toBeNull();
    expect(nextStepFor("已取消清空")).toBeNull();
  });

  it("probeFailHint：测试连接 fail verdict 按结构化 state 指路（ProviderDetail 槽位接线钉）", () => {
    expect(probeFailHint("auth")).toContain("Key");
    expect(probeFailHint("no-key")).toContain("密钥");
    expect(probeFailHint("no-endpoint")).toContain("端点");
    expect(probeFailHint("network")).toContain("网络");
    expect(probeFailHint("model")).toContain("模型");
    expect(probeFailHint("http")).toContain("重试");
    const pd = srcOf("components/ProviderDetail.tsx");
    expect(pd).toContain('{testResult.ok ? "" : `\\n下一步：${probeFailHint(testResult.state)}`}');
  });

  it("既有连接面的指路在场钉：gave-up 横幅带重连钮 + 双形态出路句；reconnecting 横幅带自动回放说明", () => {
    // 144 P4 §1：横幅族随 AppBanners.tsx 外提（DOM 逐字节随迁）——锚点随源。
    const app = srcOf("components/AppBanners.tsx");
    expect(app).toContain("重连后自动回放历史");
    expect(app).toMatch(/connection === "gave-up"[\s\S]*?client\.reconnect\(\)/);
    expect(app).toContain("重启应用即可");
    const cs = srcOf("components/ConnectScreen.tsx");
    expect(cs).toContain("刷新页面重连");
    expect(cs).toContain("重新打开会话");
  });
});

// ---------------------------------------------------------------------------
// ④ census 扩域：函数体字面量的 CJK 半角括注/半角逗号分号归零
// ---------------------------------------------------------------------------
const CJK = /[一-龥]/;

/** 模板字面量的静态段：剥 ${…}（[^{}]* 非嵌套面——嵌套花括号的插值留给
 *  人工豁免，P2 census 同款务实边界）。 */
const staticSegments = (template: string): string[] =>
  template.replace(/\$\{[^{}]*\}/g, "\x00").split("\x00");

/** 一行代码的静态字符串面：模板静态段 + 剥模板后的 "…"/'…' 字面量。
 *  （先取模板再剥模板，防插值内的引号被误配对——McpTab 的
 *  `"、"` 教训。） */
function literalsOf(line: string): string[] {
  const out: string[] = [];
  for (const m of line.matchAll(/`([^`\\]*)`/g)) {
    const t = m[1] ?? "";
    if (t !== "") out.push(...staticSegments(t));
  }
  const stripped = line.replace(/`[^`\\]*`/g, "");
  for (const m of stripped.matchAll(/"([^"\\]*)"|'([^'\\]*)'/g)) {
    const lit = m[1] ?? m[2] ?? "";
    if (lit !== "") out.push(lit);
  }
  return out;
}

describe("144 P3 ④ — census 扩域：全部函数体字面量（渲染内容面）CJK 半角括注/逗号分号归零", () => {
  it("census：src 全量 .ts/.tsx 非注释行的字符串字面量零违例（括注含 CJK 用半角壳 = 违例；CJK 邻接半角逗号/分号 = 违例）", () => {
    const files: string[] = [];
    const walk = (d: string): void => {
      for (const e of readdirSync(d)) {
        const p = join(d, e);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(tsx|ts)$/.test(e)) files.push(p);
      }
    };
    walk(join(import.meta.dirname, "..", "src"));
    let scanned = 0;
    const violations: string[] = [];
    for (const f of files) {
      const lines = readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").split(/\r?\n/);
      lines.forEach((l, i) => {
        if (/^\s*(\/\/|\*|\/\*)/.test(l)) return;
        for (const lit of literalsOf(l)) {
          if (!CJK.test(lit)) continue;
          scanned++;
          if (/\([^()]*[一-龥][^()]*\)/.test(lit) || /[一-龥][,;]|[,;][一-龥]/.test(lit)) {
            violations.push(`${f.replace(/^.*src\//, "")}:${i + 1}: ${lit.slice(0, 70)}`);
          }
        }
      });
    }
    expect(scanned).toBeGreaterThan(800); // 扫描面真实覆盖（P2 属性面 >200；扩域后全量）
    expect(violations).toEqual([]);
  });

  it("抽钉：扩域收口的关键文案在场（modeReceipt 全角形 / 预览空档 / 折叠行）", () => {
    expect(srcOf("components/app-consts.tsx")).toContain('"ask（每个工具执行前都会确认）"');
    expect(srcOf("components/app-consts.tsx")).toContain('"accept（默认：工作区内读写与只读命令放行，其余命令/网络/MCP 仍确认）"');
    expect(srcOf("components/app-consts.tsx")).toContain('"auto（全自动：全部放行，不再询问）"');
    expect(srcOf("components/app-consts.tsx")).toContain('"plan（只读探查：只放行读取与只读命令；完成方案后切回 accept/auto 执行）"');
    expect(srcOf("components/session-vocab.tsx")).toContain('if (text === "") return "（空会话）";');
    expect(srcOf("components/SimpleErrorCard.tsx")).toContain('"回复被截断了——内容太长，模型只写了一半。"');
    expect(srcOf("components/ToolCallCard.tsx")).toMatch(/展开（\$\{total\} 行）/);
  });
});
