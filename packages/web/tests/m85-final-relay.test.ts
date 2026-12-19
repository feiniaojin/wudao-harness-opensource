// M85-final（终审修复波）— relay 侧两断言面，先红后绿：
//   I-1 归档回执 → 主窗会话列表刷新信号：petNewSession 非 null 回执（真发生
//      了归档轮换）→ emit WUDAO_PET_SESSIONS_REFRESH_EVENT；null（空会话跳过）
//      /reject（旧服务端/网络失败）零信号——列表没变不重取。
//   I-3 工作区数据面：挂载时 recentWorkspaces op 取一次（≤5 条路径）进
//      PetFrame.recentWorkspaces；空表/reject → null（宠物工具栏回落手输面）。
//      modelChoices 的蒸馏/等值面在 pet-frame.test.ts（纯层），本文件钉
//      relay 车道把两者随状态帧发出的组合点。
import { describe, expect, it, vi } from "vitest";
import { mountPetRelay } from "../src/pet/relay.js";
import {
  WUDAO_PET_ASK_EVENT,
  WUDAO_PET_SESSIONS_REFRESH_EVENT,
  WUDAO_PET_STATE_EVENT,
  WUDAO_PET_TOAST_EVENT,
  WUDAO_PET_TOOLBAR_EVENT,
} from "../src/pet/pet-frame.js";
import type { AgentRootSwitchResult, DriverStatus, ImageAttachmentRefWire, ImageBlockWire, SubmitOutcome, UiSnapshot } from "../src/protocol.js";

// --- fake client（pet-relay/271 同范式；本文件要驱动 pet 车道 + recents 面） ----

interface FakeClient {
  subscribe: (cb: () => void) => () => void;
  getSnapshot: () => UiSnapshot;
  /** 2026-12-03 §3 — Pick 契约新增成员（说话帧转发）；假客户端从不推
   *  pet-spoke，挂上仅为满足类型契约（行为面在 pet-spoke.test.ts）。 */
  onPetSpoke: (cb: (text: string) => void) => () => void;
  submit: ReturnType<typeof vi.fn<(t: string) => Promise<SubmitOutcome>>>;
  /** pet-file-command v1 — Pick 契约新增成员（ask 带图：主窗代铸 ref）。 */
  answerPermission: ReturnType<typeof vi.fn<(allow: boolean, reason?: string, scope?: "session" | "always") => Promise<boolean>>>;
  petSubmit: ReturnType<typeof vi.fn<(t: string, imagePaths?: readonly string[]) => Promise<SubmitOutcome>>>;
  petAnswerPermission: ReturnType<typeof vi.fn<(allow: boolean, reason?: string, scope?: "session" | "always") => Promise<boolean>>>;
  petHistory: ReturnType<typeof vi.fn<() => Promise<readonly { q: string; a: string }[]>>>;
  petNewSession: ReturnType<typeof vi.fn<() => Promise<string | null>>>;
  petSetModel: ReturnType<typeof vi.fn<(provider: string, model?: string, effort?: string) => Promise<true>>>;
  petSetEffort: ReturnType<typeof vi.fn<(effort: string) => Promise<true>>>;
  petSetWorkspace: ReturnType<typeof vi.fn<(path: string) => Promise<AgentRootSwitchResult>>>;
  recentWorkspaces: ReturnType<typeof vi.fn<(add?: string) => Promise<{ workspaces: readonly { path: string; lastUsed: string }[] }>>>;
  __setPet: (p: UiSnapshot["pet"]) => void;
}

