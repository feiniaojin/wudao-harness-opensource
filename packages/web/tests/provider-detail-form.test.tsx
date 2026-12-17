// @vitest-environment jsdom
// 2026-12-01 provider-page rebuild §2 — the SINGLE form. The user's complaint
// (原话): 点击供应商弹出的卡片，有一个「配置模型」和「编辑」按钮，用户很奇怪
// 该点哪一个，**操作入口必须唯一**. This file is the behavioural home of that
// rule: the modal opens AS the form — every field editable, models an inline
// row list, footer [取消] [保存], and the Key row's 删除 Key (confirm →
// settingsDeleteKey).（弧 G ④ 追加裁定：顶部「切换到该供应商」切换钮退役
// ——使用/切换唯一入口=会话面模型选择器。）
//
// 用户指令 12-17 ——「模型」段改拉取先行的添加流（用户原话「新增模型那一张，
// 哪怕没有模型也会展示空的模型名称和上下文，这不对，应该先拉取，然后再添加，
// 然后再展示在已添加模型中」）：常驻添加行退役，默认只有「拉取模型 ▾」入口
// 钮；点开是 /models 候选菜单，选一个候选即直接成行（带其 contextLength）。
// 手动输入降为次级路径——菜单里「手动输入…」选项展开那行手输（提交后收回）；
// 拉取失败（端点无 /models）时菜单给「手动输入…」退路，能力不丢。
//
// Replaces model-config-modal.test.tsx (deleted with the same commit): the
// four model-editing paths it pinned (manual add / /models pick / row delete /
// save payload carries models) live here in their new single-form shape.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ProviderDetail } from "../src/components/ProviderDetail.js";
import type { PersonaListResult, ProviderCard, WudaoClient as WudaoClientType } from "../src/protocol.js";
// 2026-12-03 Task 10 — decl 钉（槽位预留 / 拉取菜单限高）需要样式表进 jsdom。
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

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  document.body.innerHTML = "";
});

// --- fixtures (the 2026-12-01 §2 shape: Ollama as the lead example) -----------

const LIST: PersonaListResult = {
  personas: [
    { id: "deepseek-native", displayName: "DeepSeek Native", source: "builtin", layers: "headers+prompt", editable: false },
    { id: "alpha", displayName: "Alpha", source: "global", layers: "headers", editable: true },
  ],
};

const card = (over: Partial<ProviderCard> = {}): ProviderCard => ({
  provider: "ollama",
  label: "Ollama",
  status: "ready",
  keySource: null,
  endpoint: "http://localhost:11434/v1",
  baseUrl: "http://localhost:11434/v1",
  defaultModel: "qwen3:8b",
  custom: true,
  keyless: true,
  preset: "ollama",
  models: [{ name: "qwen3:8b", contextLength: 131072 }],
  ...over,
});

/** A keyed cloud registry row — the delete-key + keyless-echo pins. */
const CLOUD: ProviderCard = {
  provider: "my-gateway",
  label: "My Gateway",
  status: "ready",
  keySource: "credentials",
  endpoint: "https://gw.example.com/v1",
  baseUrl: "https://gw.example.com/v1",
  defaultModel: "m-x",
  custom: true,
  defaultContextLength: 131072,
  reasoningFormat: "deepseek",
  models: [{ name: "m-x", contextLength: 64000 }],
};

const CATALOG = [
  { name: "qwen3:8b", contextLength: 131072 },
  { name: "qwen3:32b" },
  { name: "llama3.3:70b", contextLength: 131072 },
];

// --- helpers -------------------------------------------------------------------

type Spy = ReturnType<typeof vi.fn>;

const flush = async (): Promise<void> => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
};

const btnByText = (scope: HTMLElement, text: string): HTMLButtonElement => {
  const b = [...scope.querySelectorAll("button")].find((x) => x.textContent === text);
  if (b === undefined) throw new Error(`button "${text}" missing`);
  return b as HTMLButtonElement;
};
const btnByTextLenient = (scope: HTMLElement, text: string): HTMLButtonElement | undefined =>
  [...scope.querySelectorAll("button")].find((x) => x.textContent === text) as HTMLButtonElement | undefined;

