// ProviderDetail — 2026-12-01 provider-page rebuild §2: the modal IS the form.
//
// The user's complaint (原话): 点击供应商弹出的卡片，有一个「配置模型」和「编辑」
// 按钮，用户很奇怪该点哪一个，**操作入口必须唯一**. Two edit doors existed —
// 「编辑」 opened an inline read/edit toggle, 「配置模型」 opened a SECOND modal
// (ModelConfigModal) that owned the model rows. Each carried its own draft /
// save / mirror machinery. Both are DELETED: this component owns every field,
// always editable, and the models are an inline row list (manual add + the
// 「拉取 ▾」 /models pull) absorbing what ModelConfigModal did.
//
// Shape (§2.2):
//   接入   名称 / 端点 / 协议 / API Key (+ 删除 Key on a credentials key)
//   模型   row list (name + ctx per row, ☆ 使用 ✕) + an add row
//   行为   Persona 绑定 / 推理档绑定
//   footer [取消] [保存]; top 「切换到该供应商」 (non-current, non-empty models)
//
// 2026-12-03 §1 三段式: the form root became 体+尾 two segments — every form
// group rides .pvd-body (the dialog's ONLY scroll region), the commit row
// rides .pvd-foot (fixed, forever reachable); the identity head + switch
// button sit above the body, outside the scroll.
//
// Create and edit are the SAME component (§2.4): card === null → the create
// form (id + 推理格式 rows appear), 保存 = creates. ProviderTab keys it and
// feeds onClose / onCreated.
//
// The four-layer context discipline is untouched: `clean` is the F4 guard — a
// fresh server snapshot re-seeds the drafts only while they carry no unsaved
// edits; a success flips clean and the post-save refresh re-seeds. Runtime
// state (AgentState analogue) stays here; persistence is the server's.
import { useEffect, useRef, useState } from "react";
import type { PersonaSummary, ProviderCard, TestConnectionResult, UiClient } from "../protocol.js";
import { isSwitchableModel, modelPickCommand } from "../protocol.js";
import { PERSONA_LAYER_CHOICES, qualifyPersonaSpec, splitPersonaSpec } from "../persona-schema.js";
// 模型行的即时动作（☆ 使用）保持行内即时生效（§2.6:不参与保存）。
import { DOT_TEXT, KEY_SOURCE_TEXT } from "./ProviderTab.js";
import {
  EFFORT_FOLLOW_GLOBAL,
  EFFORT_FORCED_NONE,
  EFFORT_LEVELS,
  PERSONA_FOLLOW_GLOBAL,
  PERSONA_FORCED_NONE,
  REASONING_FORMATS,
  WIRE_OPTIONS,
  type DetailDraft,
  draftOf,
  errText,
  modelsPayload,
  wireLabel,
} from "./provider-detail-fields.js";
import { Icon } from "./Icon.js";

/** One /models catalog entry — the pull menu's row. */
interface PullCandidate {
  readonly name: string;
  readonly contextLength?: number;
}

const EMPTY_DRAFT: DetailDraft = {
  label: "",
  baseUrl: "",
  rows: [],
  wire: "",
  persona: undefined,
  effort: undefined,
};

