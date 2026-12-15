// provider-detail-form — 144 P4 §4 外提（ProviderDetail 拆分保帽）：
//   · DetailField —— 表单字段基元（label + 控件槽，.detail-field 全站唯一
//     形；主文件的九处手写包装收敛到一处）。
//   · ModelManagerSection —— 「模型」段（行列表 + 添加行 + /models 拉取），
//     添加/拉取的本地状态随段入居（不属 DetailDraft——save/testConnection
//     均不读）；draft 行的变更经 onRowChange/onRowRemove/onAddRow 回父
//     （editDraft 的 F4 脏标记留在主文件的单一道上）。
// 纪律同 App.tsx 瘦身弧：DOM 逐字节随迁（aria/title/键全字面保真），props
// 线程化；receipts 不动（provider-tab 170 钉全绿为验收）。
import { useState } from "react";
import type { ProviderCard, UiClient } from "../protocol.js";
import { isSwitchableModel, modelPickCommand } from "../protocol.js";
import type { PullCandidate } from "./provider-detail-fields.js";
import { errText } from "./provider-detail-fields.js";
import { Icon } from "./Icon.js";

/** The form field primitive: label left, control slot right（.detail-field
 *  是 2026-12-01 provider-page rebuild 的字段形——本基元只收编包装，不改
 *  形）。144 P4 §4：九处手写包装 → 一处。 */