const click = (el: HTMLElement): void => {
  act(() => {
    el.click();
  });
};

const type = (el: HTMLInputElement, text: string): void => {
  act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

const selectOption = (el: HTMLSelectElement, value: string): void => {
  act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, "value")?.set?.call(el, value);
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
};

interface FakeOpts {
  readonly listModels?: { ok: true; models: readonly { name: string; contextLength?: number }[] } | { ok: false; state: string; message: string };
  readonly saveProvider?: { ok: false; error: string };
  readonly deleteKey?: { provider: string; deleted: boolean; keyCount: number };
}

interface Harness {
  readonly client: Record<string, Spy>;
  readonly container: HTMLElement;
  readonly notify: Spy;
  readonly refresh: Spy;
}

async function render(
  elCard: ProviderCard | null,
  opts: {
    readonly models?: readonly string[];
    readonly opts?: FakeOpts;
    readonly draftId?: string;
  } = {},
): Promise<Harness> {
  const listModelsMock = vi.fn(() => Promise.resolve(opts.opts?.listModels ?? { ok: true as const, models: CATALOG }));
  const saveProviderMock =
    opts.opts?.saveProvider !== undefined
      ? vi.fn(() => Promise.resolve(opts.opts!.saveProvider))
      : vi.fn(() => Promise.resolve({ ok: true as const, provider: elCard?.provider ?? "new" }));
  const client = {
    personaList: vi.fn(() => Promise.resolve(LIST)),
    settingsSaveProvider: saveProviderMock,
    settingsSaveKey: vi.fn(() => Promise.resolve({ provider: elCard?.provider ?? "new", saved: true, keyCount: 3 })),
    settingsDeleteKey: vi.fn(() => Promise.resolve(opts.opts?.deleteKey ?? { provider: elCard?.provider ?? "new", deleted: true, keyCount: 2 })),
    settingsTestConnection: vi.fn(() => Promise.resolve({ ok: true, state: "ok", message: "连接成功" })),
    submit: vi.fn(() => Promise.resolve("started")),
    settingsSet: vi.fn(() => Promise.resolve({ key: "", saved: true })),
    settingsListModels: listModelsMock,
  };
  const notify = vi.fn();
  const refresh = vi.fn();
  const container = mount(
    <ProviderDetail
      client={client as unknown as WudaoClientType}
      card={elCard}
      draftId={opts.draftId}
      models={opts.models ?? (elCard !== null && elCard.defaultModel !== "" ? [elCard.defaultModel] : [])}
      notify={notify}
      refresh={refresh}
    />,
  );
  await flush();
  return { client, container, notify, refresh };
}

// --- §2 the single form --------------------------------------------------------

describe("§2 单一表单 — the two doors are gone", () => {
  it("no 「编辑」 and no 「配置模型」 button anywhere in the modal", async () => {
    const h = await render(card());
    const texts = [...h.container.querySelectorAll("button")].map((b) => b.textContent);
    expect(texts).not.toContain("编辑");
    expect(texts).not.toContain("配置模型");
    expect(texts).not.toContain("保存修改"); // the edit-mode commit edge is gone too
    expect(texts).not.toContain("取消编辑");
  });

  it("opens AS the form: name/endpoint/wire/Key controls are present and ENABLED (no read mode)", async () => {
    const h = await render(card());
    expect((h.container.querySelector("input.detail-label-input") as HTMLInputElement).disabled).toBe(false);
    expect((h.container.querySelector("input.detail-baseurl") as HTMLInputElement).disabled).toBe(false);
    expect((h.container.querySelector("select.detail-wire") as HTMLSelectElement).disabled).toBe(false);
    expect((h.container.querySelector("input.key-input") as HTMLInputElement).disabled).toBe(false);
    // Footer is [取消] [保存] — the single commit edge.
    expect(btnByText(h.container, "保存")).toBeTruthy();
    expect(btnByText(h.container, "取消")).toBeTruthy();
  });
});

// --- the four model-editing paths (absorbed from ModelConfigModal) -------------