function fakeClient(recents?: () => Promise<{ workspaces: readonly { path: string; lastUsed: string }[] }>): FakeClient {
  const listeners = new Set<() => void>();
  let snap: UiSnapshot = {
    connection: "connected", reconnectAttempt: 0, lastClose: null, status: null, history: [], historyEpoch: 0,
  };
  const notify = (): void => { for (const cb of listeners) cb(); };
  return {
    subscribe: (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    getSnapshot: () => snap,
    onPetSpoke: (_cb) => () => {}, // 2026-12-03 §3 — Pick 契约（说话帧转发）；假客户端从不推 pet-spoke
    submit: vi.fn(async () => "started" as SubmitOutcome),
    answerPermission: vi.fn(async () => true),
    petSubmit: vi.fn(async () => "started" as SubmitOutcome),
    petAnswerPermission: vi.fn(async () => true),
    petHistory: vi.fn(async () => [] as readonly { q: string; a: string }[]),
    petNewSession: vi.fn(async (): Promise<string | null> => null),
    petSetModel: vi.fn(async (): Promise<true> => true),
    petSetEffort: vi.fn(async (): Promise<true> => true),
    petSetWorkspace: vi.fn(async (): Promise<AgentRootSwitchResult> => ({ applied: true, queued: false })),
    recentWorkspaces: vi.fn(recents ?? (async () => ({ workspaces: [] as readonly { path: string; lastUsed: string }[] }))),
    __setPet: (p) => { snap = { ...snap, pet: p }; notify(); },
  };
}

/** pet 车道的 idle 基座（model 块按需叠加——I-3 的 choices 蒸馏源）。 */
const petStatus = (over: Partial<DriverStatus> = {}): DriverStatus => ({
  live: { reasoning: "", answer: "", busyTools: [] },
  busy: false, queued: [], boardProgress: null, ctxTokens: null, mode: "auto", cachePercent: null,
  bg: { active: 0, spawned: 0 }, pendingPermission: null, planBoard: null, sessionId: "pet", sidecar: null,
  ...over,
});

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** 捕获工具栏 handler 的装配范式（271 mountWithToolbar 同款）。 */
const mountWithToolbar = (client: FakeClient, emit = vi.fn(async (): Promise<boolean> => true)) => {
  let toolbar: ((p: unknown) => void) | undefined;
  const listen = vi.fn(async (e: string, h: (p: unknown) => void) => { if (e === WUDAO_PET_TOOLBAR_EVENT) toolbar = h; return () => {}; });
  const un = mountPetRelay(client, { emit, listen, now: () => 0 });
  return { fire: (p: unknown) => toolbar!(p), un, emit };
};

describe("M85-final I-1 归档回执 → 会话列表刷新信号（relay 第五个 epoch 触发者）", () => {
  it("(a) petNewSession 非 null 回执 → emit WUDAO_PET_SESSIONS_REFRESH_EVENT（载荷带归档 id）", async () => {
    const client = fakeClient();
    client.petNewSession.mockResolvedValueOnce("pet-20261109-0001");
    client.__setPet(petStatus()); // 车道 live（事件时点判定）
    const { fire, emit } = mountWithToolbar(client);
    fire({ kind: "new-session" });
    await flush(); await flush();
    expect(client.petNewSession).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith(WUDAO_PET_SESSIONS_REFRESH_EVENT, { archivedId: "pet-20261109-0001" });
  });

  it("(b) null 回执（空会话跳过归档）→ 零刷新信号（列表没变）", async () => {
    const client = fakeClient();
    client.petNewSession.mockResolvedValueOnce(null);
    client.__setPet(petStatus());
    const { fire, emit } = mountWithToolbar(client);
    fire({ kind: "new-session" });
    await flush(); await flush();
    expect(client.petNewSession).toHaveBeenCalledTimes(1);
    expect(emit).not.toHaveBeenCalledWith(WUDAO_PET_SESSIONS_REFRESH_EVENT, expect.anything());
  });

  it("(c) reject（旧服务端 unsupported/网络失败）→ 零信号零炸（吞掉即通过）", async () => {
    const client = fakeClient();
    client.petNewSession.mockRejectedValueOnce(new Error("pet ops not supported by this driver"));
    client.__setPet(petStatus());
    const { fire, emit } = mountWithToolbar(client);
    fire({ kind: "new-session" });
    await flush(); await flush();
    expect(client.petNewSession).toHaveBeenCalledTimes(1);
    expect(emit).not.toHaveBeenCalledWith(WUDAO_PET_SESSIONS_REFRESH_EVENT, expect.anything());
  });
});

describe("M85-final I-3 工作区数据面（挂载取一次 recentWorkspaces 进帧）", () => {
  /** 装配范式：mount 时无 status（fetch 先落定、零 emit），再 __setPet 触发
   *  唯一一次 leading emit——帧内同时可见 recents 与 choices（组合点）。 */
  const mountThenSetPet = async (client: FakeClient, p: UiSnapshot["pet"]) => {
    const emit = vi.fn(async (_e: string, _p: unknown): Promise<boolean> => true);
    mountPetRelay(client, { emit, listen: vi.fn(async () => null), now: () => 0 });
    await flush(); // recents fetch 落定（pushSnapshot：无 status 零发）
    client.__setPet(p);
    return emit;
  };

  it("(d) recents 两条 + model.choices 矩阵 → 单帧携带 recentWorkspaces 路径与 modelChoices 对", async () => {
    const client = fakeClient(async () => ({
      workspaces: [
        { path: "/Users/x/work/proj-a", lastUsed: "2026-11-09T00:00:00Z" },
        { path: "/Users/x/work/proj-b", lastUsed: "2026-11-08T00:00:00Z" },
      ],
    }));
    const emit = await mountThenSetPet(client, petStatus({
      model: { label: "glm-5.3", provider: "glm", choices: [
        { provider: "glm", model: "glm-5.3", source: "builtin" },
        { provider: "deepseek", model: "deepseek-v4", source: "builtin" },
      ] },
    }));
    expect(emit).toHaveBeenCalledTimes(1);
    const frame = emit.mock.calls[0]![1] as { recentWorkspaces: unknown; modelChoices: unknown };
    expect(emit.mock.calls[0]![0]).toBe(WUDAO_PET_STATE_EVENT);
    expect(frame.recentWorkspaces).toEqual(["/Users/x/work/proj-a", "/Users/x/work/proj-b"]);
    expect(frame.modelChoices).toEqual([
      { provider: "glm", model: "glm-5.3" },
      { provider: "deepseek", model: "deepseek-v4" },
    ]);
  });

  it("(e) recents 空 → 帧字段 null（宠物工具栏回落手输面）", async () => {
    const client = fakeClient(async () => ({ workspaces: [] }));
    const emit = await mountThenSetPet(client, petStatus());
    const frame = emit.mock.calls[0]![1] as { recentWorkspaces: unknown };
    expect(frame.recentWorkspaces).toBeNull();
  });

  it("(f) recents op reject → null 保持（手输面；不炸不重试）", async () => {
    const client = fakeClient(async () => { throw new Error("boom"); });
    const emit = await mountThenSetPet(client, petStatus());
    const frame = emit.mock.calls[0]![1] as { recentWorkspaces: unknown };
    expect(frame.recentWorkspaces).toBeNull();
  });

  it("(g) 超 5 条 → 截 5（chip 菜单同界——220px 宠物窗的紧凑面）", async () => {
    const client = fakeClient(async () => ({
      workspaces: Array.from({ length: 7 }, (_, i) => ({ path: `/w/p${i}`, lastUsed: "2026-11-09T00:00:00Z" })),
    }));
    const emit = await mountThenSetPet(client, petStatus());
    const frame = emit.mock.calls[0]![1] as { recentWorkspaces: unknown };
    expect(frame.recentWorkspaces).toEqual(["/w/p0", "/w/p1", "/w/p2", "/w/p3", "/w/p4"]);
  });

  it("(h) 无 model 块/空矩阵 → modelChoices null（手输回落——缺席的诚实降级）", async () => {
    const client = fakeClient();
    const emit = await mountThenSetPet(client, petStatus({ model: { label: "glm-5.3", choices: [] } }));
    const frame = emit.mock.calls[0]![1] as { modelChoices: unknown };
    expect(frame.modelChoices).toBeNull();
  });
});

// --- pet-file-command v1.2 — ask 带图：路径直达 petSubmit.imagePaths ------------
// 拖图给小精灵：图片在拖入时已复制进 inbox（chip 只持路径），Bubble 的 ask
// 事件带 {path, mediaType}；relay 直接 petSubmit(text, paths)——客户端零
// base64，字节由服务器从盘读铸图块。提交失败（准入拒/超限/WS 断）→ toast
// 逐字回宠物窗。斜杠早拦仍作用于 ask.text（零 RTT：路径根本不出窗）。
// 无 images/空数组/车道缺席 → ω99-237 既有行为逐字节。
describe("pet-file-command v1.2 ask 带 images（relay：路径直达 petSubmit.imagePaths）", () => {
  /** 装配范式（mountWithToolbar 同款）：捕获 ask handler；车道 live 由用例
   *  自行 __setPet（事件时点判定）。 */
  const mountWithAsk = (client: FakeClient, emit = vi.fn(async (): Promise<boolean> => true)) => {
    let ask: ((p: unknown) => void) | undefined;
    const listen = vi.fn(async (e: string, h: (p: unknown) => void) => { if (e === WUDAO_PET_ASK_EVENT) ask = h; return () => {}; });
    const un = mountPetRelay(client, { emit, listen, now: () => 0 });
    return { fire: (p: unknown) => ask!(p), un, emit };
  };

  it("(i) 带 images：petSubmit(text, paths)；成功零 toast", async () => {
    const client = fakeClient();
    client.__setPet(petStatus()); // 车道 live（事件时点判定）
    const { fire, emit } = mountWithAsk(client);
    fire({ text: "看图", images: [{ path: ".wudao/attachments/inbox/1000-a.png", mediaType: "image/png" }] });
    await flush();
    expect(client.petSubmit).toHaveBeenCalledTimes(1);
    expect(client.petSubmit).toHaveBeenCalledWith("看图", [".wudao/attachments/inbox/1000-a.png"]);
    expect(emit).not.toHaveBeenCalledWith(WUDAO_PET_TOAST_EVENT, expect.anything());
  });

  it("(j) 提交失败（准入拒/WS 断）→ toast 逐字回宠物窗", async () => {
    const client = fakeClient();
    client.petSubmit.mockRejectedValueOnce(new Error("attachment limit"));
    client.__setPet(petStatus());
    const { fire, emit } = mountWithAsk(client);
    fire({ text: "看图", images: [{ path: ".wudao/attachments/inbox/1000-a.png", mediaType: "image/png" }] });
    await flush(); await flush();
    expect(emit).toHaveBeenCalledWith(WUDAO_PET_TOAST_EVENT, { text: "图片没送出去（超限或断线）——重试一次" });
  });

  it("(k) images 空数组 → 原路 petSubmit(text)（行为逐字节）", async () => {
    const client = fakeClient();
    client.__setPet(petStatus());
    const { fire } = mountWithAsk(client);
    fire({ text: "看图", images: [] });
    await flush();
    expect(client.petSubmit).toHaveBeenCalledTimes(1);
    expect(client.petSubmit).toHaveBeenCalledWith("看图");
  });

  // 用户裁定 12-19（两种会话）钉随迁：车道缺席的降级不再改投主 submit（旧
  // 「降级旧路 submit(text)」退役——那会把精灵提问注进主会话）；拒答 + toast。
  it("(l) 车道缺席（旧服务端/锁被占）+ images → 主 submit 零调 + 车道不可用 toast", async () => {
    const client = fakeClient();
    const { fire, emit } = mountWithAsk(client); // 无 __setPet → petLaneLive false
    fire({ text: "看图", images: [{ path: ".wudao/attachments/inbox/1000-a.png", mediaType: "image/png" }] });
    await flush();
    expect(client.petSubmit).not.toHaveBeenCalled();
    expect(client.submit).not.toHaveBeenCalled();
    expect(emit).toHaveBeenCalledWith(WUDAO_PET_TOAST_EVENT, { text: "小精灵车道不可用——这条没有送出；重启应用可恢复小精灵会话" });
  });

  it("(m) 斜杠带图 → 斜杠早拦仍作用于 ask.text（零 RTT：路径根本不出窗），toast 斜杠文案", async () => {
    const client = fakeClient();
    client.__setPet(petStatus());
    const { fire, emit } = mountWithAsk(client);
    fire({ text: "/model", images: [{ path: ".wudao/attachments/inbox/1000-a.png", mediaType: "image/png" }] });
    await flush(); await flush();
    expect(client.petSubmit).not.toHaveBeenCalled();
    expect(emit).toHaveBeenCalledWith(WUDAO_PET_TOAST_EVENT, { text: "精灵窗口不支持斜杠命令——直接提问，或到主窗口输入命令" });
  });

  it("(n) 无 images 键 → 原路 petSubmit(trim 后 text)（ω99-237 逐字节回归）", async () => {
    const client = fakeClient();
    client.__setPet(petStatus());
    const { fire } = mountWithAsk(client);
    fire({ text: "  你好 悟道  " });
    await flush();
    expect(client.petSubmit).toHaveBeenCalledTimes(1);
    expect(client.petSubmit).toHaveBeenCalledWith("你好 悟道");
  });
});