export function DetailField(props: {
  readonly label: string;
  /** 附加类（key-field / pair 等既有修饰位）。 */
  readonly className?: string;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const { label, className, children } = props;
  return (
    <div className={`detail-field${className !== undefined ? ` ${className}` : ""}`}>
      <span className="detail-field-label">{label}</span>
      {children}
    </div>
  );
}

/** The「模型」段——row list（name + ctx + ☆/当前/使用/✕）+ 添加行 +
 *  「拉取 ▾」/models 候选菜单。添加与拉取状态段内自居；行的 draft 变更
 *  （setRow/removeRow/addRow 的 editDraft 脏标记）经回调回父。 */
export function ModelManagerSection(props: {
  readonly client: UiClient;
  /** null in CREATE mode（星标/使用钮随 isCreate 退场）。 */
  readonly card: ProviderCard | null;
  readonly isCreate: boolean;
  /** The draft's model rows（live edit——每次变更经 onRowChange 回父）。 */
  readonly rows: readonly { readonly name: string; readonly ctx: string }[];
  /** The key input's live draft（拉取的临时凭据道——空串=已存凭据）。 */
  readonly keyDraft: string;
  /** The live identity（live 徽标：provider+model 双命中）。 */
  readonly currentProvider: string | undefined;
  readonly currentModel: string;
  /** The configured BOOT default（☆/★ marks）。 */
  readonly defaultModel?: { readonly provider: string; readonly model: string } | null;
  /** F4 脏标记在父——行变更三缝回父（editDraft 单一道）。 */
  readonly onRowChange: (i: number, patch: Partial<{ name: string; ctx: string }>) => void;
  readonly onRowRemove: (i: number) => void;
  readonly onAddRow: (name: string, ctx: string) => void;
  /** ☆ 使用——行内即时生效（§2.6：不参与保存）。 */
  readonly onUseRow: (name: string) => void;
  /** ☆ 设为默认 — model.defaultModel（ModelSelector footer 的既有道）。 */
  readonly onSetBootDefault: (name: string) => void;
}): React.JSX.Element {
  const { client, card, isCreate, rows, keyDraft, currentProvider, currentModel, defaultModel, onRowChange, onRowRemove, onAddRow, onUseRow, onSetBootDefault } = props;
  // --- §2 model manager lanes（144 P4 §4：随段入居的本地状态）-----------
  const [newName, setNewName] = useState("");
  // A catalog pick's contextLength, carried into the row the pick appends (the
  // user can still edit it on the row afterward). Reset with the add row.
  const [newCtx, setNewCtx] = useState("");
  const [pullOpen, setPullOpen] = useState(false);
  const [pool, setPool] = useState<readonly PullCandidate[] | null>(null);
  const [pullError, setPullError] = useState<{ readonly state: string; readonly message: string } | null>(null);
  const [pulling, setPulling] = useState(false);

  const configured = new Set(rows.map((r) => r.name.trim()).filter((n) => n !== ""));
  const trimmedName = newName.trim();
  const canAdd = trimmedName !== "" && !configured.has(trimmedName);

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

  const isLiveModel = (name: string): boolean => card !== null && card.provider === currentProvider && name === currentModel;
  const isBootDefault = (name: string): boolean =>
    card !== null && defaultModel != null && defaultModel.provider === card.provider && defaultModel.model === name;
  const fallbackWindow = card?.defaultContextLength ?? card?.windowFallback;
  const crossProvider = card !== null && !isSwitchableModel({ provider: card.provider }, currentProvider);

  const visiblePool = pool === null ? [] : newName.trim() === "" ? pool : pool.filter((m) => m.name.toLowerCase().includes(newName.trim().toLowerCase()));

  return (
    <div className="model-manager">
      <div className="model-manager-head">{"模型"}</div>
      {rows.map((row, i) => {
        const live = isLiveModel(row.name.trim());
        return (
          <div key={i} className={`model-row${live ? " live" : ""}`}>
            <input
              type="text"
              className="wudao-input ctl model-row-name"
              aria-label={`模型名 ${row.name.trim() !== "" ? row.name : `第${i + 1}行`}`}
              value={row.name}
              onChange={(e) => onRowChange(i, { name: e.target.value })}
            />
            <input
              type="text"
              className="wudao-input ctl model-row-ctx"
              aria-label={`上下文 ${row.name.trim() !== "" ? row.name : `第${i + 1}行`}`}
              inputMode="numeric"
              placeholder={fallbackWindow != null ? `继承 ${fallbackWindow}` : "继承供应商默认"}
              value={row.ctx}
              onChange={(e) => onRowChange(i, { ctx: e.target.value })}
            />
            <span className="model-row-state">
              {!isCreate ? (
                isBootDefault(row.name.trim()) ? (
                  <button
                    type="button"
                    className="ctl model-star"
                    disabled
                    aria-label={`已是默认模型 ${row.name}`}
                    title="启动默认模型（model.defaultModel）——下次启动 wudao ui 生效"
                  >
                    <Icon name="star" size={13} filled />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="ctl model-star"
                    aria-label={`设为默认模型 ${row.name}`}
                    title="设为 wudao ui 的启动默认模型（model.defaultModel）——下次启动生效"
                    disabled={row.name.trim() === ""}
                    onClick={() => onSetBootDefault(row.name.trim())}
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
                  title={crossProvider ? `切换到 ${card.provider}（跨供应商：端点更换，缓存全冷）` : `切换模型为 ${row.name}`} /* 144 P1：命令回显出清 */
                  disabled={!crossProvider && row.name === currentModel}
                  onClick={() => {
                    onUseRow(row.name.trim());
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
              onClick={() => onRowRemove(i)}
            >
              {"✕"}
            </button>
          </div>
        );
      })}
      {rows.length === 0 ? <div className="model-empty muted">{"尚未配置模型 —— 手动输入或从「拉取」选择"}</div> : null}
      <div className="model-add">
        <input
          type="text"
          className="wudao-input ctl model-add-name"
          aria-label="模型名称"
          placeholder="模型名…（手输，或从「拉取」选择）"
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
          <button
            type="button"
            className="ctl model-add-ok"
            aria-label="添加模型"
            disabled={!canAdd}
            onClick={() => {
              if (!canAdd) return;
              onAddRow(trimmedName, newCtx.trim());
              setNewName("");
              setNewCtx("");
            }}
          >
            {"＋"}
          </button>
        </span>
        {trimmedName !== "" && !canAdd ? <span className="model-add-hint">{`该名称已配置——「${trimmedName}」在上方模型列表中`}</span> : null}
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
  );
}

/** The row's 使用 lane（parent-side seam: the command build + the
 *  cross-provider receipt）——ModelManagerSection 的 onUseRow 落点。 */
export function modelUseSubmit(
  card: ProviderCard,
  currentProvider: string | undefined,
  name: string,
  submitCommand: (line: string, receipt: string) => void,
): void {
  const line = modelPickCommand({ provider: card.provider, model: name }, currentProvider);
  const crossProvider = !isSwitchableModel({ provider: card.provider }, currentProvider);
  submitCommand(
    line,
    crossProvider
      ? `供应商 → ${card.provider}——下一轮起切换端点，历史将全部重新处理（缓存全冷）`
      : `模型 → ${name} 已切换 — 下一条消息起使用`, // 泊车显示律（2026-12-13 fix round）：同 use-model-defaults 同口
  );
}