/** 用户指令 12-17：走菜单展开手动输入行（次级路径的标准入口——拉取菜单的
 *  「手动输入…」退路）。前置：拉取一次（fake client 秒回目录）。 */
const openManualLane = async (h: Harness): Promise<void> => {
  click(btnByText(h.container, "拉取模型 ▾"));
  await flush();
  click(btnByText(h.container, "手动输入…"));
  await flush();
};

describe("§2 模型 — 拉取先行 / 手动退路 / 删除 / 保存载荷", () => {
  // 用户指令 12-17 的地基钉：添加行默认退役——无模型时零空输入框在场，
  // 只有「拉取模型 ▾」入口钮（有模型时同样退役，见下一钉）。
  it("无模型时零空输入框在场——只显示「拉取模型」入口钮", async () => {
    const h = await render(card({ models: [], defaultModel: "" }));
    expect(h.container.querySelector(".model-add")).toBeNull();
    expect(h.container.querySelectorAll(".model-add input").length).toBe(0);
    expect(h.container.querySelector("input[aria-label='模型名称']")).toBeNull();
    expect(h.container.querySelector("input[aria-label='上下文窗口']")).toBeNull();
    const entry = h.container.querySelector("button.model-pull-toggle") as HTMLButtonElement;
    expect(entry).not.toBeNull();
    expect(entry.textContent).toBe("拉取模型 ▾");
  });

  it("有模型时添加行同样默认退役——入口是「拉取模型 ▾」钮", async () => {
    const h = await render(card());
    expect(h.container.querySelector(".model-add")).toBeNull();
    expect(btnByText(h.container, "拉取模型 ▾")).toBeTruthy();
  });

  it("manual add（次级路径）：菜单「手动输入…」展开手输行；＋ 成行且行收回", async () => {
    const h = await render(card({ models: [], defaultModel: "" }));
    await openManualLane(h);
    type(h.container.querySelector(".model-add-name") as HTMLInputElement, "llama3.3:70b");
    click(btnByText(h.container, "＋"));
    await flush();
    expect(h.container.querySelectorAll(".model-row").length).toBe(1);
    expect((h.container.querySelector(".model-row .model-row-name") as HTMLInputElement).value).toBe("llama3.3:70b");
    // 提交后收回：添加行随提交退场（用户指令 12-17 的「然后再展示在已添加
    // 模型中」——加完就回拉取先行的默认形）。
    expect(h.container.querySelector(".model-add")).toBeNull();
  });

  it("拉取模型 ▾ opens the catalog menu; picking a candidate appends the row DIRECTLY (its contextLength rides)", async () => {
    const h = await render(card({ models: [], defaultModel: "" }));
    click(btnByText(h.container, "拉取模型 ▾"));
    await flush();
    expect(h.container.querySelector(".model-pull-menu")).not.toBeNull();
    // 用户指令 12-17：菜单含「手动输入…」退路（次级路径不丢）。
    expect(btnByText(h.container, "手动输入…")).toBeTruthy();
    // The catalog renders; the configured set is the LIVE rows (empty here).
    const opts = [...h.container.querySelectorAll(".model-pull-menu .model-pull-opt")] as HTMLButtonElement[];
    expect(opts.map((o) => o.querySelector(".model-pull-opt-name")?.textContent)).toEqual([
      "qwen3:8b",
      "qwen3:32b",
      "llama3.3:70b",
    ]);
    click(opts[2] as HTMLElement); // llama3.3:70b — the catalog carries 131072
    await flush();
    // 选候选即成行——不经添加行、不再需要 ＋（contextLength 直接随行）。
    expect(h.container.querySelectorAll(".model-row").length).toBe(1);
    expect((h.container.querySelector(".model-row .model-row-name") as HTMLInputElement).value).toBe("llama3.3:70b");
    expect((h.container.querySelector(".model-row .model-row-ctx") as HTMLInputElement).value).toBe("131072");
    // 菜单随选中收起。
    expect(h.container.querySelector(".model-pull-menu")).toBeNull();
  });

  it("pull menu marks already-configured models disabled + 「已配置」(pin restored from the deleted modal test)", async () => {
    // model-config-modal.test.tsx pinned this and its replacement did not:
    // pulling /models on a row that already carries qwen3:8b must NOT let the
    // user add it twice — the option is disabled and tagged.
    const h = await render(card()); // card carries qwen3:8b already
    click(btnByText(h.container, "拉取模型 ▾"));
    await flush();
    const opts = [...h.container.querySelectorAll(".model-pull-menu .model-pull-opt")] as HTMLButtonElement[];
    const names = opts.map((o) => o.querySelector(".model-pull-opt-name")?.textContent);
    const byName = new Map(names.map((n, i) => [n, opts[i]!]));
    expect(byName.get("qwen3:8b")?.disabled).toBe(true);
    expect(byName.get("qwen3:8b")?.querySelector(".model-pull-opt-tag")?.textContent).toBe("已配置");
    // A not-yet-configured entry stays pickable and untagged.
    expect(byName.get("llama3.3:70b")?.disabled).toBe(false);
    expect(byName.get("llama3.3:70b")?.querySelector(".model-pull-opt-tag")).toBeNull();
  });

  it("saving a preset row with NO defaultModel echoes the FIRST model row as defaultModel", async () => {
    // The preset mint leaves defaultModel absent; the resolver falls back to
    // catalog[0]. The form's row order is the user's preference order, so a
    // save must materialize it — otherwise reordering rows in the form would
    // never change the default.
    const h = await render(card({ models: [], defaultModel: "" }));
    await openManualLane(h);
    type(h.container.querySelector(".model-add-name") as HTMLInputElement, "alpha-model");
    click(btnByText(h.container, "＋"));
    // 第二条经同一菜单退路（提交后手输行已收回）。
    await openManualLane(h);
    type(h.container.querySelector(".model-add-name") as HTMLInputElement, "beta-model");
    click(btnByText(h.container, "＋"));
    await flush();
    click(btnByText(h.container, "保存"));
    await flush();
    const payload = (h.client["settingsSaveProvider"]!.mock.calls as unknown as [string, Record<string, unknown>][])[0]?.[1];
    expect(payload?.["defaultModel"]).toBe("alpha-model");
    expect(payload?.["models"]).toEqual([{ name: "alpha-model" }, { name: "beta-model" }]);
  });

  it("deleting the row that WAS the default makes the next surviving row the default (no dangling model)", async () => {
    // Before the membership check the saved default survived a row deletion:
    // the registry then ran a model the endpoint no longer offers — a 404 the
    // user cannot explain from the form they just edited.
    const h = await render(card({
      models: [{ name: "alpha-model" }, { name: "beta-model" }],
      defaultModel: "alpha-model",
    }));
    // Remove the first (default) row.
    click(h.container.querySelectorAll(".model-row .model-remove")[0] as HTMLButtonElement);
    await flush();
    click(btnByText(h.container, "保存"));
    await flush();
    const payload = (h.client["settingsSaveProvider"]!.mock.calls as unknown as [string, Record<string, unknown>][])[0]?.[1];
    expect(payload?.["models"]).toEqual([{ name: "beta-model" }]);
    expect(payload?.["defaultModel"]).toBe("beta-model"); // moved to the survivor
  });

  it("a default that is STILL in the catalog is preserved verbatim (no gratuitous rewrite)", async () => {
    const h = await render(card({
      models: [{ name: "alpha-model" }, { name: "beta-model" }],
      defaultModel: "beta-model",
    }));
    click(btnByText(h.container, "保存"));
    await flush();
    const payload = (h.client["settingsSaveProvider"]!.mock.calls as unknown as [string, Record<string, unknown>][])[0]?.[1];
    expect(payload?.["defaultModel"]).toBe("beta-model");
  });

  it("I1 key ladder: a PASTED key rides the /models pull (unsaved paste tests itself)", async () => {
    // Deleted with model-config-modal.test.tsx and not re-pinned anywhere:
    // the pull must forward the typed-but-unsaved key, or a user who pastes a
    // key and immediately pulls would probe with the STORED (wrong) one.
    const h = await render(card({ models: [], defaultModel: "" }));
    type(h.container.querySelector("input.key-input") as HTMLInputElement, "sk-pasted-unsaved");
    click(btnByText(h.container, "拉取模型 ▾"));
    await flush();
    expect(h.client["settingsListModels"]).toHaveBeenCalledWith("ollama", { key: "sk-pasted-unsaved" });
  });

  it("pull failure degrades — the error renders in place AND the menu keeps the 「手动输入…」 escape", async () => {
    const h = await render(card({ models: [], defaultModel: "" }), {
      opts: { listModels: { ok: false, state: "missing-key", message: "未配置 API Key" } },
    });
    click(btnByText(h.container, "拉取模型 ▾"));
    await flush();
    const err = h.container.querySelector(".model-pull-error");
    expect(err).not.toBeNull();
    expect(err?.getAttribute("data-state")).toBe("missing-key");
    expect(err?.textContent).toContain("未配置 API Key");
    // 用户指令 12-17：拉取失败（端点无 /models）时菜单给「手动输入…」退路
    // ——能力不丢；手输行照常可用。
    click(btnByText(h.container, "手动输入…"));
    await flush();
    type(h.container.querySelector(".model-add-name") as HTMLInputElement, "manual-model");
    expect(btnByText(h.container, "＋").disabled).toBe(false);
  });

  it("row delete: the row's ✕ removes it", async () => {
    const h = await render(card());
    expect(h.container.querySelectorAll(".model-row").length).toBe(1);
    click(h.container.querySelector(".model-row .model-remove") as HTMLButtonElement);
    await flush();
    expect(h.container.querySelectorAll(".model-row").length).toBe(0);
  });

  it("save payload carries the model list (name + contextLength)", async () => {
    const h = await render(card());
    click(btnByText(h.container, "保存"));
    await flush();
    expect(h.client["settingsSaveProvider"]).toHaveBeenCalledWith(
      "ollama",
      expect.objectContaining({ models: [{ name: "qwen3:8b", contextLength: 131072 }] }),
    );
  });

  it("save payload ECHOES keyless + preset (the server replaces the registry row wholesale)", async () => {
    const h = await render(card());
    click(btnByText(h.container, "保存"));
    await flush();
    const payload = (h.client["settingsSaveProvider"]!.mock.calls as unknown as [string, Record<string, unknown>][])[0]?.[1];
    expect(payload).toMatchObject({ keyless: true, preset: "ollama", baseUrl: "http://localhost:11434/v1" });
  });
});

