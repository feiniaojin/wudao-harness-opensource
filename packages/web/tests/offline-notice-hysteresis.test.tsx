// @vitest-environment jsdom
// 用户实报（2026-12-16）：「离线——正在等待服务恢复；草稿已保留」横幅在
// 输入框下方出现又消失反复闪烁。根因：SSE error 事件把 connection 同步
// 翻成 "reconnecting"（浏览器原生自动重连亚秒完成又翻回 "connected"），
// 而 UI 把横幅直接挂在该裸状态上——零迟滞。本钉测锁新契约：横幅是
// 「呈现门」（离线持续 ≥1.5s 才亮，恢复即时灭，再亮需重满 1.5s），连接态
// 本身（发送钮 disabled 等）保持传输层裸真——两律分离。
// 同律加固面：AppBanners 的 reconnecting 次级条同门；gave-up 琥珀带是
// 终态（不会自翻回），保持即时显示。
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { InputBox } from "../src/components/InputBox.js";
import { AppBanners } from "../src/components/AppBanners.js";
import { OFFLINE_NOTICE_DELAY_MS } from "../src/use-offline-notice.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// 本套件自备可重渲 harness（css-test-utils 的 mount 每次新容器，只拆最后
// 一个 root——prop 翻转测试需要同一 root 上的 rerender）。
let root: Root | null = null;
let container: HTMLElement | null = null;
const render = (el: ReactElement): HTMLElement => {
  if (root === null) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  }
  act(() => {
    root?.render(el);
  });
  return container as HTMLElement;
};

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container = null;
  document.body.innerHTML = "";
  vi.useRealTimers();
});

const INPUT_PROPS = {
  busy: false,
  mode: "workspace" as const,
  commands: [],
  onSubmit: vi.fn(),
  onInterrupt: vi.fn(),
  onShield: vi.fn(),
  onCycleMode: vi.fn(),
};

const noticeOf = (c: HTMLElement): string | null =>
  c.querySelector(".inputarea > .hint")?.textContent ?? null;

describe("离线横幅迟滞（用户实报 2026-12-16：瞬断闪烁）", () => {
  it("瞬断（800ms）不显示横幅——但发送钮按裸真即时 stand down", () => {
    vi.useFakeTimers();
    const c = render(<InputBox {...INPUT_PROPS} connected={true} />);
    act(() => {
      render(<InputBox {...INPUT_PROPS} connected={false} />);
    });
    // 传输面裸真：submit 门即时关（横幅去抖不泄漏进行为语义）。
    expect((c.querySelector("button.send") as HTMLButtonElement).disabled).toBe(true);
    act(() => {
      vi.advanceTimersByTime(800);
    });
    expect(c.querySelector(".inputarea > .hint")).toBeNull();
  });

  it("持续离线 ≥1.5s 显示横幅（逐字钉文案）", () => {
    vi.useFakeTimers();
    const c = render(<InputBox {...INPUT_PROPS} connected={false} />);
    act(() => {
      vi.advanceTimersByTime(OFFLINE_NOTICE_DELAY_MS - 1);
    });
    expect(c.querySelector(".inputarea > .hint")).toBeNull(); // 边界前一刻仍灭
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(noticeOf(c)).toBe("离线——正在等待服务恢复；草稿已保留");
  });

  it("恢复即时隐藏；300ms 内二次瞬断不再闪（显示门重启，非回弹）", () => {
    vi.useFakeTimers();
    const c = render(<InputBox {...INPUT_PROPS} connected={false} />);
    act(() => {
      vi.advanceTimersByTime(OFFLINE_NOTICE_DELAY_MS);
    });
    expect(noticeOf(c)).toContain("离线——");
    // 恢复：无去抖直接灭（不滞留过期恐慌）。
    act(() => {
      render(<InputBox {...INPUT_PROPS} connected={true} />);
    });
    expect(c.querySelector(".inputarea > .hint")).toBeNull();
    // 恢复后 300ms 起一次亚秒瞬断：门重新计时，绝不闪。
    act(() => {
      vi.advanceTimersByTime(300);
      render(<InputBox {...INPUT_PROPS} connected={false} />);
      vi.advanceTimersByTime(800);
      render(<InputBox {...INPUT_PROPS} connected={true} />);
      vi.advanceTimersByTime(2000);
    });
    expect(c.querySelector(".inputarea > .hint")).toBeNull();
  });

  it("gave-up 终态路径：持续离线穿过重连梯子，横幅早已亮（无新延迟）", () => {
    vi.useFakeTimers();
    const c = render(<InputBox {...INPUT_PROPS} connected={false} />);
    act(() => {
      vi.advanceTimersByTime(30_000); // 梯子全程远超 1.5s
    });
    expect(noticeOf(c)).toContain("离线——");
  });
});

describe("同律加固：AppBanners reconnecting 次级条（同门）；gave-up 琥珀带即时", () => {
  const BANNER_PROPS = {
    wizardGate: "done" as const,
    gateStatus: null,
    setWizardGate: vi.fn(),
    lastClose: { code: 1006 },
    reconnectAttempt: 1,
    client: { reconnect: vi.fn() } as never,
  };

  it("reconnecting 瞬断（800ms）不出次级条；持续 ≥1.5s 出（计数在场）", () => {
    vi.useFakeTimers();
    const c = render(<AppBanners {...BANNER_PROPS} connection="connected" />);
    act(() => {
      render(<AppBanners {...BANNER_PROPS} connection="reconnecting" />);
    });
    act(() => {
      vi.advanceTimersByTime(800);
    });
    expect(c.querySelector(".banner.quiet")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(OFFLINE_NOTICE_DELAY_MS - 800);
    });
    expect(c.querySelector(".banner.quiet")?.textContent).toContain("正在重连");
  });

  it("gave-up 琥珀带保持即时（终态不自翻回，无闪烁面；重连钮在场）", () => {
    vi.useFakeTimers();
    const c = render(<AppBanners {...BANNER_PROPS} connection="gave-up" />);
    expect(c.querySelector(".banner[role='alert']")).not.toBeNull(); // 零 advance
    expect(c.querySelector(".banner[role='alert'] button")).not.toBeNull();
  });
});
