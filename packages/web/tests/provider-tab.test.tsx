// @vitest-environment jsdom
// settings-split T1 — the ProviderTab (extracted from SettingsPage's 常规
// tab): the provider ROW list (2026-12-01 §1 定高一行: kind badge
// 本地·免Key/云端·已配/云端·缺Key, cardModels' choices+default merge; 弧 G ④
// 后尾列只留模型计数——「✓ 当前」徽标随使用决策控件退役), the envKey hint moved in from
// page level (renders ABOVE the first section), the key flow (settingsSaveKey
// op on the wire → reply → input cleared + receipt + refresh), the effort
// chips (click = /effort lane), and the Ctrl+S set-as-default lane
// (settingsSet model.defaultEffort). Direct mount — no SettingsPage shell,
// settings arrives as a prop (the page-level fetch is T4's concern).
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { WudaoClient } from "../src/protocol.js";
import type { DriverStatus, SettingsStatus } from "../src/protocol.js";
import { cardModels, ProviderTab } from "../src/components/ProviderTab.js";
import { authOk, fakeServer } from "./mock-ws.js";
import type { FakeServer } from "./mock-ws.js";
// 2026-12-01 §1 — the row list's layout is a DECLARED CSS fact; jsdom does not
// compute geometry, so the sheet is mounted for CSSOM `decl()` pins.
import "../src/styles.css";
import "../src/tokens.css";
import { decl } from "./css-test-utils.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const mount = (el: React.ReactElement): HTMLElement => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(el);
  });
  return container;
};

function type(el: HTMLInputElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
  setter?.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  document.body.innerHTML = "";
});

// The tab-panel a11y fixture's STATUS, trimmed to two cards: deepseek (ready,
// env key) + glm (missing key) — enough matrix to pin the merge and the badge.
const STATUS: SettingsStatus = {
  providers: [
    { provider: "deepseek", label: "deepseek", status: "ready", keySource: "env", endpoint: "https://api.deepseek.com", defaultModel: "deepseek-v4-flash", custom: false, models: []},
    { provider: "glm", label: "glm", status: "missing-key", keySource: null, endpoint: "https://open.bigmodel.cn/api/paas/v4", defaultModel: "glm-4.6", custom: false, models: []},
  ],
  credentials: { path: "/home/u/.wudao/.credentials.yaml", keyCount: 1 },
  settings: { memoryEnabled: true, uiDefaultMode: "advanced", wizardCompletedVersion: 1, uiTheme: null, uiAccent: null },
  current: { provider: "deepseek", model: "deepseek-v4-flash", effort: "high" },
  envKey: false,
  readiness: true,
  efforts: ["low", "medium", "high", "max", "none"],
};

// The LIVE driver identity: glm is what the session actually runs (L5 — it
// wins over settingsStatus.current.provider=deepseek for the default badge),
// and its model matrix carries choices for BOTH providers.
const DRIVER: DriverStatus = {
  live: { reasoning: "", answer: "", busyTools: [] },
  busy: false,
  queued: [],
  boardProgress: null,
  ctxTokens: null,
  mode: "workspace",
  cachePercent: null,
  bg: { active: 0, spawned: 0 },
  pendingPermission: null,
  planBoard: null,
  sessionId: "wudao-t",
  sidecar: null,
  model: {
    label: "glm-5",
    provider: "glm",
    choices: [
      { provider: "deepseek", model: "deepseek-v4-flash", source: "profile" },
      { provider: "deepseek", model: "deepseek-v4-pro", source: "profile" },
      { provider: "glm", model: "glm-5", source: "profile" },
    ],
  },
};

interface Harness {
  container: HTMLElement;
  client: WudaoClient;
  server: FakeServer;
  notify: ReturnType<typeof vi.fn>;
  refresh: ReturnType<typeof vi.fn>;
}

function connectedClient(server: FakeServer): WudaoClient {
  const client = new WudaoClient({ url: "ws://127.0.0.1:1", token: "t", wsFactory: () => server.spawn(), reconnect: false });
  act(() => {
    client.connect();
    server.socket.serverOpen();
  });
  act(() => {
    authOk(server.socket);
  });
  return client;
}

function mountedTab(settings: SettingsStatus | null = STATUS, status: DriverStatus | null = null): Harness {
  const server = fakeServer();
  const client = connectedClient(server);
  const notify = vi.fn();
  const refresh = vi.fn();
  const container = mount(<ProviderTab client={client} settings={settings} status={status} notify={notify} refresh={refresh} />);
  return { container, client, server, notify, refresh };
}

function opsOf(server: FakeServer): { id: number; op: Record<string, unknown> }[] {
  return server.clientFrames().filter((f): f is { id: number; op: Record<string, unknown> } =>
    typeof f === "object" && f !== null && "op" in (f as Record<string, unknown>),
  ) as { id: number; op: Record<string, unknown> }[];
}

const replyTo = async (server: FakeServer, opName: string, ok: unknown): Promise<void> => {
  await act(async () => {
    const op = [...opsOf(server)].reverse().find((o) => o.op.op === opName);
    server.socket.serverSend({ t: "result", id: op?.id, ok });
  });
};

const card = (c: HTMLElement, provider: string): HTMLElement => {
  const el = [...c.querySelectorAll(".provider-row")].find((n) => n.querySelector(".row-name")?.textContent?.includes(provider) === true);
  if (el === undefined) throw new Error(`card ${provider} missing`);
  return el as HTMLElement;
};

const btnByText = (scope: HTMLElement, text: string): HTMLButtonElement => {
  const b = [...scope.querySelectorAll("button")].find((x) => x.textContent === text);
  if (b === undefined) throw new Error(`button "${text}" missing`);
  return b as HTMLButtonElement;
};

/** Non-throwing twin: a NEGATIVE assertion ("this button is absent") needs to
 *  read undefined, not throw. */
const btnByTextLenient = (scope: HTMLElement, text: string): HTMLButtonElement | undefined =>
  [...scope.querySelectorAll("button")].find((x) => x.textContent === text) as HTMLButtonElement | undefined;

describe("the provider-row matrix", () => {
  it("renders the kind badge — with ZERO editing surface (iter3) and NO 当前 mark on any row (弧 G ④)", () => {
    const h = mountedTab(STATUS, DRIVER);
    // The §1.2 kind badge (云端·已配 / 云端·缺Key) + the dot title carry the
    // honesty the old status word + key badge did.
    expect(card(h.container, "deepseek").querySelector(".row-kind")?.textContent).toContain("已配");
    expect(card(h.container, "glm").querySelector(".row-kind")?.textContent).toContain("缺Key");
    expect(card(h.container, "glm").getAttribute("data-status")).toBe("missing-key");
    // Strict master-detail: no key input, no inline buttons, no chips on ANY
    // row — all of that lives in the selected card's detail.
    expect(card(h.container, "deepseek").querySelector("input")).toBeNull();
    expect(card(h.container, "glm").querySelectorAll("button.model-chip").length).toBe(0);
    // 弧 G ④（用户裁定「不管是当前还是使用都不应在 provider 页面」）：尾列
    // 的「✓ 当前」徽标退役——L5 live 身份（status.model.provider=glm）在场
    // 也不再有行戴当前标记。
    expect(h.container.querySelectorAll(".row-current").length).toBe(0);
    expect(card(h.container, "glm").querySelector(".row-current")).toBeNull();
    expect(card(h.container, "deepseek").querySelector(".row-current")).toBeNull();
    // The 应用 actuator is gone from the list (§2.5 moved it into the detail).
    expect(card(h.container, "deepseek").querySelector("button")).toBeNull();
  });

  it("the model TABLE is the detail's only per-model surface — the chips row AND the per-row 使用 are gone (弧 G ④)", async () => {
    const h = mountedTab(STATUS, DRIVER);
    // 0.3.38: nothing is selected on load — open deepseek's detail modal.
    await selectCard(h, "deepseek");
    // its registry row list is EMPTY (the fixture) — the cardModels merge no
    // longer paints a SECOND copy of the table as chips.
    expect(detailPanel(h.container).querySelectorAll(".model-chip").length).toBe(0);
    expect(detailPanel(h.container).querySelectorAll("button.model-use").length).toBe(0);
    // my-gateway carries one registry row → 弧 G ④：使用决策控件退场——即便
    // 会话跑在 glm（跨供应商切换的旧场景），行上也没有任何「使用」钮。
    const reg = mountedTab(REGISTRY, DRIVER);
    await selectCard(reg, "my-gateway");
    expect(detailPanel(reg.container).querySelectorAll("button.model-use").length).toBe(0);
    expect(
      [...detailPanel(reg.container).querySelectorAll(".model-row")].some((r) =>
        [...r.querySelectorAll("button")].some((b) => b.textContent === "使用"),
      ),
    ).toBe(false);
  });
});