// --- §2.5 the switch button — 弧 G ④ 追加裁定：退役（缺席钉）--------------------
// 用户裁定原话「不能决定是否使用是否替换当前」覆盖这枚钮；spec 写明使用/切换
// 的唯一入口 = 输入框模型选择器。旧三钉（非当前可点提交 /provider、空模型
// 禁用、当前供应商不渲染）反转为：任何模式下钮都不在场，submit 永不从本弹
// 窗发出。
describe("§2.5 切换到该供应商 — 弧 G ④ 追加：退场（纯信息维护）", () => {
  it("no switch button in ANY mode (edit, non-current, model-less, or create); submit never fires", async () => {
    const h = await render(card());
    expect(btnByTextLenient(h.container, "切换到该供应商")).toBeUndefined();
    expect(h.container.querySelectorAll("button.detail-switch").length).toBe(0);
    expect(h.client["submit"]).not.toHaveBeenCalled();
    // Model-less rows change nothing — the old needs-model gate is gone with
    // the button itself.
    const bare = await render(card({ models: [], defaultModel: "" }), { models: [] });
    expect(btnByTextLenient(bare.container, "切换到该供应商")).toBeUndefined();
    // Create mode: same shape.
    const created = await render(null, { draftId: "new-switch" });
    expect(btnByTextLenient(created.container, "切换到该供应商")).toBeUndefined();
  });
});

