// P5 T5.1 —— viewmodel 三投影器的表驱动单测（spec §5 契约）。
// 输入是 web 状态树的结构切片；断言全部确定性（纯函数、零 IO、零时钟）。
import { describe, expect, it } from "vitest";
import {
  projectSessionView,
  sessionRowTitleOf,
  SESSION_TITLE_FALLBACK,
  type SessionViewEntry,
  type SessionViewRowSlice,
  type SessionViewSession,
  type SessionViewStatusSlice,
} from "../src/viewmodel/session-view.js";
import {
  projectComposerView,
  composerModeLabel,
  cycleComposerMode,
  type ComposerModelSlice,
} from "../src/viewmodel/composer-view.js";
import { projectPetView, type PetViewSnapshot } from "../src/viewmodel/pet-view.js";

// ---------------------------------------------------------------------------
// projectSessionView —— 标题梯
// ---------------------------------------------------------------------------

const entry = (e: SessionViewEntry): SessionViewEntry => e;
const row = (r: Partial<SessionViewRowSlice> & { id: string }): SessionViewRowSlice => ({
  mtime: "2026-12-05T00:00:00.000Z",
  firstUser: "",
  ...r,
});

describe("projectSessionView · title ladder", () => {
  it.each<[string, Partial<SessionViewSession>, string]>([
    ["① 用户起的名（主视图）", { activeName: "重构弧", viewingMain: true }, "重构弧"],
    [
      "① 车道视图不吃主车道名（走 sessionName 梯）",
      {
        activeName: "重构弧",
        viewingMain: false,
        status: { sessionId: "", sessionName: "车道名", busy: false, live: { busyTools: [] } },
      },
      "车道名",
    ],
    [
      "② 协议 sessionName",
      {
        activeName: null,
        viewingMain: true,
        status: { sessionId: "", sessionName: "  服务端名  ", busy: false, live: { busyTools: [] } },
      },
      "服务端名",
    ],
    [
      "③ 列表行梯（行名优先）",
      {
        activeName: null,
        viewingMain: true,
        status: { sessionId: "s1", sessionName: null, busy: false, live: { busyTools: [] } },
        sessionRows: [row({ id: "s1", name: "行名" })],
      },
      "行名",
    ],
    [
      "③ 列表行梯（首行 16 字截断）",
      {
        activeName: null,
        viewingMain: true,
        status: { sessionId: "s1", sessionName: null, busy: false, live: { busyTools: [] } },
        sessionRows: [row({ id: "s1", firstUser: "一二三四五六七八九十一二三四五六七" })],
      },
      "一二三四五六七八九十一二三四五六…",
    ],
    [
      "④ 会话流首行（列表未就位）",
      {
        activeName: null,
        viewingMain: true,
        status: null,
        sessionRows: null,
        history: [entry({ kind: "assistant", text: "前言行" }), entry({ kind: "user", text: "第一行\n第二行" })],
      },
      "第一行",
    ],
    ["⑤ 兜底字", { activeName: null, viewingMain: true, history: [] }, SESSION_TITLE_FALLBACK],
  ])("%s", (_name, input, expected) => {
    const view = projectSessionView({
      ...input,
      status: input.status ?? null,
      history: input.history ?? [],
      activeName: input.activeName ?? null,
      sessionRows: input.sessionRows ?? null,
      viewingMain: input.viewingMain ?? true,
    });
    expect(view.title).toBe(expected);
  });

  it("pet 行走固定名（sessionRowTitleOf 的 pet 短路）", () => {
    expect(sessionRowTitleOf(row({ id: "pet-1", lane: "pet", name: "" }))).toBe("小精灵");
  });
});

// ---------------------------------------------------------------------------
// projectSessionView —— 徽标/工具/编辑路径/车道
// ---------------------------------------------------------------------------