describe("the envKey hint (moved in from page level, spec §2)", () => {
  it("renders above the first section when settings.envKey === true; absent otherwise", () => {
    const on = mountedTab({ ...STATUS, envKey: true });
    const hint = [...on.container.querySelectorAll(".hint")].find((n) =>
      (n.textContent ?? "").includes("检测到环境变量 Key（WUDAO_API_KEY）"),
    );
    expect(hint?.textContent).toBe(
      "检测到环境变量 Key（WUDAO_API_KEY）——环境变量优先于凭据文件；保存到文件的 Key 只在没有环境变量时生效",
    );
    // ABOVE the first section — the hint comes before anything else in the tab.
    const firstSection = on.container.querySelector(".settings-section") as HTMLElement;
    expect(firstSection).not.toBeNull();
    expect(hint !== undefined && (hint.compareDocumentPosition(firstSection) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
    // And the byte-identical copy stays out when envKey is false.
    const off = mountedTab(STATUS);
    expect(off.container.textContent).not.toContain("检测到环境变量 Key");
  });
});

describe("key management", () => {
  it("保存 commits a pasted key from the DETAIL through the SINGLE save (the keyrow's own 保存 button is gone); the reply clears the input, receipts through notify, and refreshes", async () => {
    const h = mountedTab();
    // 0.3.38: nothing auto-selects — open deepseek's detail modal first; the
    // detail owns the key input (iter3). 2026-12-01 §2: the form is always on.
    await selectCard(h, "deepseek");
    const input = detailPanel(h.container).querySelector("input.key-input") as HTMLInputElement;
    await act(async () => {
      type(input, "sk-paste-me");
    });
    await act(async () => {
      btnByText(detailPanel(h.container), "保存").click();
    });
    const op = opsOf(h.server).find((o) => o.op.op === "settingsSaveKey");
    expect(op?.op).toMatchObject({ provider: "deepseek", key: "sk-paste-me" });
    // The same click also carried the registry config lane.
    const cfgOp = opsOf(h.server).find((o) => o.op.op === "settingsSaveProvider");
    expect(cfgOp?.op).toMatchObject({ id: "deepseek" });
    await replyTo(h.server, "settingsSaveKey", { provider: "deepseek", saved: true, keyCount: 2 });
    await replyTo(h.server, "settingsSaveProvider", { ok: true, provider: "deepseek" });
    // 用户 2026-11-22（OSS PR#4 移植）：保存即验证——写盘回执之后紧接一次
    // 探活，回执合并成一条。
    await replyTo(h.server, "settingsTestConnection", { ok: true, state: "ok", message: "连接成功" });
    // 2026-12-01 §2: the form stays open, but the paste box is emptied on
    // success (nothing retains the key client-side).
    expect((detailPanel(h.container).querySelector("input.key-input") as HTMLInputElement).value).toBe("");
    expect(h.notify).toHaveBeenCalledWith("已保存 deepseek 的 Key（凭据文件现有 2 个）· 连接验证通过"); /* 144 P1 */
    expect(h.refresh).toHaveBeenCalled();
  });
});

// 0.3.26 ①: the 默认模型 / 推理档 strip's effort-chip click / Ctrl+S lanes
// were deleted with the row (and this once-empty describe with them — an
// empty suite fails the whole file under vitest's no-test check). The click
// lane stays pinned on the composer side (effort-selector suite — a pick
// rides the /effort submit); the default-persist capability lives on in the
// 偏好 tab (preferences-tab suite pins settingsSet model.defaultEffort). The
// Ctrl+S GESTURE itself is gone — no orphaned setting: three entry points
// remain (composer EffortSelector / 偏好 tab / the /effort command).

// ---------------------------------------------------------------------------
// provider-management T4 (spec §6) — the master-detail rework: cross-field
// search over a registry-scale matrix, per-card selection (aria-current) with
// the detail panel (baseUrl / the model table with contextLength / the
// /models pull's diff-append / save payloads / custom-only delete), the
// inline add form, and the fail-visible invalid rows.
// ---------------------------------------------------------------------------

// A registry-shaped fixture: one builtin, one custom (with a catalog row
// carrying a contextLength), one INVALID registry row (fail-visible).
const REGISTRY: SettingsStatus = {
  providers: [
    { provider: "deepseek", label: "deepseek", status: "ready", keySource: "env", endpoint: "https://api.deepseek.com", defaultModel: "deepseek-v4-flash", custom: false, models: [] },
    {
      provider: "my-gateway", label: "My Gateway", status: "ready", keySource: "credentials", endpoint: "https://gw.example.com/v1",
      defaultModel: "m-x", baseUrl: "https://gw.example.com/v1", custom: true, defaultContextLength: 131072, reasoningFormat: "deepseek",
      models: [{ name: "m-x", contextLength: 64000 }],
    },
    { provider: "bad-gw", label: "bad-gw", status: "missing-key", keySource: null, endpoint: null, defaultModel: "", custom: true, models: [], invalidReason: "baseUrl \"not-a-url\" is not a valid URL" },
  ],
  credentials: { path: "/home/u/.wudao/.credentials.yaml", keyCount: 2 },
  settings: { memoryEnabled: true, uiDefaultMode: "advanced", wizardCompletedVersion: 1, uiTheme: null, uiAccent: null },
  current: { provider: "deepseek", model: "deepseek-v4-flash", effort: "high" },
  envKey: false,
  readiness: true,
  efforts: ["low", "medium", "high", "max", "none"],
};

/** The R1 scale fixture: the STATUS base (2 builtins) + 100 registry customs
 *  (gw-000…gw-099), each with a baseUrl and a model row (gw-042's carries a
 *  distinctive name so a model-name search can surface exactly its provider). */
function bigFixture(): SettingsStatus {
  const customs: SettingsStatus["providers"][number][] = [];
  for (let i = 0; i < 100; i++) {
    const n = String(i).padStart(3, "0");
    customs.push({
      provider: `gw-${n}`,
      label: `Gateway ${n}`,
      status: "ready",
      keySource: null,
      endpoint: `https://gw${i}.example.com/v1`,
      defaultModel: `m-${n}`,
      baseUrl: `https://gw${i}.example.com/v1`,
      custom: true,
      models: i === 42 ? [{ name: "Nebula-42", contextLength: 1000000 }] : [{ name: `m-${n}` }],
    });
  }
  return { ...STATUS, providers: [...STATUS.providers, ...customs] };
}

const detailPanel = (c: HTMLElement): HTMLElement => {
  const el = c.querySelector(".provider-detail");
  if (!(el instanceof HTMLElement)) throw new Error("detail panel missing");
  return el;
};

/** The master row BY ID (the label may differ from the id for customs —
 *  card() matches label text only). */
const rowOf = (c: HTMLElement, provider: string): HTMLElement => {
  const el = c.querySelector(`.provider-row[data-provider="${provider}"]`);
  if (!(el instanceof HTMLElement)) throw new Error(`card ${provider} missing`);
  return el;
};

const selectCard = async (h: Harness, provider: string): Promise<void> => {
  await act(async () => {
    rowOf(h.container, provider).click();
  });
};

/** 2026-12-01 §2 (single form): the modal opens AS the form — no read/edit
 *  toggle. Kept as a named no-op so the call sites that used to "enter edit"
 *  read clearly. */
const enterDetailEdit = async (_h: Harness): Promise<void> => {
  /* the form never needed a door */
};

const findBtn = (scope: HTMLElement, text: string): HTMLButtonElement | undefined =>
  ([...scope.querySelectorAll("button")].find((x) => x.textContent === text)) as HTMLButtonElement | undefined;

describe("provider management T4 — master-detail selection", () => {
  it("0.3.38: load renders the LIST only (no auto-select, no modal); a card click opens the pvd dialog with that provider's detail and moves aria-current", async () => {
    const h = mountedTab(REGISTRY);
    // 用户 (2026-08-31): 拉到最下面点编辑,详情却躲在页面顶上 —— 现在点开就是
    // 居中弹窗。载入时只有列表:无 aria-current、无 .provider-detail、无弹窗
    // (自动选中+弹窗会把老问题倒过来:一进页就挡住选择器)。
    expect(rowOf(h.container, "deepseek").getAttribute("aria-current")).toBeNull();
    expect(h.container.querySelector(".provider-detail")).toBeNull();
    expect(h.container.querySelector(".pvd")).toBeNull();
    await selectCard(h, "my-gateway");
    // The card click opened the dialog (role=dialog, the modal-card family).
    const dlg = h.container.querySelector(".modal-card.pvd") as HTMLElement;
    expect(dlg.getAttribute("role")).toBe("dialog");
    expect(dlg.getAttribute("aria-modal")).toBe("true");
    expect(dlg.getAttribute("aria-label")).toBe("供应商 My Gateway");
    expect(rowOf(h.container, "my-gateway").getAttribute("aria-current")).toBe("true");
    expect(detailPanel(h.container).textContent).toContain("my-gateway");
    expect(detailPanel(h.container).textContent).toContain("My Gateway");
    // The builtin/custom fact rides the detail head.
    expect(detailPanel(h.container).textContent).toContain("自定义");
    // Switching targets: another card click swaps the dialog's detail (the
    // vanishing-card guard closes it, the next click reopens on the new id).
    await act(async () => {
      btnByText(h.container.querySelector(".modal-card.pvd") as HTMLElement, "✕")!.click();
    });
    expect(h.container.querySelector(".pvd")).toBeNull();
    expect(rowOf(h.container, "my-gateway").getAttribute("aria-current")).toBe("true"); // the mark survives close
    await selectCard(h, "deepseek");
    expect(rowOf(h.container, "deepseek").getAttribute("aria-current")).toBe("true");
    expect(rowOf(h.container, "my-gateway").getAttribute("aria-current")).toBeNull();
    expect(detailPanel(h.container).textContent).toContain("deepseek");
  });

  it("the detail renders the custom's registered baseUrl as an editable field; a builtin's base URL is editable too (single form)", async () => {
    const h = mountedTab(REGISTRY);
    await selectCard(h, "my-gateway");
    const custom = detailPanel(h.container).querySelector("input.detail-baseurl") as HTMLInputElement;
    expect(custom.value).toBe("https://gw.example.com/v1");
    // 2026-12-01 §2: NO read mode — a builtin's baseUrl is an editable field
    // too (seeded from its RAW overlay, so an un-overlaid builtin's input is
    // empty rather than pinning the compiled URL). The old "read-only" pin is
    // inverted: the input exists.
    await selectCard(h, "deepseek");
    expect(detailPanel(h.container).querySelector("input.detail-baseurl")).not.toBeNull();
  });
});

// 2026-12-01 §1/§2.5 — the list is a PICKER: the old per-card 「应用」
// actuator retired into the detail (Task 11), then the detail's own switch
// button retired too in 弧 G ④（追加裁定）——no switch decision lives on the
// provider page at all. What stays true at the LIST level: a row has no
// button, and a whole-row click opens the detail rather than switching.
describe("provider management §1 — the row is a picker, not an actuator", () => {
  it("no row carries an 应用 button; the whole-row click opens the detail modal", async () => {
    const h = mountedTab(STATUS, DRIVER);
    for (const provider of ["deepseek", "glm"]) {
      expect(btnByTextLenient(rowOf(h.container, provider), "应用")).toBeUndefined();
    }
    await act(async () => {
      rowOf(h.container, "deepseek").click();
    });
    // The click SELECTS + OPENS the detail (an edit surface), never a switch.
    expect(rowOf(h.container, "deepseek").getAttribute("aria-current")).toBe("true");
    expect(detailPanel(h.container).textContent).toContain("deepseek");
    expect(opsOf(h.server).find((o) => o.op.op === "submit")).toBeUndefined();
  });
});

describe("provider management T4 — registry-scale search (R1)", () => {
  it("filters 101 cards across id/label/baseUrl (case-insensitive) and empties to a no-match hint", async () => {
    const h = mountedTab(bigFixture());
    expect(h.container.querySelectorAll(".provider-row").length).toBe(102);
    const search = h.container.querySelector("input.provider-search") as HTMLInputElement;
    await act(async () => {
      type(search, "gw-042");
    });
    expect(h.container.querySelectorAll(".provider-row").length).toBe(1);
    await act(async () => {
      type(search, "gateway 007");
    });
    expect(h.container.querySelectorAll(".provider-row").length).toBe(1);
    await act(async () => {
      type(search, "gw7.example.com");
    });
    expect(h.container.querySelectorAll(".provider-row").length).toBe(1);
    await act(async () => {
      type(search, "zzz-no-such");
    });
    expect(h.container.querySelectorAll(".provider-row").length).toBe(0);
    expect(h.container.textContent).toContain("无匹配");
  });

  it("a MODEL-name hit surfaces its provider (the a reference harness picker rule)", async () => {
    const h = mountedTab(bigFixture());
    const search = h.container.querySelector("input.provider-search") as HTMLInputElement;
    await act(async () => {
      type(search, "Nebula-42");
    });
    expect(h.container.querySelectorAll(".provider-row").length).toBe(1);
    expect(rowOf(h.container, "gw-042").querySelector(".row-name")?.textContent).toContain("Gateway 042");
  });
});

describe("provider management T4 — the model manager (single form)", () => {
  /** 2026-12-01 §2: the model section is INLINE in the detail form — no
   *  separate 配置模型 modal. The pull fires on the 拉取模型 ▾ click (never
   *  auto-pulls); reply to the op afterward. */
  const pullCatalog = async (h: ReturnType<typeof mountedTab>): Promise<void> => {
    await act(async () => {
      btnByText(detailPanel(h.container), "拉取模型 ▾").click();
    });
  };

  // 模型配置反馈 ④ (2026-08-29) → 2026-12-01 §2: the pull menu is inline in
  // the form. The existing-row guarantee survives: a listed model renders
  // disabled + 已配置 in the menu (its contextLength can never be clobbered).
  // 用户指令 12-17：选候选即直接成行（不经添加行、不再需要 ＋）。
  it("拉取模型 ▾ opens the catalog (listed models render disabled 已配置; a pick appends the row DIRECTLY); a failed pull renders state+message in place", async () => {
    const h = mountedTab(REGISTRY);
    await selectCard(h, "my-gateway");
    await pullCatalog(h);
    expect(opsOf(h.server).find((o) => o.op.op === "settingsListModels")?.op).toMatchObject({ provider: "my-gateway" });
    await replyTo(h.server, "settingsListModels", {
      ok: true,
      models: [
        { name: "m-x", contextLength: 999999 },
        { name: "m-lite", contextLength: 32000 },
      ],
    });
    // m-x is already configured → disabled + tagged, never pickable (its
    // 64000 can never be clobbered); only m-lite offers itself.
    const opts = [...h.container.querySelectorAll(".model-pull-opt")] as HTMLButtonElement[];
    expect(opts.length).toBe(2);
    expect(opts[0]?.disabled).toBe(true);
    expect(opts[0]?.querySelector(".model-pull-opt-tag")?.textContent).toContain("已配置");
    // Picking m-lite appends the row DIRECTLY, carrying the catalog's
    // contextLength（用户指令 12-17 的「然后再展示在已添加模型中」）.
    await act(async () => {
      opts[1]?.click();
    });
    const rows = [...h.container.querySelectorAll(".model-row")];
    expect(rows.length).toBe(2);
    // m-x kept its 64000 — the pull NEVER clobbers an existing row's value.
    expect((rows[0]?.querySelector("input.model-row-name") as HTMLInputElement).value).toBe("m-x");
    expect((rows[0]?.querySelector("input.model-row-ctx") as HTMLInputElement).value).toBe("64000");
    expect((rows[1]?.querySelector("input.model-row-name") as HTMLInputElement).value).toBe("m-lite");
    expect((rows[1]?.querySelector("input.model-row-ctx") as HTMLInputElement).value).toBe("32000");
    // A failed pull renders the classifier's state+message VERBATIM, in place.
    // (A FRESH mount so the ▾ click actually re-pulls — an already-pulled
    // menu only toggles; the error-lane 重试 is the in-place retry.)
    const h2 = mountedTab(REGISTRY);
    await selectCard(h2, "my-gateway");
    await pullCatalog(h2);
    await replyTo(h2.server, "settingsListModels", { ok: false, state: "model", message: "模型名不存在——试试推荐模型" });
    const err = h2.container.querySelector(".model-pull-error") as HTMLElement;
    expect(err.getAttribute("data-state")).toBe("model");
    expect(err.textContent).toContain("模型名不存在——试试推荐模型");
  });

  it("the builtin save sends the OVERLAY payload (models only, unchanged fields never ride)", async () => {
    const h = mountedTab(REGISTRY);
    await selectCard(h, "deepseek");
    // 用户指令 12-17：手动输入是次级路径——经拉取菜单的「手动输入…」退路展开。
    await act(async () => {
      btnByText(detailPanel(h.container), "拉取模型 ▾").click();
    });
    await replyTo(h.server, "settingsListModels", { ok: true, models: [] });
    await act(async () => {
      btnByText(detailPanel(h.container), "手动输入…").click();
    });
    await act(async () => {
      type(detailPanel(h.container).querySelector(".model-add-name") as HTMLInputElement, "deepseek-chat");
      btnByText(detailPanel(h.container), "＋").click();
    });
    // The row's ctx input seeds empty (inherit); type the window.
    await act(async () => {
      type(detailPanel(h.container).querySelector("input.model-row-ctx") as HTMLInputElement, "128000");
    });
    await act(async () => {
      btnByText(detailPanel(h.container), "保存").click();
    });
    const op = opsOf(h.server).find((o) => o.op.op === "settingsSaveProvider");
    expect(op?.op).toMatchObject({ id: "deepseek" });
    expect(op?.op.config).toEqual({ models: [{ name: "deepseek-chat", contextLength: 128000 }] });
    await replyTo(h.server, "settingsSaveProvider", { ok: true, provider: "deepseek" });
    expect(h.notify).toHaveBeenCalled();
    expect(h.refresh).toHaveBeenCalled();
  });

  it("保存 sends the FULL registry payload for a custom — echoing every registry field the wire card carries (F1)", async () => {
    const h = mountedTab(REGISTRY);
    await selectCard(h, "my-gateway");
    await act(async () => {
      btnByText(detailPanel(h.container), "保存").click();
    });
    const op = [...opsOf(h.server)].reverse().find((o) => o.op.op === "settingsSaveProvider");
    expect(op?.op).toMatchObject({ id: "my-gateway" });
    expect(op?.op.config).toEqual({
      label: "My Gateway",
      baseUrl: "https://gw.example.com/v1",
      // F1: the replace-row save must echo the card's registry fields back,
      // or they vanish from providers.json (defaultModel "" = nothing stored).
      defaultModel: "m-x",
      defaultContextLength: 131072,
      // T4b (F1 structural half): reasoningFormat rides the wire card now, so
      // the full custom payload echoes it — a web edit-save never drops the
      // format (which would silently break reasoning parsing).
      reasoningFormat: "deepseek",
      models: [{ name: "m-x", contextLength: 64000 }],
    });
  });

  it("T4b: a custom card WITHOUT a wire reasoningFormat sends NO reasoningFormat field (the guard, not a null)", async () => {
    const NO_FORMAT: SettingsStatus = {
      ...REGISTRY,
      providers: REGISTRY.providers.map((c) => (c.provider === "my-gateway" ? { ...c, reasoningFormat: undefined } : c)),
    };
    const h = mountedTab(NO_FORMAT);
    await selectCard(h, "my-gateway");
    await act(async () => {
      btnByText(detailPanel(h.container), "保存").click();
    });
    const op = [...opsOf(h.server)].reverse().find((o) => o.op.op === "settingsSaveProvider");
    expect(op?.op.config).not.toHaveProperty("reasoningFormat");
  });

  it("a custom save ECHOES keyless/preset when the card carries them (whole-row replace keeps them)", async () => {
    // A keyless preset row (Ollama): a save must echo keyless + preset back,
    // or the registry row would lose its local-service semantics.
    const KEYLESS: SettingsStatus = {
      ...REGISTRY,
      providers: [
        ...REGISTRY.providers,
        {
          provider: "ollama", label: "Ollama", status: "ready", keySource: null,
          endpoint: "http://localhost:11434/v1", baseUrl: "http://localhost:11434/v1",
          defaultModel: "qwen3:8b", custom: true, keyless: true, preset: "ollama",
          models: [{ name: "qwen3:8b", contextLength: 131072 }],
        },
      ],
    };
    const h = mountedTab(KEYLESS);
    await selectCard(h, "ollama");
    await act(async () => {
      btnByText(detailPanel(h.container), "保存").click();
    });
    const op = [...opsOf(h.server)].reverse().find((o) => o.op.op === "settingsSaveProvider");
    expect(op?.op.config).toMatchObject({ keyless: true, preset: "ollama" });
  });

  it("the row's ✕ removes the row; its save sends the FULL registry payload with models: [] (custom branch, card-echo)", async () => {
    const h = mountedTab(REGISTRY);
    await selectCard(h, "my-gateway");
    await act(async () => {
      (detailPanel(h.container).querySelector("button.model-remove") as HTMLButtonElement).click();
    });
    expect(h.container.querySelectorAll(".model-row").length).toBe(0);
    expect(h.container.querySelector(".model-empty")?.textContent).toContain("尚未配置模型");
    await act(async () => {
      btnByText(detailPanel(h.container), "保存").click();
    });
    const op = [...opsOf(h.server)].reverse().find((o) => o.op.op === "settingsSaveProvider");
    expect(op?.op.config).toEqual({
      label: "My Gateway",
      baseUrl: "https://gw.example.com/v1",
      // 2026-12-02: defaultModel must name a catalog member. Deleting the last
      // row leaves NO default — a dangling `defaultModel: "m-x"` over an empty
      // catalog is the shape that made /provider run a model the endpoint no
      // longer lists (a 404 the user cannot explain from the form). The row
      // becomes model-less (the legal, not-yet-runnable state of spec §3.3).
      defaultContextLength: 131072,
      reasoningFormat: "deepseek",
      models: [],
    });
  });
});

describe("provider management T4 — delete + invalid rows (fail-visible)", () => {
  it("a builtin carries NO delete button; a custom deletes through settingsDeleteProvider", async () => {
    const h = mountedTab(REGISTRY);
    // 0.3.38: open deepseek's detail first (no auto-select on load).
    await selectCard(h, "deepseek");
    expect(findBtn(detailPanel(h.container), "删除供应商")).toBeUndefined();
    await selectCard(h, "my-gateway");
    await act(async () => {
      btnByText(detailPanel(h.container), "删除供应商").click();
    });
    expect(opsOf(h.server).find((o) => o.op.op === "settingsDeleteProvider")?.op).toMatchObject({ id: "my-gateway" });
    await replyTo(h.server, "settingsDeleteProvider", { ok: true });
    expect(h.notify).toHaveBeenCalled();
    expect(h.refresh).toHaveBeenCalled();
  });

  it("an invalid registry row is grayed + reason-badged, unselectable — but deletable from the row", async () => {
    const h = mountedTab(REGISTRY);
    // 0.3.38: open deepseek's detail first — the refusal below keeps THIS
    // dialog (no swap, no close).
    await selectCard(h, "deepseek");
    const bad = rowOf(h.container, "bad-gw");
    expect(bad.getAttribute("data-invalid")).toBe("true");
    expect(bad.textContent).toContain("baseUrl \"not-a-url\" is not a valid URL");
    // No keyrow/chips on an invalid row (the wire card is minimal).
    expect(bad.querySelector("input.key-input")).toBeNull();
    expect(bad.querySelectorAll(".model-chip").length).toBe(0);
    // Selecting refuses: the detail stays on deepseek.
    await act(async () => {
      (bad.querySelector(".card-name") as HTMLButtonElement).click();
    });
    expect(rowOf(h.container, "bad-gw").getAttribute("aria-current")).toBeNull();
    expect(detailPanel(h.container).textContent).toContain("deepseek");
    // …but the row deletes (invalid rows ARE custom rows).
    await act(async () => {
      btnByText(bad, "删除").click();
    });
    expect(opsOf(h.server).find((o) => o.op.op === "settingsDeleteProvider")?.op).toMatchObject({ id: "bad-gw" });
  });
});

// iter5 (trial feedback) — 添加供应商 no longer pops an inline form: it
// inserts a BLANK provider card at the HEAD of the master list (selected) and
// the detail column becomes the completion form — the same interaction as
// editing an existing provider. The create op lane is the old form's VERBATIM
// (payload shape, receipts, refresh).
describe("provider management iter5 — 添加供应商 (blank lead card + detail completion)", () => {
  it("inserts a selected draft card at .provider-cards index 0 (above any query); the inline addform is gone and the detail becomes the create form", async () => {
    const h = mountedTab(REGISTRY);
    await act(async () => {
      btnByText(h.container, "＋ 添加供应商").click();
    });
    // The draft card LEADS the list — index 0, draft-marked, selected.
    const cards = [...h.container.querySelectorAll(".provider-cards .provider-row")];
    expect(cards[0]?.getAttribute("data-draft")).toBe("true");
    expect(cards[0]?.getAttribute("data-provider")).toBe("__draft__");
    expect(cards[0]?.getAttribute("aria-current")).toBe("true");
    expect(cards[0]?.textContent).toContain("新增供应商");
    expect(cards[0]?.textContent).toContain("未保存");
    // The draft IS the selection — no real card carries aria-current.
    expect(rowOf(h.container, "deepseek").getAttribute("aria-current")).toBeNull();
    // The old inline form is gone for good.
    expect(h.container.querySelector(".provider-addform")).toBeNull();
    // The detail column is the create form now (same .provider-detail shell).
    expect(detailPanel(h.container).querySelector("input.add-id")).not.toBeNull();
    // The draft card leads REGARDLESS of the query — even a no-match filter.
    await act(async () => {
      type(h.container.querySelector("input.provider-search") as HTMLInputElement, "zzz-no-such");
    });
    const filtered = [...h.container.querySelectorAll(".provider-cards .provider-row")];
    expect(filtered.length).toBe(1);
    expect(filtered[0]?.getAttribute("data-draft")).toBe("true");
  });

  it("创建 sends the old form's VERBATIM op (8 formats, none default, label when non-empty), receipts, and lands the new card selected", async () => {
    const h = mountedTab(REGISTRY);
    await act(async () => {
      btnByText(h.container, "＋ 添加供应商").click();
    });
    const form = detailPanel(h.container);
    const select = form.querySelector("select.add-format") as HTMLSelectElement;
    expect([...select.querySelectorAll("option")].map((o) => (o as HTMLOptionElement).value)).toEqual([
      "none", "deepseek", "zai", "qwen", "qwen-chat-template", "openrouter", "together", "baseten",
    ]);
    expect(select.value).toBe("none");
    await act(async () => {
      type(form.querySelector("input.add-id") as HTMLInputElement, "my-new-gw");
      type(form.querySelector("input.detail-label-input") as HTMLInputElement, "New GW");
      type(form.querySelector("input.detail-baseurl") as HTMLInputElement, "https://new.example.com/v1");
      const sel = form.querySelector("select.add-format") as HTMLSelectElement;
      sel.value = "openrouter";
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      btnByText(form, "保存").click();
    });
    expect(opsOf(h.server).find((o) => o.op.op === "settingsSaveProvider")?.op).toEqual({
      op: "settingsSaveProvider",
      id: "my-new-gw",
      config: { label: "New GW", baseUrl: "https://new.example.com/v1", reasoningFormat: "openrouter", models: [] },
    });
    await replyTo(h.server, "settingsSaveProvider", { ok: true, provider: "my-new-gw" });
    expect(h.notify).toHaveBeenCalledWith("已添加供应商 my-new-gw —— 保存 Key 后即可使用");
    expect(h.refresh).toHaveBeenCalled();
    // The draft card vanishes the moment the ok reply lands.
    expect(h.container.querySelector('.provider-row[data-draft="true"]')).toBeNull();
    // The new card lands SELECTED once the refreshed matrix carries it.
    const refreshed: SettingsStatus = {
      ...REGISTRY,
      providers: [
        ...REGISTRY.providers,
        { provider: "my-new-gw", label: "New GW", status: "missing-key", keySource: null, endpoint: "https://new.example.com/v1", defaultModel: "m", baseUrl: "https://new.example.com/v1", custom: true, models: [] },
      ],
    };
    await act(async () => {
      root?.render(<ProviderTab client={h.client} settings={refreshed} status={null} notify={h.notify} refresh={h.refresh} />);
    });
    expect(rowOf(h.container, "my-new-gw").getAttribute("aria-current")).toBe("true");
    expect(detailPanel(h.container).textContent).toContain("my-new-gw");
  });

  it("0.3.13 #215: the create form's 协议 selector — default stays wire-less; picking Anthropic lands wire:anthropic in the create op", async () => {
    const h = mountedTab(REGISTRY);
    await act(async () => {
      btnByText(h.container, "＋ 添加供应商").click();
    });
    const form = detailPanel(h.container);
    const wire = form.querySelector("select.detail-wire") as HTMLSelectElement;
    expect(wire.value).toBe(""); // OpenAI 兼容(默认) = absence
    await act(async () => {
      type(form.querySelector("input.add-id") as HTMLInputElement, "ant-gw");
      type(form.querySelector("input.detail-baseurl") as HTMLInputElement, "https://ant.example.com");
      wire.value = "anthropic";
      wire.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => {
      btnByText(form, "保存").click();
    });
    const op = opsOf(h.server).find((o) => o.op.op === "settingsSaveProvider");
    expect(op?.op.config).toEqual({
      baseUrl: "https://ant.example.com",
      reasoningFormat: "none",
      wire: "anthropic",
      models: [],
    });
  });

  it("an EMPTY label never rides the create payload (the old form's guard)", async () => {
    const h = mountedTab(REGISTRY);
    await act(async () => {
      btnByText(h.container, "＋ 添加供应商").click();
    });
    const form = detailPanel(h.container);
    await act(async () => {
      type(form.querySelector("input.add-id") as HTMLInputElement, "bare-gw");
      type(form.querySelector("input.detail-baseurl") as HTMLInputElement, "https://bare.example.com/v1");
    });
    await act(async () => {
      btnByText(form, "保存").click();
    });
    const op = opsOf(h.server).find((o) => o.op.op === "settingsSaveProvider");
    expect(op?.op.config).toEqual({ baseUrl: "https://bare.example.com/v1", reasoningFormat: "none", models: [] });
    expect(op?.op.config).not.toHaveProperty("label");
  });

  it("取消 (detail), ✕ 取消草稿 (card), and selecting a real card each drop the draft — no op ever fires", async () => {
    const h = mountedTab(REGISTRY);
    // The draft's create dialog is up (the ＋ opened the pvd modal on it).
    await act(async () => {
      btnByText(h.container, "＋ 添加供应商").click();
    });
    // (a) the form's 取消 drops the draft AND closes the dialog (0.3.38:
    // closing the create dialog IS its cancel — nothing was ever selected,
    // so no aria-current returns).
    await act(async () => {
      btnByText(detailPanel(h.container), "取消").click();
    });
    expect(h.container.querySelector('.provider-row[data-draft="true"]')).toBeNull();
    expect(h.container.querySelector(".pvd")).toBeNull();
    expect(h.container.querySelector(".provider-detail")).toBeNull();
    // (b) the draft card's own ✕ — same drop (the dialog closes with it:
    // draftNew false + nothing selected = nothing to show).
    await act(async () => {
      btnByText(h.container, "＋ 添加供应商").click();
    });
    const draft = h.container.querySelector('.provider-row[data-draft="true"]') as HTMLElement;
    await act(async () => {
      btnByText(draft, "✕ 取消草稿").click();
    });
    expect(h.container.querySelector('.provider-row[data-draft="true"]')).toBeNull();
    expect(h.container.querySelector(".pvd")).toBeNull();
    // (c) clicking a REAL card drops the draft and opens that card's detail.
    await act(async () => {
      btnByText(h.container, "＋ 添加供应商").click();
    });
    await selectCard(h, "my-gateway");
    expect(h.container.querySelector('.provider-row[data-draft="true"]')).toBeNull();
    expect(rowOf(h.container, "my-gateway").getAttribute("aria-current")).toBe("true");
    expect(detailPanel(h.container).textContent).toContain("my-gateway");
    // Nothing fired through the whole cancel tour.
    expect(opsOf(h.server).find((o) => o.op.op === "settingsSaveProvider")).toBeUndefined();
  });

  it("创建 stays disabled until BOTH id and baseUrl are non-empty (the old form's guard)", async () => {
    const h = mountedTab(REGISTRY);
    await act(async () => {
      btnByText(h.container, "＋ 添加供应商").click();
    });
    const form = detailPanel(h.container);
    expect(btnByText(form, "保存").disabled).toBe(true); // both empty
    await act(async () => {
      type(form.querySelector("input.add-id") as HTMLInputElement, "half-gw");
    });
    expect(btnByText(form, "保存").disabled).toBe(true); // baseUrl still empty
    await act(async () => {
      type(form.querySelector("input.detail-baseurl") as HTMLInputElement, "https://half.example.com/v1");
    });
    expect(btnByText(form, "保存").disabled).toBe(false);
  });
});

// iter6 — the persona binding rides the CREATE form: ProviderDetail (create mode) wears
// the edit panel's 「Persona 绑定」row (same sentinels, same personaList
// fetch, same layer qualifier), and the three states ride the SAME create op
// (跟随全局 = the persona key ABSENT, a bound id (optionally `:layers`-
// qualified) = the spec string, 强制无 = explicit null) — no create-then-edit
// round-trip to bind a new provider.
describe("provider management iter6 — Persona 绑定 rides the create form", () => {
  // The personaList reply the create form's mount-time fetch awaits (the same
  // two-row fixture provider-detail's suite pins the wire contract with).
  const PERSONAS_REPLY = {
    personas: [
      { id: "deepseek-native", displayName: "DeepSeek Native", source: "builtin", layers: "headers+prompt", editable: false },
      { id: "alpha", displayName: "Alpha", source: "global", layers: "headers", editable: true },
    ],
  };

  /** Open the create form (the draft card leads) and answer its personaList. */
  const openCreateForm = async (): Promise<{ readonly h: ReturnType<typeof mountedTab>; readonly form: HTMLElement }> => {
    const h = mountedTab(REGISTRY);
    await act(async () => {
      btnByText(h.container, "＋ 添加供应商").click();
    });
    // replyTo targets the LAST personaList op — the create form's (the edit
    // panel's mount-time fetch, fired for the initially-selected deepseek,
    // may stay pending forever; its catch never runs).
    await replyTo(h.server, "personaList", PERSONAS_REPLY);
    return { h, form: detailPanel(h.container) };
  };

  /** Native select change (the suite's no-userEvent lane). */
  const setSel = (form: HTMLElement, className: string, value: string): void => {
    const sel = form.querySelector(`select.${className}`) as HTMLSelectElement;
    sel.value = value;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  };

  it("the binding row lists personaList's rows between the two sentinels; 跟随全局 (default) keeps the persona key OFF the create payload", async () => {
    const { h, form } = await openCreateForm();
    const sel = form.querySelector("select.detail-persona") as HTMLSelectElement;
    expect([...sel.querySelectorAll("option")].map((o) => (o as HTMLOptionElement).value)).toEqual([
      "", "deepseek-native", "alpha", "::none",
    ]);
    expect(sel.value).toBe(""); // 跟随全局 — the draft starts unbound
    // The layer qualifier select rides alongside (the edit row's exactly).
    const layer = form.querySelector("select.detail-persona-layer") as HTMLSelectElement;
    expect([...layer.querySelectorAll("option")].map((o) => (o as HTMLOptionElement).value)).toEqual([
      "", "headers", "prompt", "headers+prompt",
    ]);
    // Create untouched → the payload carries NO persona key (absence IS the
    // follow-global choice, never a forced null).
    await act(async () => {
      type(form.querySelector("input.add-id") as HTMLInputElement, "follow-gw");
      type(form.querySelector("input.detail-baseurl") as HTMLInputElement, "https://follow.example.com/v1");
      btnByText(form, "保存").click();
    });
    const op = opsOf(h.server).find((o) => o.op.op === "settingsSaveProvider");
    expect(op?.op.config).not.toHaveProperty("persona");
  });

  it("binding a persona composes the layer qualifier into the spec — 仅 headers rides as `<id>:headers`", async () => {
    const { h, form } = await openCreateForm();
    await act(async () => {
      type(form.querySelector("input.add-id") as HTMLInputElement, "bound-gw");
      type(form.querySelector("input.detail-baseurl") as HTMLInputElement, "https://bound.example.com/v1");
      // Bind first (全部层 = the plain id), then narrow the layer — the edit
      // row's re-qualify lane.
      setSel(form, "detail-persona", "alpha");
      setSel(form, "detail-persona-layer", "headers");
      btnByText(form, "保存").click();
    });
    const op = opsOf(h.server).find((o) => o.op.op === "settingsSaveProvider");
    expect(op?.op.config).toMatchObject({ persona: "alpha:headers" });
  });

  it("a layer picked BEFORE the binding is remembered and composes onto the next binding pick", async () => {
    const { h, form } = await openCreateForm();
    await act(async () => {
      type(form.querySelector("input.add-id") as HTMLInputElement, "memory-gw");
      type(form.querySelector("input.detail-baseurl") as HTMLInputElement, "https://memory.example.com/v1");
      // Layer first, persona second — the remembered choice applies.
      setSel(form, "detail-persona-layer", "prompt");
      setSel(form, "detail-persona", "alpha");
      btnByText(form, "保存").click();
    });
    const op = opsOf(h.server).find((o) => o.op.op === "settingsSaveProvider");
    expect(op?.op.config).toMatchObject({ persona: "alpha:prompt" });
  });

  it("强制无 rides the create payload as an explicit null", async () => {
    const { h, form } = await openCreateForm();
    await act(async () => {
      type(form.querySelector("input.add-id") as HTMLInputElement, "none-gw");
      type(form.querySelector("input.detail-baseurl") as HTMLInputElement, "https://none.example.com/v1");
      setSel(form, "detail-persona", "::none");
      btnByText(form, "保存").click();
    });
    const op = opsOf(h.server).find((o) => o.op.op === "settingsSaveProvider");
    expect(op?.op.config).toMatchObject({ persona: null });
  });

  it("a layer picked with NOTHING bound never mints a persona key (it only remembers)", async () => {
    const { h, form } = await openCreateForm();
    await act(async () => {
      type(form.querySelector("input.add-id") as HTMLInputElement, "layerless-gw");
      type(form.querySelector("input.detail-baseurl") as HTMLInputElement, "https://layerless.example.com/v1");
      setSel(form, "detail-persona-layer", "headers+prompt");
      btnByText(form, "保存").click();
    });
    const op = opsOf(h.server).find((o) => o.op.op === "settingsSaveProvider");
    expect(op?.op.config).not.toHaveProperty("persona");
  });
});

// ---------------------------------------------------------------------------
// fix round 1 (review-4 findings): F1's custom-payload echo pins live above
// (the two payload tests); below — the F3 默认徽标 pin, F4 unsaved-edit
// retention across an unrelated refresh, F6 pull dedupe, F9 mutual disable,
// and F7's per-row accessible names.
// ---------------------------------------------------------------------------

// The LIVE identity rides my-gateway/m-x while settings.current still says
// deepseek — the L5 rule (status.model wins) is what the 默认徽标 must hit.
const LIVE_DRIVER: DriverStatus = {
  ...DRIVER,
  model: {
    label: "m-x",
    provider: "my-gateway",
    choices: [{ provider: "my-gateway", model: "m-x", source: "registry" }],
  },
};

describe("fix round 1 — review-4 findings", () => {
  // ② 模型配置反馈 (2026-08-29) re-labeled the badge: the LIVE identity hit
  // wears 当前. 弧 G ④（用户裁定）：「当前」徽标随使用决策控件整体退役——
  // F3 的实质（live 身份识别）不再有承载面；反转为缺席钉（无论 driver
  // 状态如何，模型行都不戴 live 徽标）。
  it("F3（弧 G ④ 反转）: NO model-row live badge — with or without live driver state", async () => {
    const h = mountedTab(REGISTRY, LIVE_DRIVER);
    await selectCard(h, "my-gateway");
    expect(detailPanel(h.container).querySelectorAll(".model-row .model-badge.live").length).toBe(0);
    expect(detailPanel(h.container).querySelectorAll(".model-row.live").length).toBe(0);
    // Negative: with no live driver state the shape is the same — the badge
    // does not "degrade" back in.
    const off = mountedTab(REGISTRY, null);
    await selectCard(off, "my-gateway");
    expect(detailPanel(off.container).querySelector(".model-row .model-badge")).toBeNull();
  });

  it("F4: unsaved panel edits survive an unrelated refresh (a fresh settings snapshot, 0.3.24)", async () => {
    const h = mountedTab(REGISTRY);
    await selectCard(h, "my-gateway");
    await enterDetailEdit(h); // the label input only exists in the form
    await act(async () => {
      type(detailPanel(h.container).querySelector("input.detail-label-input") as HTMLInputElement, "Draft GW");
    });
    // An unrelated refresh lands a NEW settings matrix (the old trigger —
    // a per-row 设为默认 write → settingsSet → refresh — retired with 弧 G ④;
    // the F4 guard's substance is the re-seed effect: a fresh card object
    // must never clobber a DIRTY draft).
    await act(async () => {
      root?.render(
        <ProviderTab
          client={h.client}
          settings={{ ...REGISTRY, providers: REGISTRY.providers.map((c) => ({ ...c })) }}
          status={null}
          notify={h.notify}
          refresh={h.refresh}
        />,
      );
    });
    // The dirty edit is retained — the refresh did not silently revert it.
    expect((detailPanel(h.container).querySelector("input.detail-label-input") as HTMLInputElement).value).toBe("Draft GW");
    // …and a CLEAN panel still tracks the server: a fresh mount re-seeds.
    const fresh = mountedTab(REGISTRY);
    await selectCard(fresh, "my-gateway");
    await enterDetailEdit(fresh);
    expect((detailPanel(fresh.container).querySelector("input.detail-label-input") as HTMLInputElement).value).toBe("My Gateway");
  });

  // ④ 模型配置反馈 (2026-08-29) → 2026-12-01 §2: F6's first-occurrence-wins
  // dedup lives at the INLINE pull menu now (the duplicate name renders one
  // option, carrying the first occurrence's window); 用户指令 12-17：选候选
  // 即直接成行。
  it("F6: a /models response listing a name twice renders ONE pull option (first occurrence wins)", async () => {
    const h = mountedTab(REGISTRY);
    await selectCard(h, "my-gateway");
    await act(async () => {
      btnByText(detailPanel(h.container), "拉取模型 ▾").click();
    });
    await replyTo(h.server, "settingsListModels", {
      ok: true,
      models: [
        { name: "m-dup", contextLength: 128000 },
        { name: "m-dup", contextLength: 256000 },
      ],
    });
    const opts = [...h.container.querySelectorAll(".model-pull-opt")] as HTMLButtonElement[];
    expect(opts.length).toBe(1); // ONE option for the duplicate name
    expect(opts[0]?.textContent).toContain("128000"); // first occurrence wins
    await act(async () => {
      opts[0]?.click();
    });
    // 用户指令 12-17：选候选即成行——name + the catalog's contextLength 直接随行。
    const added = [...h.container.querySelectorAll(".model-row")].find(
      (r) => (r.querySelector("input.model-row-name") as HTMLInputElement | null)?.value === "m-dup",
    ) as HTMLElement;
    expect(added).toBeTruthy();
    expect((added.querySelector("input.model-row-ctx") as HTMLInputElement).value).toBe("128000"); // first occurrence wins
  });

  // 2026-12-01 §2: the pull toggle waits out an in-flight pull; 保存 waits
  // out its own op. There is no separate modal any more — both live in the
  // one form, so nothing "closes on success".
  it("F9: the 拉取 toggle waits out the pull and 保存 waits out its own op", async () => {
    const h = mountedTab(REGISTRY);
    await selectCard(h, "my-gateway");
    await act(async () => {
      btnByText(detailPanel(h.container), "拉取模型 ▾").click();
    });
    // The pull is in flight → the toggle is disabled.
    let toggle = h.container.querySelector("button.model-pull-toggle") as HTMLButtonElement;
    expect(toggle.disabled).toBe(true);
    await replyTo(h.server, "settingsListModels", { ok: true, models: [] });
    toggle = h.container.querySelector("button.model-pull-toggle") as HTMLButtonElement;
    expect(toggle.disabled).toBe(false);
    // And the save lane disables itself while IT is in flight.
    await act(async () => {
      btnByText(detailPanel(h.container), "保存").click();
    });
    expect(btnByText(detailPanel(h.container), "保存").disabled).toBe(true);
    await replyTo(h.server, "settingsSaveProvider", { ok: true, provider: "my-gateway" });
    expect(btnByText(detailPanel(h.container), "保存").disabled).toBe(false);
  });

  it("F7: per-row accessible names — the row's model name rides every aria-label", async () => {
    const h = mountedTab(REGISTRY);
    await selectCard(h, "my-gateway");
    // 用户指令 12-17：手动输入经菜单「手动输入…」退路展开。
    await act(async () => {
      btnByText(detailPanel(h.container), "拉取模型 ▾").click();
    });
    await replyTo(h.server, "settingsListModels", { ok: true, models: [] });
    await act(async () => {
      btnByText(detailPanel(h.container), "手动输入…").click();
    });
    await act(async () => {
      type(detailPanel(h.container).querySelector(".model-add-name") as HTMLInputElement, "m-two");
    });
    await act(async () => {
      btnByText(detailPanel(h.container), "＋").click();
    });
    const rows = [...h.container.querySelectorAll(".model-row")];
    expect(rows.length).toBe(2);
    // The registry row names the model; a row whose name gets CLEARED falls
    // back to its row number — never two inputs sharing one accessible name.
    expect((rows[0]?.querySelector("input[aria-label='模型名 m-x']") as HTMLInputElement).getAttribute("aria-label")).toContain("m-x");
    expect((rows[0]?.querySelector("input[aria-label='上下文 m-x']") as HTMLInputElement).getAttribute("aria-label")).toContain("m-x");
    expect(rows[0]?.querySelector("button[aria-label='删除模型 m-x']")).toBeTruthy();
    await act(async () => {
      type(rows[1]?.querySelector("input[aria-label='模型名 m-two']") as HTMLInputElement, "");
    });
    const cleared = [...h.container.querySelectorAll(".model-row")][1] as HTMLElement;
    expect((cleared.querySelector("input[aria-label^='模型名 第']") as HTMLInputElement).getAttribute("aria-label")).toContain("2");
    expect((cleared.querySelector("input[aria-label^='上下文 第']") as HTMLInputElement).getAttribute("aria-label")).toContain("2");
    expect(cleared.querySelector("button[aria-label^='删除模型 第']")?.getAttribute("aria-label")).toContain("2");
  });
});

// ---------------------------------------------------------------------------
// round 5 (2026-08-30 spec) — 全局「默认模型 / 推理档」上移:the bottom
// settings-section is GONE; a compact strip under the toolbar carries the
// boot default + effort chips, visible without scrolling (用户: 太靠下了,
// 不翻下来根本看不到).
// ---------------------------------------------------------------------------

describe("round 5 — 默认模型/推理档全局条:两步退场", () => {
  it("the strip is GONE (0.3.26 ① effort row → 0.3.31 ② 默认模型 row); the tab keeps its one section title", () => {
    const h = mountedTab(STATUS);
    // 0.3.31 ② (用户:默认 deepseek/deepseek-v4-flash 也去掉): the strip's
    // LAST row is deleted — with 0.3.26 ① having taken the effort row, the
    // strip itself is gone. The setting lives on in the detail pane only
    // (☆ 设为默认 + the row-level 默认 badge).
    expect(h.container.querySelector(".global-defaults")).toBeNull();
    // The 供应商 section title is the ONLY section title left on the tab.
    expect([...h.container.querySelectorAll(".set-title")].map((t) => t.textContent)).toEqual(["供应商"]);
    // Neither strip text state renders anywhere on the tab anymore.
    expect(h.container.textContent).not.toContain("默认模型未设置");
  });

  it("a written boot default no longer renders the strip's 默认 <provider>/<model> line", () => {
    const h = mountedTab({ ...STATUS, defaultModel: { provider: "deepseek", model: "deepseek-v4-flash" } });
    expect(h.container.querySelector(".global-defaults")).toBeNull();
    // The joined strip text is gone; the per-card 默认 tag (the CURRENT
    // provider mark, a different thing) may still render on its own.
    expect(h.container.textContent).not.toContain("默认 deepseek/deepseek-v4-flash");
  });

  it("rows carry the model count in the tail (the old card-model-count line, now a tail cell)", () => {
    const h = mountedTab(STATUS, DRIVER);
    const deepseek = card(h.container, "deepseek");
    expect(deepseek.querySelector(".row-models")?.textContent).toContain("2");
  });
});

// ω99-305 (弹层 Esc 可达性): the pvd dialog owns focus on open — the family
// idiom (ref + tabIndex -1 + a focus effect on detailOpen). Without it a
// card click leaves focus under the scrim and the card's element-level Esc
// is dead; with it, Esc reaches the handler from the very first press.
describe("ω99-305 — the pvd dialog owns focus on open (Esc reachability)", () => {
  it("a card click focuses the dialog card, and Esc closes it", async () => {
    const h = await mountedTab();
    await selectCard(h, "deepseek");
    const card = h.container.querySelector(".modal-card.pvd");
    expect(card).not.toBeNull();
    expect(document.activeElement).toBe(card);
    act(() => {
      card?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(h.container.querySelector(".scrim")).toBeNull();
  });
});

// 2026-12-01 provider-page rebuild §1 — 定高行列表. The card stack's
// flex-wrap (height varying with content, the 应用 button stranded at the
// bottom-right, URLs breaking mid-string) is replaced by ONE grid line per
// provider. jsdom does NOT compute layout — the geometry is pinned through
// `decl()`'s CSSOM DECLARED values (the repo's visual-test seam), never
// `getBoundingClientRect` (all-zero in jsdom: a false green).
const KEYLESS_CLOUD: SettingsStatus = {
  providers: [
    {
      provider: "ollama", label: "Ollama", status: "ready", keySource: null,
      endpoint: "http://localhost:11434/v1", defaultModel: "qwen3:8b", custom: true,
      keyless: true, preset: "ollama", models: [],
    },
    { provider: "deepseek", label: "deepseek", status: "ready", keySource: "env", endpoint: "https://api.deepseek.com", defaultModel: "deepseek-v4-flash", custom: false, models: [] },
    { provider: "glm", label: "glm", status: "missing-key", keySource: null, endpoint: "https://open.bigmodel.cn/api/paas/v4", defaultModel: "glm-4.6", custom: false, models: [] },
  ],
  credentials: { path: "/home/u/.wudao/.credentials.yaml", keyCount: 1 },
  settings: { memoryEnabled: true, uiDefaultMode: "advanced", wizardCompletedVersion: 1, uiTheme: null, uiAccent: null },
  current: { provider: "deepseek", model: "deepseek-v4-flash", effort: "high" },
  envKey: false,
  readiness: true,
  efforts: ["low", "medium", "high", "max", "none"],
};

const clickRow = async (el: HTMLElement): Promise<void> => {
  await act(async () => {
    el.click();
  });
};

describe("§1 定高行列表", () => {
  it("列表用 grid 布局，5 列（声明值，非几何）", () => {
    mountedTab(KEYLESS_CLOUD);
    expect(decl(".provider-row", "display")).toBe("grid");
    expect(decl(".provider-row", "grid-template-columns")).toBe("auto max-content max-content minmax(0, 1fr) max-content");
  });

  it("端点单元格可省略：minmax(0,1fr) 吃掉剩余空间 + 单行省略（无横向滚动）", () => {
    mountedTab(KEYLESS_CLOUD);
    expect(decl(".provider-row .row-endpoint", "white-space")).toBe("nowrap");
    expect(decl(".provider-row .row-endpoint", "overflow")).toBe("hidden");
    expect(decl(".provider-row .row-endpoint", "text-overflow")).toBe("ellipsis");
  });

  it("行内没有「应用」按钮（切换搬到弹窗）", () => {
    const h = mountedTab(KEYLESS_CLOUD);
    const rows = h.container.querySelectorAll(".provider-row");
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect([...row.querySelectorAll("button")].some((b) => b.textContent?.includes("应用"))).toBe(false);
    }
  });

  it("行结构：点 / 名称 / 类型徽标 / 端点 / 尾列", () => {
    const h = mountedTab(KEYLESS_CLOUD);
    const row = h.container.querySelector(".provider-row[data-provider='ollama']");
    expect(row).not.toBeNull();
    expect(row!.querySelector(".dot")).not.toBeNull();
    expect(row!.querySelector(".row-name")?.textContent).toContain("Ollama");
    expect(row!.querySelector(".row-kind")?.textContent).toContain("本地");
    expect(row!.querySelector(".row-endpoint")?.textContent).toContain("localhost:11434");
  });

  it("类型徽标：keyless 显「本地·免Key」，云端已配显「云端·已配」，缺 Key 显「云端·缺Key」", () => {
    const h = mountedTab(KEYLESS_CLOUD);
    expect(h.container.querySelector(".provider-row[data-provider='ollama'] .row-kind")?.textContent).toContain("本地");
    expect(h.container.querySelector(".provider-row[data-provider='ollama'] .row-kind")?.textContent).toContain("免Key");
    expect(h.container.querySelector(".provider-row[data-provider='deepseek'] .row-kind")?.textContent).toContain("云端");
    expect(h.container.querySelector(".provider-row[data-provider='deepseek'] .row-kind")?.textContent).toContain("已配");
    expect(h.container.querySelector(".provider-row[data-provider='glm'] .row-kind")?.textContent).toContain("缺Key");
  });

  it("点击整行打开弹窗", async () => {
    const h = mountedTab(KEYLESS_CLOUD);
    await clickRow(h.container.querySelector(".provider-row[data-provider='ollama']") as HTMLElement);
    expect(h.container.querySelector("[role='dialog']")).not.toBeNull();
  });

  it("弧 G ④：尾列不带「✓ 当前」——row-tail 只留模型计数", () => {
    const h = mountedTab({ ...KEYLESS_CLOUD, current: { provider: "deepseek", model: "deepseek-v4-flash", effort: "high" } });
    expect(h.container.querySelector(".provider-row[data-provider='deepseek'] .row-tail")?.textContent).not.toContain("当前");
    expect(h.container.querySelector(".provider-row[data-provider='glm'] .row-tail")?.textContent).not.toContain("当前");
    // row-tail 的全部内容 = 模型计数（信息维护面）。
    expect(h.container.querySelector(".provider-row[data-provider='deepseek'] .row-tail")?.textContent).toContain("模型");
  });

  it("草稿行 / 无效行走 provider-row-special（不占五列、纵向堆叠）", () => {
    mountedTab(KEYLESS_CLOUD);
    expect(decl(".provider-row-special", "flex-direction")).toBe("column");
    const h = mountedTab(REGISTRY);
    const bad = h.container.querySelector(".provider-row-special[data-provider='bad-gw']");
    expect(bad).not.toBeNull();
  });
});

// 2026-12-01 provider-page rebuild Task 10 — §3.3 预设行: the list's tail
// carries「＋ Ollama」「＋ vLLM」. It is the ONLY entry point for a second
// local instance (the user runs three Ollama servers), so it never hides:
// each click mints a registry row via settingsCreatePreset and hands the
// focus to the new instance's detail modal.
// 2026-12-01 review C1 — cardModels() used to fold the blank defaultModel
// in, yielding [""] (length 1) on a model-less card. The old consumer (the
// detail's switch gate) retired in 弧 G ④（追加裁定）；the surviving reason
// is the row tail's honesty（0 模型 not 1）——the filter stays pinned AT THE
// SOURCE.
describe("cardModels 空串过滤（C1 遗产）— 空模型列表不得被空串撑成 1", () => {
  const MODELLESS: SettingsStatus = {
    ...KEYLESS_CLOUD,
    providers: [
      // The shape every settingsCreatePreset / model-less custom produces.
      { provider: "ollama", label: "Ollama", status: "ready", keySource: null,
        endpoint: "http://localhost:11434/v1", defaultModel: "", custom: true,
        keyless: true, preset: "ollama", models: [] },
      { provider: "deepseek", label: "deepseek", status: "ready", keySource: "env",
        endpoint: "https://api.deepseek.com", defaultModel: "deepseek-v4-flash", custom: false, models: [] },
    ],
    current: { provider: "deepseek", model: "deepseek-v4-flash" },
  };

  it("cardModels 过滤空串：无模型的卡返回 []", () => {
    const c = MODELLESS.providers[0]!;
    expect(cardModels(c, null)).toEqual([]);
  });

  it("行尾不谎报「1 模型」", () => {
    const h = mountedTab(MODELLESS);
    const row = rowOf(h.container, "ollama")!;
    expect(row.querySelector(".row-tail")?.textContent).toContain("0 模型");
  });

  it("弧 G ④ 追加：打开无模型条目详情 → 无切换钮（切换决策不在 provider 页）", async () => {
    const h = mountedTab(MODELLESS);
    await clickRow(rowOf(h.container, "ollama")!);
    const dialog = h.container.querySelector("[role='dialog']") as HTMLElement;
    expect(btnByTextLenient(dialog, "切换到该供应商")).toBeUndefined();
    expect(dialog.querySelectorAll("button.detail-switch").length).toBe(0);
    expect(opsOf(h.server).find((o) => o.op.op === "submit")).toBeUndefined();
  });
});

describe("§3.3 预设行", () => {
  it("列表末尾有「＋ Ollama」与「＋ vLLM」两个 .ctl 按钮（位于所有行之后）", () => {
    const h = mountedTab(KEYLESS_CLOUD);
    const bar = h.container.querySelector(".provider-presets") as HTMLElement | null;
    expect(bar).not.toBeNull();
    const ollama = btnByText(bar as HTMLElement, "＋ Ollama");
    const vllm = btnByText(bar as HTMLElement, "＋ vLLM");
    expect(ollama.classList.contains("ctl")).toBe(true);
    expect(vllm.classList.contains("ctl")).toBe(true);
    // OUTSIDE the scroll box: .provider-cards is the 30rem overflow-y
    // container, so a strip inside it would scroll out of view once the
    // registry grows — defeating "the only entry point". Pin the containment.
    expect(h.container.querySelector(".provider-cards .provider-presets")).toBeNull();
  });

  it("搜索无匹配时预设行仍在（新建不该被过滤挡住）", async () => {
    const h = mountedTab(KEYLESS_CLOUD);
    const search = h.container.querySelector("input.provider-search") as HTMLInputElement;
    await act(async () => {
      type(search, "zzz-no-such-provider");
    });
    expect(h.container.querySelector(".provider-row")).toBeNull();
    expect(h.container.querySelector(".provider-presets")).not.toBeNull();
  });

  it("点「＋ Ollama」发 settingsCreatePreset('ollama')；成功后新条目被选中并打开其弹窗", async () => {
    const h = mountedTab(KEYLESS_CLOUD);
    await clickRow(btnByText(h.container.querySelector(".provider-presets") as HTMLElement, "＋ Ollama"));
    // Exactly ONE mint per click — .filter().length, not .find(): a double
    // dispatch would slip past a .find().
    const mints = opsOf(h.server).filter((o) => o.op.op === "settingsCreatePreset");
    expect(mints).toHaveLength(1);
    expect(mints[0]!.op).toEqual({ op: "settingsCreatePreset", preset: "ollama" });
    await replyTo(h.server, "settingsCreatePreset", { ok: true, id: "ollama-3" });
    expect(h.refresh).toHaveBeenCalled();
    // The refreshed matrix carries the new row — the modal follows the
    // selection onto it.
    const refreshed: SettingsStatus = {
      ...KEYLESS_CLOUD,
      providers: [
        ...KEYLESS_CLOUD.providers,
        { provider: "ollama-3", label: "Ollama", status: "ready", keySource: null, endpoint: "http://localhost:11435/v1", defaultModel: "qwen3:8b", custom: true, keyless: true, preset: "ollama", models: [] },
      ],
    };
    await act(async () => {
      root?.render(<ProviderTab client={h.client} settings={refreshed} status={null} notify={h.notify} refresh={h.refresh} />);
    });
    expect(h.container.querySelector("[role='dialog']")).not.toBeNull();
    expect(detailPanel(h.container).textContent).toContain("ollama-3");
    expect(rowOf(h.container, "ollama-3").getAttribute("aria-current")).toBe("true");
  });

  it("点「＋ vLLM」发 settingsCreatePreset('vllm')；成功后打开新条目弹窗", async () => {
    const h = mountedTab(KEYLESS_CLOUD);
    await clickRow(btnByText(h.container.querySelector(".provider-presets") as HTMLElement, "＋ vLLM"));
    expect(opsOf(h.server).find((o) => o.op.op === "settingsCreatePreset")?.op).toEqual({
      op: "settingsCreatePreset",
      preset: "vllm",
    });
    await replyTo(h.server, "settingsCreatePreset", { ok: true, id: "vllm-2" });
    expect(h.refresh).toHaveBeenCalled();
    const refreshed: SettingsStatus = {
      ...KEYLESS_CLOUD,
      providers: [
        ...KEYLESS_CLOUD.providers,
        { provider: "vllm-2", label: "vLLM", status: "ready", keySource: null, endpoint: "http://localhost:8000/v1", defaultModel: "qwen3:8b", custom: true, keyless: true, preset: "vllm", models: [] },
      ],
    };
    await act(async () => {
      root?.render(<ProviderTab client={h.client} settings={refreshed} status={null} notify={h.notify} refresh={h.refresh} />);
    });
    expect(h.container.querySelector("[role='dialog']")).not.toBeNull();
    expect(detailPanel(h.container).textContent).toContain("vllm-2");
  });

  it("创建失败 → notify 失败原因，不刷新、不开弹窗", async () => {
    const h = mountedTab(KEYLESS_CLOUD);
    await clickRow(btnByText(h.container.querySelector(".provider-presets") as HTMLElement, "＋ Ollama"));
    await replyTo(h.server, "settingsCreatePreset", { ok: false, error: "registry locked" });
    expect(h.notify).toHaveBeenCalledWith("创建失败：registry locked", "warn"); /* 144 P1 */
    expect(h.refresh).not.toHaveBeenCalled();
    expect(h.container.querySelector("[role='dialog']")).toBeNull();
  });

  it("预设行永远可见：已有 ollama 实例时也不隐藏", () => {
    const h = mountedTab(KEYLESS_CLOUD); // 已含 ollama
    expect(rowOf(h.container, "ollama")).not.toBeNull();
    expect(h.container.querySelector(".provider-presets")).not.toBeNull();
  });
});

// 2026-12-03 §1 — 页面滚动锁（Task 9）。用户看到的「遮挡内容的滚动条」是
// 页面级滚动条在 scrim 底下仍然活动：pvd 弹窗开启期间 body 挂 .pvd-open
// （CSS 停掉 .set-body 的滚动），关掉即摘——一个挂载 effect 的开/清两面。
describe("2026-12-03 §1 — 页面滚动锁：body.pvd-open 随弹窗开合", () => {
  it("开弹窗挂 .pvd-open，关闭（✕）即摘除", async () => {
    const h = mountedTab(REGISTRY);
    expect(document.body.classList.contains("pvd-open")).toBe(false);
    await selectCard(h, "my-gateway");
    expect(h.container.querySelector(".modal-card.pvd")).not.toBeNull();
    expect(document.body.classList.contains("pvd-open")).toBe(true);
    await act(async () => {
      btnByText(h.container.querySelector(".modal-card.pvd") as HTMLElement, "✕")!.click();
    });
    expect(h.container.querySelector(".modal-card.pvd")).toBeNull();
    expect(document.body.classList.contains("pvd-open")).toBe(false);
  });

  it("卸载（unmount）也摘除——effect 清理面不泄漏到下一个夹具", async () => {
    const h = mountedTab(REGISTRY);
    await selectCard(h, "deepseek");
    expect(document.body.classList.contains("pvd-open")).toBe(true);
    act(() => {
      root?.unmount();
    });
    expect(document.body.classList.contains("pvd-open")).toBe(false);
  });

  // fix-round-1 F2 — 消失腿的锁泄漏。既有删除流测试的 refresh 是 vi.fn(),
  // 矩阵从不更新，消失腿（dialog → null 而 detailOpen 仍 true）在测试里从未
  // 跑过。这里让 refresh 真的落地：父层带着「少了 my-gateway」的新矩阵重渲
  // ——弹窗消失但 detailOpen 没翻面，正是布尔键 effect 永不重跑的泄漏形状。
  it("删除供应商的消失腿也放锁：refresh 落新矩阵（id 消失）后弹窗没了、pvd-open 也摘了", async () => {
    const h = mountedTab(REGISTRY);
    await selectCard(h, "my-gateway");
    expect(h.container.querySelector(".modal-card.pvd")).not.toBeNull();
    expect(document.body.classList.contains("pvd-open")).toBe(true);
    await clickRow(btnByText(h.container.querySelector(".modal-card.pvd") as HTMLElement, "删除供应商"));
    await replyTo(h.server, "settingsDeleteProvider", { ok: true, provider: "my-gateway" });
    expect(h.notify).toHaveBeenCalledWith("已删除供应商 my-gateway");
    expect(h.refresh).toHaveBeenCalled();
    // The parent's refresh lands the new matrix: my-gateway is gone → the
    // render guard's vanishing-target leg drops the dialog. detailOpen stays
    // TRUE here (nothing called closeDetail) — the lock must follow the
    // dialog, or .set-body stays overflow:hidden with no modal on screen.
    await act(async () => {
      root?.render(
        <ProviderTab
          client={h.client}
          settings={{ ...REGISTRY, providers: REGISTRY.providers.filter((p) => p.provider !== "my-gateway") }}
          status={null}
          notify={h.notify}
          refresh={h.refresh}
        />,
      );
    });
    expect(h.container.querySelector(".modal-card.pvd")).toBeNull();
    expect(document.body.classList.contains("pvd-open")).toBe(false);
  });
});