// --- §4.3 delete key -----------------------------------------------------------

describe("§4.3 删除 Key", () => {
  it("confirm flow: 删除 Key → 确认删除 calls settingsDeleteKey and refreshes", async () => {
    const h = await render({ ...CLOUD });
    click(btnByText(h.container, "删除 Key"));
    await flush();
    // Two-step confirm: the actual op fires only on 确认删除.
    expect(h.client["settingsDeleteKey"]).not.toHaveBeenCalled();
    expect(h.container.querySelector(".confirm-row")).not.toBeNull();
    click(btnByText(h.container, "确认删除"));
    await flush();
    expect(h.client["settingsDeleteKey"]).toHaveBeenCalledWith("my-gateway");
    expect(h.refresh).toHaveBeenCalled();
  });

  it("holding only an env key offers NO 删除 Key (the file is not ours to edit)", async () => {
    const h = await render({ ...CLOUD, keySource: "env" });
    expect(btnByTextLenient(h.container, "删除 Key")).toBeUndefined();
  });

  it("a keyless provider's Key row does not demand a key (placeholder/optional wording)", async () => {
    const h = await render(card({ keySource: null, keyless: true }));
    const input = h.container.querySelector("input.key-input") as HTMLInputElement;
    expect(input.placeholder).toContain("可选");
  });
});