describe("projectSessionView · derivations", () => {
  const status: SessionViewStatusSlice = {
    sessionId: "main-1",
    sessionName: null,
    busy: true,
    live: {
      busyTools: [
        { name: "read_file", summary: "a.ts" },
        { name: "edit", summary: "b.ts" },
        { name: "write_file", summary: "c.ts" },
        { name: "edit", summary: "b.ts" }, // 去重
      ],
    },
  };
  const history: readonly SessionViewEntry[] = [
    entry({ kind: "user", text: "q" }),
    entry({ kind: "tool", name: "read_file" }),
    entry({ kind: "tool", name: "edit" }),
    entry({ kind: "tool", name: "read_file" }), // 重复 read_file 仍是一件
    entry({ kind: "assistant", text: "a" }),
  ];

  it("runningEditPaths 只收 edit/write_file 且去重", () => {
    const view = projectSessionView({ status, history, activeName: null, sessionRows: null, viewingMain: true });
    expect([...view.runningEditPaths].sort()).toEqual(["b.ts", "c.ts"]);
    expect(view.toolsUsed).toBe(2);
  });

  it("busySessionIds：主 busy 会话 + busy 副车道；lanes 缺位 = undefined", () => {
    const withLanes = projectSessionView(
      { status, history, activeName: null, sessionRows: null, viewingMain: true },
      { "L-1": { busy: true, sessionId: "lane-sess" }, "L-2": { busy: false, sessionId: "idle-sess" } },
    );
    expect(withLanes.busySessionIds).toEqual(new Set(["main-1", "lane-sess"]));
    const oldServer = projectSessionView({ status, history, activeName: null, sessionRows: null, viewingMain: true }, undefined);
    expect(oldServer.busySessionIds).toBeUndefined();
  });

  it("heroLatest：mtime 最新非 pet 行；无行 = null", () => {
    const rows = [
      row({ id: "old", mtime: "2026-12-01T00:00:00.000Z" }),
      row({ id: "pet", lane: "pet", mtime: "2026-12-05T23:00:00.000Z" }), // 最新但 pet——跳过
      row({ id: "new", mtime: "2026-12-04T00:00:00.000Z" }),
    ];
    const view = projectSessionView({ status: null, history: [], activeName: null, sessionRows: rows, viewingMain: true });
    expect(view.heroLatest?.id).toBe("new");
    const none = projectSessionView({ status: null, history: [], activeName: null, sessionRows: null, viewingMain: true });
    expect(none.heroLatest).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// projectComposerView —— chips
// ---------------------------------------------------------------------------

describe("projectComposerView", () => {
  const model: ComposerModelSlice = {
    label: "glm-5.4",
    provider: "zhipu",
    effort: "high",
    choices: [{ provider: "zhipu", model: "glm-5.4", source: "registry" }],
  };

  it.each([
    ["workspace 显示 accept，循环下一档 ask", "workspace", "accept", "ask"],
    ["ask 原词显示，下一档 auto", "ask", "ask", "auto"],
    ["auto 原词显示，下一档 plan", "auto", "auto", "plan"],
    ["plan 原词显示，下一档回 workspace", "plan", "plan", "workspace"],
  ] as const)("%s", (_name, value, label, next) => {
    expect(composerModeLabel(value)).toBe(label);
    expect(cycleComposerMode(value)).toBe(next);
  });

  it("缺省档回落 workspace；模型块缺省回落 status.model", () => {
    const view = projectComposerView({ model });
    expect(view.mode.value).toBe("workspace");
    expect(view.mode.label).toBe("accept");
    expect(view.model?.label).toBe("glm-5.4");
    expect(view.model?.provider).toBe("zhipu");
    expect(view.model?.effort).toBe("high");
  });

  it("车道回落模型块优先于 status.model；无任何模型面 = null", () => {
    const laneModel: ComposerModelSlice = { label: "deepseek-v4", choices: [] };
    const view = projectComposerView({ model }, laneModel);
    expect(view.model?.label).toBe("deepseek-v4");
    const bare = projectComposerView({});
    expect(bare.model).toBeNull();
  });

  it("语言面透传；老 server 缺席 = undefined", () => {
    const withLang = projectComposerView({ language: { reply: "on", reasoning: "zh" } });
    expect(withLang.language).toEqual({ reply: "on", reasoning: "zh" });
    const without = projectComposerView({});
    expect(without.language).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// projectPetView —— 精灵稳态梯
// ---------------------------------------------------------------------------

describe("projectPetView · steady ladder", () => {
  const snap = (over: Partial<PetViewSnapshot>): PetViewSnapshot => ({
    busy: false,
    pendingPermission: null,
    live: { reasoning: "", answer: "", busyTools: [] },
    ...over,
  });

  it.each([
    ["idle：全空", snap({}), "idle"],
    ["answering：有正文", snap({ live: { reasoning: "", answer: "答", busyTools: [] } }), "answering"],
    ["thinking：reasoning 压过 answer", snap({ live: { reasoning: "思", answer: "答", busyTools: [] } }), "thinking"],
    ["working：在飞工具压过流文本", snap({ live: { reasoning: "思", answer: "答", busyTools: [{}] } }), "working"],
    ["waiting-user：停泊审批压倒一切", snap({ pendingPermission: { toolName: "t" }, live: { reasoning: "思", answer: "答", busyTools: [{}] } }), "waiting-user"],
  ])("%s", (_name, input, expected) => {
    const view = projectPetView(input);
    expect(view.steady).toBe(expected);
    expect(view.busy).toBe(input.busy);
    expect(view.pendingPermission).toBe(input.pendingPermission != null);
  });
});