export function ProviderDetail({
  client,
  card,
  draftId,
  models,
  currentProvider,
  currentModel,
  defaultModel,
  notify,
  refresh,
  onClose,
  onCreated,
}: {
  client: UiClient;
  /** The selected card — null in CREATE mode (draftId identifies the draft). */
  card: ProviderCard | null;
  /** The create draft's client-side id (only meaningful when card === null). */
  draftId?: string;
  /** The probe model list (cardModels: the driver's /model choices for this
   *  provider + the profile default). 测试连接's model pick rides it; the
   *  switch button's enable gate reads its emptiness (§2.5). */
  models: readonly string[];
  /** The live identity (status.model wins over settings.current). */
  currentProvider: string | undefined;
  currentModel: string;
  /** The configured BOOT default (settings.defaultModel) — the ☆/★ marks. */
  defaultModel?: { readonly provider: string; readonly model: string } | null;
  notify: (text: string) => void;
  refresh: () => void;
  /** Closes the hosting dialog (取消 / a create's success hand-off). */
  onClose?: () => void;
  /** Create success: hand the new id to the parent (select + drop the draft). */
  onCreated?: (id: string) => void;
}): React.JSX.Element {
  const isCreate = card === null;
  const [draft, setDraft] = useState<DetailDraft>(() => (card !== null ? draftOf(card) : EMPTY_DRAFT));
  // Create-only identity + format (edit mode echoes the card's reasoningFormat).
  const [newId, setNewId] = useState("");
  const [newFormat, setNewFormat] = useState("none");
  // F4 guard: drafts mirror a server snapshot exactly while clean; any local
  // edit flips this off and a fresh snapshot then never re-seeds.
  const [clean, setClean] = useState(true);
  const [pending, setPending] = useState<"save" | "del" | null>(null);
  const [keyDraft, setKeyDraft] = useState("");
  const [keyPending, setKeyPending] = useState<"save" | "test" | null>(null);
  const [testResult, setTestResult] = useState<TestConnectionResult | null>(null);
  const [confirmDeleteKey, setConfirmDeleteKey] = useState(false);
  // persona-settings T7 — the binding dropdown's rows (null = not loaded/failed:
  // the selector degrades to its two sentinels, which never need the list).
  const [personas, setPersonas] = useState<readonly PersonaSummary[] | null>(null);
  const [personaLayer, setPersonaLayer] = useState<string>(() =>
    card !== null && typeof card.persona === "string" ? splitPersonaSpec(card.persona).layer : "",
  );
  // §2 model manager: the add row + the /models pull lanes (absorbed from
  // ModelConfigModal). The rows themselves live in draft.rows.
  const [newName, setNewName] = useState("");
  // A catalog pick's contextLength, carried into the row the pick appends (the
  // user can still edit it on the row afterward). Reset with the add row.
  const [newCtx, setNewCtx] = useState("");
  const [pullOpen, setPullOpen] = useState(false);
  const [pool, setPool] = useState<readonly PullCandidate[] | null>(null);
  const [pullError, setPullError] = useState<{ readonly state: string; readonly message: string } | null>(null);
  const [pulling, setPulling] = useState(false);
  // 2026-12-03 §1 — the three-segment modal's scroll region (.pvd-body): the
  // ONLY overflow in the dialog. Task 10 reads it: 保存成功后滚回顶部，让
  // 弹窗保持打开时顶部的反馈/刚落库的行看得见。
  const bodyRef = useRef<HTMLDivElement>(null);
  // 2026-12-03 Task 10 — jsdom (and older engines) lack element-level
  // scrollTo; the save branch must not let a missing scroll helper fail the
  // save's own success path (real bug caught by provider-tab's suites:
  // "bodyRef.current?.scrollTo is not a function" aborted the notify/refresh).
  const bodyToTop = (): void => {
    const el = bodyRef.current;
    if (el === null) return;
    if (typeof el.scrollTo === "function") el.scrollTo({ top: 0 });
    else el.scrollTop = 0;
  };

  useEffect(() => {
    let alive = true;
    client
      .personaList()
      .then((r) => {
        if (alive) setPersonas(r.personas);
      })
      .catch(() => {
        /* degraded — the sentinel states still round-trip */
      });
    return () => {
      alive = false;
    };
  }, [client]);

  // A fresh settings snapshot (the post-save refresh) re-seeds the drafts from
  // the server's truth, but only while they carry no unsaved edits (F4). The
  // card identity changes only on a re-fetch; a create draft never re-seeds.
  useEffect(() => {
    if (card !== null && clean) {
      setDraft(draftOf(card));
      setPersonaLayer(typeof card.persona === "string" ? splitPersonaSpec(card.persona).layer : "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the guard reads
    // the CURRENT clean flag per card change; re-running on its flips is the
    // exact bug this comment exists for.
  }, [card]);

  /** Every draft mutation routes here — it marks the drafts dirty (F4). */
  const editDraft = (f: (d: DetailDraft) => DetailDraft): void => {
    setClean(false);
    setDraft(f);
  };

  /** 取消 — close the hosting dialog, discarding the drafts (a fresh open
   *  re-seeds from the server; a create draft costs nothing). */
  const cancel = (): void => {
    onClose?.();
  };

  // iter3: the key lanes. A pasted key commits through the single 保存; 测试连接
  // is a probe; 删除 Key (confirm) removes the stored credentials-file key.
  const testConnection = (): void => {
    const key = keyDraft.trim();
    // 新建（尚未保存）：走草稿探活——零落盘，协议自动识别。
    if (isCreate) {
      const baseUrl = draft.baseUrl.trim();
      if (baseUrl === "") return;
      const firstModel = draft.rows[0]?.name.trim() ?? "";
      setKeyPending("test");
      client
        .settingsProbeDraft({
          baseUrl,
          // 新建时 id 可能已与某个已存 provider 同名——把 id 传下去，草稿没填
          // Key 时由 server 侧回落到它的已存凭据（spec §3.4）。
          ...(newId.trim() !== "" ? { provider: newId.trim() } : {}),
          ...(key !== "" ? { key } : {}),
          ...(draft.wire !== "" ? { wire: draft.wire as "openai-chat" | "anthropic" | "responses" } : {}),
          ...(firstModel !== "" ? { model: firstModel } : {}),
        })
        .then((r) => {
          setTestResult(r);
          // 用户裁决（2026-12-09）：探测得 OpenAI → 回写空串（表单的缺省哨兵，
          // providers.json 不写 wire 字段）；anthropic → 回写 "anthropic"。
          if (r.ok && r.detectedWire !== undefined) {
            const wireValue = r.detectedWire === "anthropic" ? "anthropic" : "";
            editDraft((d) => ({ ...d, wire: wireValue }));
          }
          // 2026-12-09 真机反馈（workbuddy）：探活成功但模型列表为空 → 保存后
          // 模型下拉不显示该 provider。探活已在服务端拉过 /models 并逐候选
          // 命中——把命中的模型直接回填进表单的行（已配置过则跳过），用户
          // 点保存即有模型，不再依赖「拉取 → 填入 → 点＋」三步。
          if (r.ok && r.probeModel !== undefined && r.probeModel !== "") {
            const hit = r.probeModel;
            editDraft((d) => {
              if (d.rows.some((row) => row.name.trim() === hit)) return d;
              return { ...d, rows: [...d.rows, { name: hit, ctx: "" }] };
            });
          }
        })
        .catch((e: unknown) => notify(`⚠️ 测试失败：${errText(e)}`))
        .finally(() => setKeyPending(null));
      return;
    }
    if (card === null) return;
    const model = models[0];
    const opts =
      key !== ""
        ? { key, ...(model !== undefined ? { model } : {}) }
        : model !== undefined
          ? { model }
          : undefined;
    setKeyPending("test");
    client
      .settingsTestConnection(card.provider, opts)
      .then((r) => {
        setTestResult(r);
      })
      .catch((e: unknown) => notify(`⚠️ 测试失败：${errText(e)}`))
      .finally(() => setKeyPending(null));
  };

  /** 用户 2026-11-22（OSS PR#4 2416d709 语义移植，2026-12-07）：保存即验证。
   * 向导一直是「先探活、ok 才落盘」(Wizard 的 testConnection)，设置页却直接
   * 写盘、零校验——于是 401 的 Key 存完，卡片照样是配好的。这里对齐，但不
   * 阻塞：Key 先落盘（网络抖动/余额为 0 不该扣留用户的配置），随即用刚存
   * 的 Key 探一次，结论骑测试结果槽并合并成一条回执。写盘失败则只报写盘
   * ——没存进去就无从谈验证。探活通道本身挂了（旧 server / 连接断）也说
   * 「未验证」，不谎称通过，也不谎称保存失败。 */
  const saveKeyThenProbe = (key: string): void => {
    if (card === null) return;
    const provider = card.provider;
    const model = models[0];
    setKeyPending("save");
    client
      .settingsSaveKey(provider, key)
      .then((r) => {
        // The input clears on success: the key lives only in the 0600 file,
        // and nothing in this UI ever reads it back.
        setKeyDraft("");
        // 探活期间保持禁用（同一枚按钮、同一条 pending 道），避免连点重复提交。
        setKeyPending("test");
        return client
          .settingsTestConnection(provider, { key, ...(model !== undefined ? { model } : {}) })
          .then((t) => {
            setTestResult(t);
            notify(
              t.ok
                ? `已保存 ${r.provider} 的 Key(凭据文件现有 ${r.keyCount} 个)· 连接验证通过`
                : `⚠️ 已保存 ${r.provider} 的 Key(现有 ${r.keyCount} 个),但验证未通过：${t.message}`,
            );
          })
          .catch((e: unknown) => {
            notify(`已保存 ${r.provider} 的 Key(现有 ${r.keyCount} 个)—— 未能验证：${errText(e)}`);
          });
      })
      .catch((e: unknown) => notify(`⚠️ 保存失败：${errText(e)}`))
      .finally(() => {
        setKeyPending(null);
        // refresh 到这里才跑：让 card.keySource 落成 credentials，矩阵的
        // 「未配」不会被误留。
        refresh();
      });
  };

  /** 与保存对称的删除道。删除前它并不存在——贴错的 Key 只能被另一个 Key
   * 覆盖，等于永远退不掉。幂等：文件里本来就没有该 id 时 op 回 deleted:false，
   * 不是错误。删完清掉本会话的探活结论（否则结果槽还挂着上一枚 Key 的
   * 判决）。op 只从确认行的「确认删除」出发——按钮本身只开确认。 */
  const deleteKey = (): void => {
    if (card === null) return;
    client
      .settingsDeleteKey(card.provider)
      .then((r) => {
        setTestResult(null);
        if (r.deleted) {
          // 凭证删除失效弧（OSS PR#5 479850ce 语义移植）：回执按
          // liveSessionInvalidated 如实区分——命中说「已中断」（删除对下一
          // 次请求即刻生效），没命中（删 ds 但会话用 glm 自有 Key）说不
          // 受影响，不说「重启/新会话后生效」。
          const sessionHalf = r.liveSessionInvalidated
            ? "当前会话已中断，该 Key 已从下一次请求的解析中移除"
            : "当前会话未用该 Key，不受影响";
          notify(`已删除 ${r.provider} 的 Key(凭据文件现有 ${r.keyCount} 个)。${sessionHalf}`);
        } else {
          notify(`${r.provider} 本来没有 Key`);
        }
        refresh();
      })
      .catch((e: unknown) => notify(`⚠️ 删除失败：${errText(e)}`));
  };

  /** The switch lane (原卡片「应用」的孪生): submit → receipt on success. */
  const submitCommand = (line: string, receipt: string): void => {
    client
      .submit(line)
      .then(() => notify(receipt))
      .catch((e: unknown) => notify(`⚠️ ${errText(e)}`));
  };

  /** ☆ 设为默认 — the ModelSelector footer's exact lane (model.defaultModel). */
  const setBootDefault = (name: string): void => {
    if (card === null) return;
    client
      .settingsSet("model.defaultModel", { provider: card.provider, model: name })
      .then(() => {
        notify(`已设为默认:${card.provider}/${name} —— 下次启动 wudao ui 生效`);
        refresh();
      })
      .catch((e: unknown) => notify(`⚠️ 默认模型保存失败：${errText(e)}`));
  };

  // --- §2 model manager lanes --------------------------------------------------
  const configured = new Set(draft.rows.map((r) => r.name.trim()).filter((n) => n !== ""));
  const trimmedName = newName.trim();
  const canAdd = trimmedName !== "" && !configured.has(trimmedName);

  const addRow = (): void => {
    if (!canAdd) return;
    editDraft((d) => ({ ...d, rows: [...d.rows, { name: trimmedName, ctx: newCtx.trim() }] }));
    setNewName("");
    setNewCtx("");
  };

  const setRow = (i: number, patch: Partial<{ name: string; ctx: string }>): void => {
    editDraft((d) => ({ ...d, rows: d.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) }));
  };

  const removeRow = (i: number): void => {
    editDraft((d) => ({ ...d, rows: d.rows.filter((_, j) => j !== i) }));
  };

  /** The /models pull: the op's key ladder, the failure classifier (state +
   *  message rendered in place), and the first-occurrence-wins dedupe. A
   *  failure NEVER blocks the manual channel — the two add channels are peers. */
  const pull = (): void => {
    if (card === null) return;
    setPulling(true);
    setPullError(null);
    client
      .settingsListModels(card.provider, keyDraft.trim() !== "" ? { key: keyDraft.trim() } : undefined)
      .then((r) => {
        if (!r.ok) {
          setPullError({ state: r.state, message: r.message });
          return;
        }
        const seen = new Set<string>();
        setPool(
          r.models.filter((m) => {
            if (m.name === "" || seen.has(m.name)) return false;
            seen.add(m.name);
            return true;
          }),
        );
      })
      .catch((e: unknown) => setPullError({ state: "network", message: errText(e) }))
      .finally(() => setPulling(false));
  };

  const togglePull = (): void => {
    // Always actionable: a null pool re-pulls on the click; the menu appears
    // when the pool lands, or the error lane explains why it cannot.
    if (pool === null) {
      setPullOpen(true);
      pull();
      return;
    }
    setPullOpen((o) => !o);
  };

  const pickCandidate = (m: PullCandidate): void => {
    setNewName(m.name);
    setNewCtx(m.contextLength != null ? String(m.contextLength) : "");
    setPullOpen(false);
  };

  // --- save ---------------------------------------------------------------------
  /** One 保存 commits everything: a pasted Key (if any) + the registry config
   *  (with the model list). Key and config are independent stores — both lanes
   *  fire in parallel; a key failure never blocks the config save. In CREATE
   *  mode 保存 IS the create (§2.4). */
  const save = (): void => {
    if (isCreate) {
      const id = newId.trim();
      const baseUrl = draft.baseUrl.trim();
      if (id === "" || baseUrl === "") return; // the create guard
      setPending("save");
      client
        .settingsSaveProvider(id, {
          ...(draft.label.trim() !== "" ? { label: draft.label.trim() } : {}),
          baseUrl,
          reasoningFormat: newFormat,
          ...(draft.wire !== "" ? { wire: draft.wire } : {}),
          ...(draft.persona !== undefined ? { persona: draft.persona } : {}),
          ...(draft.effort !== undefined ? { effort: draft.effort } : {}),
          models: modelsPayload(draft.rows),
        })
        .then((r) => {
          if (r.ok) {
            setClean(true);
            // 保存成功弹窗保持打开——表单体滚回顶部，头部反馈与刚创建的
            // 供应商状态从顶可见（Task 10）。
            bodyToTop();
            notify(`已添加供应商 ${r.provider} —— 保存 Key 后即可使用`);
            onCreated?.(id);
            refresh();
          } else notify(`⚠️ 添加失败：${r.error}`);
        })
        .catch((e: unknown) => notify(`⚠️ 添加失败：${errText(e)}`))
        .finally(() => setPending(null));
      return;
    }

    const provider = card.provider;
    setPending("save");
    const key = keyDraft.trim();
    if (key !== "") {
      // 用户 2026-11-22（PR#4 移植）：粘贴的 Key 随同一次点击提交——现在这
      // 一次点击也会探活（saveKeyThenProbe），结论直接写进测试结果槽并合
      // 并成回执，而不是只留一句「已保存——下会话可用」让用户自己撞 401。
      saveKeyThenProbe(key);
    }
    const modelsPayloadList = modelsPayload(draft.rows);
    // The server REPLACES the registry row wholesale, so every registry field
    // the wire card carries must ride back or it is destroyed (F1). keyless /
    // preset are registry-only columns (§3.4) — an unechoed one would be
    // dropped, breaking the local-service semantics of the row.
    const config: Record<string, unknown> = card.custom
      ? {
          ...(draft.label.trim() !== "" ? { label: draft.label.trim() } : {}),
          baseUrl: draft.baseUrl.trim(),
          // 2026-12-02: the registry row's defaultModel must always name a
          // model that is actually in its catalog. The card's own value wins
          // only while the form still carries it; otherwise the FIRST row
          // becomes the default. That covers all three shapes:
          //   · preset mint (no defaultModel)     → first row
          //   · the user reorders the rows        → the new first row
          //   · the user deletes the default row   → the next surviving row
          // Without the membership check the stale default survives a row
          // deletion and /provider runs a model the endpoint no longer offers
          // (a 404 the user cannot explain from the form they just edited).
          ...(modelsPayloadList.length > 0
            ? {
                defaultModel:
                  card.defaultModel !== "" && modelsPayloadList.some((m) => m.name === card.defaultModel)
                    ? card.defaultModel
                    : modelsPayloadList[0]!.name,
              }
            : {}),
          ...(card.defaultContextLength != null ? { defaultContextLength: card.defaultContextLength } : {}),
          ...(card.reasoningFormat !== undefined ? { reasoningFormat: card.reasoningFormat } : {}),
          ...(draft.wire !== "" ? { wire: draft.wire } : {}),
          ...(draft.persona !== undefined ? { persona: draft.persona } : {}),
          ...(draft.effort !== undefined ? { effort: draft.effort } : {}),
          ...(card.keyless !== undefined ? { keyless: card.keyless } : {}),
          ...(card.preset !== undefined ? { preset: card.preset } : {}),
          models: modelsPayloadList,
        }
      : // Builtin → OVERLAY payload: only what this tab changed. The model list
        // IS the overlay's content; the binding/wire columns echo (wholesale
        // replace for builtins too — an unechoed field would eat the overlay).
        {
          models: modelsPayloadList,
          ...(draft.label.trim() !== "" && draft.label.trim() !== card.label ? { label: draft.label.trim() } : {}),
          ...(draft.baseUrl.trim() !== "" ? { baseUrl: draft.baseUrl.trim() } : {}),
          ...(card.reasoningFormat !== undefined ? { reasoningFormat: card.reasoningFormat } : {}),
          ...(card.wire !== undefined ? { wire: card.wire } : {}),
          ...(draft.persona !== undefined ? { persona: draft.persona } : {}),
          ...(draft.effort !== undefined ? { effort: draft.effort } : {}),
          // 2026-12-01 §2.4: the keyless/preset columns echo here TOO — the
          // overlay merge folds them onto builtins (registry.ts:562), so an
          // overlay carrying keyless loses it on any save that omits it.
          ...(card.keyless !== undefined ? { keyless: card.keyless } : {}),
          ...(card.preset !== undefined ? { preset: card.preset } : {}),
        };
    client
      .settingsSaveProvider(provider, config)
      .then((r) => {
        if (r.ok) {
          setClean(true);
          // 保存成功弹窗保持打开——表单体滚回顶部（Task 10，与新增同一律）。
          bodyToTop();
          notify(`已保存供应商 ${r.provider} 的注册表配置`);
          refresh();
        } else notify(`⚠️ 保存失败：${r.error}`);
      })
      .catch((e: unknown) => notify(`⚠️ 保存失败：${errText(e)}`))
      .finally(() => setPending(null));
  };

  const del = (): void => {
    if (card === null) return;
    setPending("del");
    client
      .settingsDeleteProvider(card.provider)
      .then((r) => {
        if (r.ok) {
          notify(`已删除供应商 ${card.provider}`);
          refresh();
        } else notify(`⚠️ 删除失败：${r.error}`);
      })
      .catch((e: unknown) => notify(`⚠️ 删除失败：${errText(e)}`))
      .finally(() => setPending(null));
  };

  const isLiveModel = (name: string): boolean => card !== null && card.provider === currentProvider && name === currentModel;
  const isBootDefault = (name: string): boolean =>
    card !== null && defaultModel != null && defaultModel.provider === card.provider && defaultModel.model === name;
  const fallbackWindow = card?.defaultContextLength ?? card?.windowFallback;
  const crossProvider = card !== null && !isSwitchableModel({ provider: card.provider }, currentProvider);
  const boundId = typeof draft.persona === "string" ? splitPersonaSpec(draft.persona).id : null;

  const visiblePool = pool === null ? [] : newName.trim() === "" ? pool : pool.filter((m) => m.name.toLowerCase().includes(newName.trim().toLowerCase()));

  const keyPlaceholder =
    card !== null && card.keySource === "credentials"
      ? `已配 · ${KEY_SOURCE_TEXT.credentials}`
      : card !== null && card.keySource === "env"
        ? `已配 · ${KEY_SOURCE_TEXT.env}`
        : card !== null && card.keyless === true
          ? "可选 —— 本地服务可空,粘贴则随保存写入(0600)"
          : "粘贴 API Key — 随「保存」写入本机凭据文件(0600)";

  const switchDisabled = models.length === 0;

  return (
    <div className="provider-detail">
      <div className="detail-head">
        {isCreate ? (
          <>
            <div className="detail-head-id">
              <span className="dot draft" title="未保存" />
              <strong>{"新增供应商"}</strong>
            </div>
            <div className="detail-head-tags">
              <span className="meta tag">{"未保存"}</span>
            </div>
          </>
        ) : (
          <>
            <div className="detail-head-id">
              <span className={`dot ${card.status}`} title={DOT_TEXT[card.status]} />
              <strong>{card.provider === "wudao" ? "兼容端点(wudao)" : card.label}</strong>
            </div>
            <div className="detail-head-tags">
              <span className="meta mono-id">{card.provider}</span>
              <span className="meta tag">{card.custom ? "自定义" : "内置"}</span>
            </div>
          </>
        )}
      </div>

      {/* §2.5 切换入口 — non-current only; disabled on an empty model list (a
          model-less switch throws needs-model, so the gate protects a novice). */}
      {!isCreate && card.provider !== currentProvider ? (
        <button
          type="button"
          className="ctl detail-switch"
          disabled={switchDisabled}
          title={switchDisabled ? "该供应商还没有模型——先添加模型再切换" : `submit /provider ${card.provider}`}
          onClick={() =>
            submitCommand(
              `/provider ${card.provider}`,
              `供应商 → ${card.provider} — 下一轮起切换端点,历史将全部重新处理(缓存全冷)`,
            )
          }
        >
          {"切换到该供应商"}
        </button>
      ) : null}

      {/* 2026-12-03 §1 三段式：.pvd-body 是弹框的唯一滚动区——长模型列表只
          在这里溢出；.detail-head/切换钮在体之上、提交排在 .pvd-foot，头尾
          恒可见（小窗 1000×700 里保存不会被顶出视口）。 */}
      <div className="pvd-body" ref={bodyRef}>
        <div className="detail-group">
          <div className="detail-group-title">{"接入"}</div>
          {isCreate ? (
            <div className="detail-field">
              <span className="detail-field-label">{"id"}</span>
              <input
                type="text"
                className="wudao-input ctl add-id"
                aria-label="新供应商 id"
                placeholder="id(字母开头,如 my-gateway)"
                value={newId}
                onChange={(e) => setNewId(e.target.value)}
              />
            </div>
          ) : null}
          <div className="detail-field">
            <span className="detail-field-label">{"名称"}</span>
            <input
              type="text"
              className="wudao-input ctl detail-label-input"
              aria-label="显示名称"
              placeholder="显示名称(可空 = id)"
              value={draft.label}
              onChange={(e) => editDraft((d) => ({ ...d, label: e.target.value }))}
            />
          </div>
          <div className="detail-field">
            <span className="detail-field-label">{"baseUrl"}</span>
            <input
              type="text"
              className="wudao-input ctl detail-baseurl"
              aria-label={isCreate ? "Base URL" : `${card.label} Base URL`}
              placeholder={
                isCreate ? "https://…(必填)" : card.custom ? undefined : "留空 = 使用编译内置端点;填入则覆盖"
              }
              value={draft.baseUrl}
              onChange={(e) => editDraft((d) => ({ ...d, baseUrl: e.target.value }))}
            />
          </div>
          <div className="detail-field">
            <span className="detail-field-label">{"协议"}</span>
            {isCreate || card.custom ? (
              <select
                className="ctl detail-wire"
                aria-label={isCreate ? "协议" : `${card.label} 协议`}
                title="选 Anthropic 协议后,该供应商走 /v1/messages 适配器(无需再设 WUDAO_WIRE)"
                value={draft.wire}
                onChange={(e) => editDraft((d) => ({ ...d, wire: e.target.value }))}
              >
                {WIRE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            ) : (
              <span className="card-endpoint detail-wire-fixed">{wireLabel(card.wire)}</span>
            )}
          </div>
          {isCreate ? (
            <div className="detail-field">
              <span className="detail-field-label">{"推理格式"}</span>
              <select className="ctl add-format" aria-label="推理格式" value={newFormat} onChange={(e) => setNewFormat(e.target.value)}>
                {REASONING_FORMATS.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {/* The Key row: the input owns the unsaved paste (it rides BOTH the
              /models probe and 测试连接); 删除 Key removes the stored file key. */}
          <div className="detail-field key-field">
            <span className="detail-field-label">{"API Key"}</span>
            <div className="keyrow">
              <input
                type="password"
                className="wudao-input key-input ctl"
                placeholder={keyPlaceholder}
                aria-label={isCreate ? "API Key" : `${card.label} API Key`}
                value={keyDraft}
                onChange={(e) => setKeyDraft(e.target.value)}
              />
              <button
                type="button"
                className="ctl"
                disabled={keyPending !== null || (isCreate && draft.baseUrl.trim() === "")}
                onClick={testConnection}
              >
                测试连接
              </button>
              {!isCreate && card.keySource === "credentials" ? (
                <button type="button" className="ctl key-del" onClick={() => setConfirmDeleteKey(true)}>
                  {"删除 Key"}
                </button>
              ) : null}
            </div>
          </div>
          {confirmDeleteKey ? (
            <div className="confirm-row" role="alert">
              <span>{"删除后下一笔请求即失效；正用该 Key 的会话会被中断（用其他供应商 Key 的会话不受影响）。确认？"}</span>
              <button
                type="button"
                className="ctl"
                onClick={() => {
                  setConfirmDeleteKey(false);
                  deleteKey();
                }}
              >
                {"确认删除"}
              </button>
              <button type="button" className="ctl" onClick={() => setConfirmDeleteKey(false)}>
                {"取消"}
              </button>
            </div>
          ) : null}
          {/* 2026-12-03 Task 10 — 测试连接的 verdict 落在固定槽位：槽常驻
              （min-height 预留一整行结果的高度），结果出现时下方的组不再
              被顶开——布局跳变正是本次要消除的交互毛刺。 */}
          <div className="test-result-slot">
            {testResult !== null ? (
              <div
                className={`test-result ${testResult.ok ? "ok" : `fail ${testResult.state}`}`}
                data-state={testResult.state}
                style={{ whiteSpace: "pre-wrap" }}
              >
                {testResult.message}
              </div>
            ) : null}
          </div>
        </div>
  
        <div className="model-manager">
          <div className="model-manager-head">{"模型"}</div>
          {draft.rows.map((row, i) => {
            const live = isLiveModel(row.name.trim());
            return (
              <div key={i} className={`model-row${live ? " live" : ""}`}>
                <input
                  type="text"
                  className="wudao-input ctl model-row-name"
                  aria-label={`模型名 ${row.name.trim() !== "" ? row.name : `第${i + 1}行`}`}
                  value={row.name}
                  onChange={(e) => setRow(i, { name: e.target.value })}
                />
                <input
                  type="text"
                  className="wudao-input ctl model-row-ctx"
                  aria-label={`上下文 ${row.name.trim() !== "" ? row.name : `第${i + 1}行`}`}
                  inputMode="numeric"
                  placeholder={fallbackWindow != null ? `继承 ${fallbackWindow}` : "继承供应商默认"}
                  value={row.ctx}
                  onChange={(e) => setRow(i, { ctx: e.target.value })}
                />
                <span className="model-row-state">
                  {!isCreate ? (
                    isBootDefault(row.name.trim()) ? (
                      <button
                        type="button"
                        className="ctl model-star"
                        disabled
                        aria-label={`已是默认模型 ${row.name}`}
                        title="启动默认模型(model.defaultModel)——下次启动 wudao ui 生效"
                      >
                        <Icon name="star" size={13} filled />
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="ctl model-star"
                        aria-label={`设为默认模型 ${row.name}`}
                        title="设为 wudao ui 的启动默认模型(model.defaultModel)——下次启动生效"
                        disabled={row.name.trim() === ""}
                        onClick={() => setBootDefault(row.name.trim())}
                      >
                        <Icon name="star" size={13} />
                      </button>
                    )
                  ) : null}
                  {live ? (
                    <span className="model-badge live" title="当前会话正在使用的模型">
                      {"当前"}
                    </span>
                  ) : null}
                  {!isCreate ? (
                    <button
                      type="button"
                      className="ctl model-use"
                      aria-label={`切换到 ${row.name}`}
                      title={crossProvider ? `submit /provider ${card.provider} (switches the endpoint)` : `submit /model ${row.name}`}
                      disabled={!crossProvider && row.name === currentModel}
                      onClick={() => {
                        const line = modelPickCommand({ provider: card.provider, model: row.name.trim() }, currentProvider);
                        submitCommand(
                          line,
                          crossProvider
                            ? `供应商 → ${card.provider} — 下一轮起切换端点,历史将全部重新处理(缓存全冷)`
                            : `模型 → ${row.name} 已切换 — 下一条消息起使用`, // 泊车显示律（2026-12-13 fix round）：同 use-model-defaults 同口
                        );
                      }}
                    >
                      {"使用"}
                    </button>
                  ) : null}
                </span>
                <button
                  type="button"
                  className="ctl model-remove"
                  aria-label={`删除模型 ${row.name.trim() !== "" ? row.name : `第${i + 1}行`}`}
                  onClick={() => removeRow(i)}
                >
                  {"✕"}
                </button>
              </div>
            );
          })}
          {draft.rows.length === 0 ? <div className="model-empty muted">{"尚未配置模型 —— 手动输入或从「拉取」选择"}</div> : null}
          <div className="model-add">
            <input
              type="text"
              className="wudao-input ctl model-add-name"
              aria-label="模型名称"
              placeholder="模型名…(手输,或从「拉取」选择)"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            <input
              type="text"
              className="wudao-input ctl model-add-ctx"
              aria-label="上下文窗口"
              inputMode="numeric"
              placeholder={fallbackWindow != null ? `留空 = 继承 ${fallbackWindow}` : "留空 = 继承供应商默认"}
              value={newCtx}
              onChange={(e) => setNewCtx(e.target.value)}
            />
            {/* 2026-12-10 真机反馈：拉取/＋ 包进 .model-add-actions（占 grid
                第 3 轨到行尾，右对齐 flex），添加行与 .model-row 同列线。 */}
            <span className="model-add-actions">
              <button
                type="button"
                className="ctl model-pull-toggle"
                aria-label="拉取 /models"
                aria-expanded={pullOpen}
                disabled={pulling || isCreate}
                onClick={togglePull}
              >
                {"拉取 ▾"}
              </button>
              <button type="button" className="ctl model-add-ok" disabled={!canAdd} onClick={addRow}>
                {"＋"}
              </button>
            </span>
          </div>
          {pullOpen && pool !== null ? (
            <div className="model-pull-menu" role="listbox" aria-label="可用模型">
              {visiblePool.map((m) => {
                const have = configured.has(m.name);
                return (
                  <button
                    key={m.name}
                    type="button"
                    role="option"
                    aria-selected="false"
                    className="model-pull-opt"
                    disabled={have}
                    onClick={() => pickCandidate(m)}
                  >
                    <span className="model-pull-opt-name">{m.name}</span>
                    {m.contextLength != null ? <span className="model-pull-opt-ctx">{m.contextLength}</span> : null}
                    {have ? <span className="model-pull-opt-tag">{"已配置"}</span> : null}
                  </button>
                );
              })}
              {visiblePool.length === 0 ? <div className="model-pull-empty">{"无匹配模型"}</div> : null}
            </div>
          ) : null}
          {pulling ? <div className="muted model-pulling">{"正在拉取 /models…"}</div> : null}
          {pullError !== null ? (
            <div className="model-pull-error test-result fail" data-state={pullError.state}>
              <span>{pullError.message}</span>
              <button type="button" className="ctl" onClick={pull}>
                {"重试"}
              </button>
            </div>
          ) : null}
        </div>
  
        <div className="detail-group">
          <div className="detail-group-title">{"行为"}</div>
          <div className="detail-field pair">
            <span className="detail-field-label">{"Persona 绑定"}</span>
            {/* 批2：label 上置后两个选择器（绑定 + 层限定）并排进一个
                .detail-pair-inputs 行——纯 JSX 包装，控件与值空间不动。 */}
            <div className="detail-pair-inputs">
            <select
              className="ctl detail-persona"
              aria-label="Persona 绑定"
              title="跟随全局 = 用全局默认 persona;强制无 = 显式不挂 persona;其余 = 绑定该 persona"
              value={
                draft.persona === undefined
                  ? PERSONA_FOLLOW_GLOBAL
                  : draft.persona === null
                    ? PERSONA_FORCED_NONE
                    : splitPersonaSpec(draft.persona).id
              }
              onChange={(e) => {
                const v = e.target.value;
                editDraft((d) => ({
                  ...d,
                  persona:
                    v === PERSONA_FOLLOW_GLOBAL ? undefined : v === PERSONA_FORCED_NONE ? null : qualifyPersonaSpec(v, personaLayer),
                }));
              }}
            >
              <option value={PERSONA_FOLLOW_GLOBAL}>{"跟随全局"}</option>
              {(personas ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.displayName != null ? `${p.displayName} (${p.id})` : p.id}
                </option>
              ))}
              {boundId !== null && !(personas ?? []).some((p) => p.id === boundId) ? (
                <option value={boundId}>{`${boundId}（未注册）`}</option>
              ) : null}
              <option value={PERSONA_FORCED_NONE}>{"强制无"}</option>
            </select>
            <select
              className="ctl detail-persona-layer"
              aria-label="Persona 层"
              title="限定绑定的 persona 只作用于选中的层(全部层 = 完整指纹)"
              value={personaLayer}
              onChange={(e) => {
                const v = e.target.value;
                setPersonaLayer(v);
                editDraft((d) => ({
                  ...d,
                  persona: typeof d.persona === "string" ? qualifyPersonaSpec(splitPersonaSpec(d.persona).id, v) : d.persona,
                }));
              }}
            >
              {PERSONA_LAYER_CHOICES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
            </div>
          </div>
          <div className="detail-field">
            <span className="detail-field-label">{"推理档绑定"}</span>
            <select
              className="ctl detail-effort"
              aria-label="推理档绑定"
              title="跟随全局 = 用全局默认推理档;强制不发送 = 该供应商不发送 reasoning_effort;其余 = 绑定该档位"
              value={draft.effort === undefined ? EFFORT_FOLLOW_GLOBAL : draft.effort === null ? EFFORT_FORCED_NONE : draft.effort}
              onChange={(e) => {
                const v = e.target.value;
                editDraft((d) => ({
                  ...d,
                  effort: v === EFFORT_FOLLOW_GLOBAL ? undefined : v === EFFORT_FORCED_NONE ? null : v,
                }));
              }}
            >
              <option value={EFFORT_FOLLOW_GLOBAL}>{"跟随全局"}</option>
              {EFFORT_LEVELS.map((level) => (
                <option key={level} value={level}>
                  {level}
                </option>
              ))}
              <option value={EFFORT_FORCED_NONE}>{"强制不发送"}</option>
            </select>
          </div>
        </div>
      </div>

      {/* 2026-12-03 §1 — 尾：恒可见的提交排（未存提示/保存/取消/删除供应商），
          在 .pvd-body 之外——滚动永远够不到它。 */}
      <div className="pvd-foot">
        {!clean ? <span className="detail-unsaved">{"未保存的修改"}</span> : null}
        <button
          type="button"
          className="ctl detail-save"
          disabled={pending !== null || (isCreate && (newId.trim() === "" || draft.baseUrl.trim() === ""))}
          onClick={save}
        >
          {"保存"}
        </button>
        <button type="button" className="ctl detail-cancel" onClick={cancel}>
          {"取消"}
        </button>
        {!isCreate && card.custom ? (
          <button type="button" className="ctl detail-del" disabled={pending !== null} onClick={del}>
            {"删除供应商"}
          </button>
        ) : null}
      </div>
    </div>
  );
}