// --- create mode (absorbed from NewProviderDetail) -----------------------------

describe("create mode — the same component, card === null + draftId", () => {
  it("renders the id field and saves-as-creates through settingsSaveProvider", async () => {
    const h = await render(null, { draftId: "new-0" });
    const id = h.container.querySelector("input.add-id") as HTMLInputElement;
    expect(id).not.toBeNull();
    type(id, "my-new-gw");
    type(h.container.querySelector("input.detail-baseurl") as HTMLInputElement, "https://new.example.com/v1");
    click(btnByText(h.container, "保存"));
    await flush();
    expect(h.client["settingsSaveProvider"]).toHaveBeenCalledWith(
      "my-new-gw",
      expect.objectContaining({ baseUrl: "https://new.example.com/v1" }),
    );
  });

  it("save stays disabled until BOTH id and baseUrl are non-empty", async () => {
    const h = await render(null, { draftId: "new-1" });
    expect(btnByText(h.container, "保存").disabled).toBe(true);
    type(h.container.querySelector("input.add-id") as HTMLInputElement, "half-gw");
    expect(btnByText(h.container, "保存").disabled).toBe(true); // baseUrl still empty
    type(h.container.querySelector("input.detail-baseurl") as HTMLInputElement, "https://half.example.com/v1");
    expect(btnByText(h.container, "保存").disabled).toBe(false);
  });

  it("create mode offers NO switch button and NO delete-provider button", async () => {
    const h = await render(null, { draftId: "new-2" });
    expect(btnByTextLenient(h.container, "切换到该供应商")).toBeUndefined();
    expect(btnByTextLenient(h.container, "删除供应商")).toBeUndefined();
    expect(btnByTextLenient(h.container, "删除 Key")).toBeUndefined();
  });
});

// --- preserved binding rows (persona / effort): the form is not a regression ---

describe("preserved rows", () => {
  it("the builtin's fixed protocol still echoes via the save payload (no selector on a builtin)", async () => {
    const h = await render({
      provider: "anthropic",
      label: "anthropic",
      status: "ready",
      keySource: "env",
      endpoint: "https://api.anthropic.com",
      defaultModel: "claude-sonnet-5",
      custom: false,
      wire: "anthropic",
      models: [],
    });
    expect(h.container.querySelector("select.detail-wire")).toBeNull(); // fixed text, not a picker
    expect(h.container.querySelector(".detail-wire-fixed")?.textContent).toContain("Anthropic");
    click(btnByText(h.container, "保存"));
    await flush();
    const payload = (h.client["settingsSaveProvider"]!.mock.calls as unknown as [string, Record<string, unknown>][])[0]?.[1];
    expect(payload?.["wire"]).toBe("anthropic"); // echoed verbatim
  });

  it("persona binding round-trips (follow-global omits the key)", async () => {
    const h = await render({ ...CLOUD });
    const sel = h.container.querySelector('select[aria-label="Persona 绑定"]') as HTMLSelectElement;
    expect(sel.value).toBe(""); // CLOUD has no persona → follow-global
    expect([...sel.querySelectorAll("option")].map((o) => (o as HTMLOptionElement).value)).toEqual([
      "", "deepseek-native", "alpha", "::none",
    ]);
    selectOption(sel, "::none");
    click(btnByText(h.container, "保存"));
    await flush();
    const payload = (h.client["settingsSaveProvider"]!.mock.calls as unknown as [string, Record<string, unknown>][])[0]?.[1];
    expect(payload?.["persona"]).toBeNull();
  });
});

// 2026-12-03 §1 — 弹框三段式结构钉（Task 9）。jsdom 无布局：可钉的是 DOM
// 结构本身——.provider-detail 变成「体 (.pvd-body，唯一滚动区) + 尾
// (.pvd-foot，恒可见)」两段，保存/取消 在尾里、绝不嵌在滚动区里（否则
// 小窗里尾会被长模型列表顶出视口，保存不可达）。
describe("2026-12-03 §1 — 三段式：尾在滚动区外", () => {
  it("保存/取消 在 .pvd-foot 内，且不嵌在 .pvd-body（唯一滚动区）里", async () => {
    const h = await render(card());
    const body = h.container.querySelector(".pvd-body") as HTMLElement | null;
    const foot = h.container.querySelector(".pvd-foot") as HTMLElement | null;
    expect(body).not.toBeNull();
    expect(foot).not.toBeNull();
    // 尾里有完整的提交排：保存 + 取消。
    expect(foot!.querySelector("button.detail-save")).not.toBeNull();
    expect(foot!.querySelector("button.detail-cancel")).not.toBeNull();
    // 结构律：滚动区不含提交排（contains 抓嵌套，不只是直接子级）。
    expect(body!.contains(foot!)).toBe(false);
    expect(body!.querySelector("button.detail-save")).toBeNull();
    expect(body!.querySelector("button.detail-cancel")).toBeNull();
    // 表单组在滚动区里（体确实承载了会溢出的内容）。
    expect(body!.querySelectorAll(".detail-group").length).toBeGreaterThan(0);
    expect(body!.querySelector(".model-manager")).not.toBeNull();
  });
});

// 2026-12-03 Task 10 — 交互打磨：保存滚顶 / 测试结果固定槽 / 拉取菜单限高。
// jsdom 没有布局也没有 Element.prototype.scrollTo（node 实测 undefined），
// 滚顶的调用面靠在 .pvd-body 元素上装一个 spy 函数来钉。
describe("2026-12-03 Task 10 — 保存滚顶 / 测试结果固定槽 / 拉取菜单限高", () => {
  const spyScrollTo = (scope: HTMLElement): ReturnType<typeof vi.fn> => {
    const body = scope.querySelector(".pvd-body") as HTMLElement | null;
    expect(body).not.toBeNull();
    const scrollTo = vi.fn();
    body!.scrollTo = scrollTo as unknown as HTMLElement["scrollTo"];
    return scrollTo;
  };

  it("编辑保存成功 → 表单体滚回顶部（弹窗保持打开，顶部的反馈看得见）", async () => {
    const h = await render(card());
    const scrollTo = spyScrollTo(h.container);
    click(btnByText(h.container, "保存"));
    await flush();
    expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
  });

  it("新增保存成功 → 同样滚回顶部", async () => {
    const h = await render(null, { draftId: "new-scroll" });
    type(h.container.querySelector("input.add-id") as HTMLInputElement, "scroll-gw");
    type(h.container.querySelector("input.detail-baseurl") as HTMLInputElement, "https://scroll.example.com/v1");
    const scrollTo = spyScrollTo(h.container);
    click(btnByText(h.container, "保存"));
    await flush();
    expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
  });

  it("「测试连接」结果行在固定槽位：槽常在（空也预留），verdict 落进槽里", async () => {
    const h = await render(card());
    const slot = h.container.querySelector(".test-result-slot") as HTMLElement | null;
    expect(slot).not.toBeNull(); // 探测之前槽就存在（min-height 已占位）
    expect(slot!.querySelector(".test-result")).toBeNull(); // 且为空
    click(btnByText(h.container, "测试连接"));
    await flush();
    const verdict = h.container.querySelector(".test-result-slot .test-result");
    expect(verdict).not.toBeNull(); // 结果渲染在槽里，不再顶开下方字段
    expect(verdict?.textContent).toContain("连接成功");
    // decl 钉：预留一整行结果的高度（选择常驻预留而非「有结果才撑开」——
    // 后者会在 verdict 首次出现时重新引入本槽要消除的那一次顶开）。
    expect(decl(".test-result-slot", "min-height")).toBe("2.5rem");
  });

  it("拉取菜单限高自带滚动（16rem 帽，OpenRouter 级目录不撑爆弹框）", () => {
    expect(decl(".model-pull-menu", "max-height")).toBe("16rem");
    expect(decl(".model-pull-menu", "overflow-y")).toBe("auto");
  });
});

// --- 弧 G ④ — Provider 页纯 CRUD（源缺席钉）-------------------------------------
// 用户裁定：Provider 编辑页只维护供应商/模型信息（增删改查/拉取/密钥/端
// 点），不能决定使用/切换——「当前」徽标、「使用」钮、「☆ 设为默认」从明
// 细弹窗模型行退场；使用决策唯一入口=会话面模型选择器。源缺席钉照
// walkthrough-146-arc-c.test.tsx 的 srcOf() 手法；DOM 级缺席钉在
// provider-detail.test.tsx 的模型行套件。
const srcOf = (rel: string): string => readFileSync(join(import.meta.dirname, "..", "src", rel), "utf8");

describe("弧 G ④ — 模型行无「当前/使用/☆ 设为默认」——纯信息维护", () => {
  it("「当前」「使用」「设为默认」字符串族在明细表单源缺席", () => {
    const src = srcOf("components/provider-detail-form.tsx");
    expect(src).not.toMatch(/当前会话正在使用/);
    expect(src).not.toMatch(/设为默认/);
    expect(src).not.toContain("onUseRow");
    expect(src).not.toContain("onSetBootDefault");
    // ModelSelector ☆ footer 仍在（使用决策的会话面入口未动）
    const ms = srcOf("components/ModelSelector.tsx");
    expect(ms).toContain("设为默认");
  });

  it("弧 G ④ 追加裁定：「切换到该供应商」钮在明细两源文件缺席（含 props 链）", () => {
    // 用户裁定原话「不能决定是否使用是否替换当前」覆盖顶部切换钮；spec：
    // 使用/切换的唯一入口 = 输入框模型选择器。currentProvider 缝随之整链拆除。
    for (const rel of ["components/provider-detail-form.tsx", "components/ProviderDetail.tsx", "components/ProviderTab.tsx"]) {
      const s = srcOf(rel);
      expect(s).not.toContain("切换到该供应商");
      expect(s).not.toContain("detail-switch");
    }
    expect(srcOf("components/ProviderDetail.tsx")).not.toContain("currentProvider");
    expect(srcOf("components/ProviderTab.tsx")).not.toContain("currentProvider={currentProvider}");
  });
});

// --- 弧 G 终审修 — 三轨模板 decl 钉（状态槽退场后无 9rem 死轨）------------------
// Task 5 删 .model-row-state 后模板若仍四轨：✕ 被顶进 9rem 第三轨起始、
// 1.9rem 末轨全空（错位 + ~10rem 死空间）。grid-template-columns 声明整值
// 钉死三轨，防回潮；添加行同模板、按钮簇起轨随迁 2/-1。
describe("弧 G 终审修 — 模型行/添加行三轨模板（无 9rem 死轨）", () => {
  it("decl 钉：.model-row / .model-add 模板整值三轨", () => {
    expect(decl(".model-row", "grid-template-columns")).toBe("minmax(0, 1fr) 8rem 1.9rem");
    expect(decl(".model-add", "grid-template-columns")).toBe("minmax(0, 1fr) 8rem 1.9rem");
  });

  it("decl 钉：拉取/＋ 按钮簇起轨 2（三轨下占 ctx+✕ 两轨宽，自动排次行）", () => {
    expect(decl(".model-add-actions", "grid-column")).toBe("2 / -1");
  });
});
