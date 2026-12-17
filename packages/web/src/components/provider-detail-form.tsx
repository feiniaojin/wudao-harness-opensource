// provider-detail-form — 144 P4 §4 外提（ProviderDetail 拆分保帽）：
//   · DetailField —— 表单字段基元（label + 控件槽，.detail-field 全站唯一
//     形；主文件的九处手写包装收敛到一处）。
//   · ModelManagerSection —— 「模型」段（行列表 + 拉取先行的添加流：入口钮
//     → /models 候选菜单 → 选即成行；手输经菜单「手动输入…」次级退路），
//     添加/拉取的本地状态随段入居（不属 DetailDraft——save/testConnection
//     均不读）；draft 行的变更经 onRowChange/onRowRemove/onAddRow 回父
//     （editDraft 的 F4 脏标记留在主文件的单一道上）。
// 纪律同 App.tsx 瘦身弧：DOM 逐字节随迁（aria/title/键全字面保真），props
// 线程化；receipts 不动（provider-tab 170 钉全绿为验收）。
import { useState } from "react";
import type { ProviderCard, UiClient } from "../protocol.js";
import type { PullCandidate } from "./provider-detail-fields.js";
import { errText } from "./provider-detail-fields.js";
import { IconChevronDown } from "./icons.js";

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

/** The「模型」段——row list（name + ctx + ✕，纯信息维护）+ 拉取先行的添加流
 *  （用户指令 12-17：常驻添加行退役，默认只有「拉取模型」入口钮；/models
 *  候选菜单里选一个即直接成行——「先拉取，然后再添加，然后再展示在已添加
 *  模型中」）。手动输入降为次级路径：菜单里的「手动输入…」选项展开那行手输
 *  （提交后收回）；拉取失败（端点无 /models）时菜单给「手动输入…」退路——
 *  能力不丢。添加与拉取状态段内自居；行的 draft 变更（setRow/removeRow/
 *  addRow 的 editDraft 脏标记）经回调回父。弧 G ④（用户裁定）：「当前」
 *  徽标/「使用」钮/启动默认星标从模型行退场——Provider 页只维护信息，使用
 *  决策唯一入口=会话面模型选择器的默认模型 footer。 */
export function ModelManagerSection(props: {
  readonly client: UiClient;
  /** null in CREATE mode（拉取钮随 isCreate 禁用；pull 回调在 null 时直返）。 */
  readonly card: ProviderCard | null;
  readonly isCreate: boolean;
  /** The draft's model rows（live edit——每次变更经 onRowChange 回父）。 */
  readonly rows: readonly { readonly name: string; readonly ctx: string }[];
  /** The key input's live draft（拉取的临时凭据道——空串=已存凭据）。 */
  readonly keyDraft: string;
  /** F4 脏标记在父——行变更三缝回父（editDraft 单一道）。 */
  readonly onRowChange: (i: number, patch: Partial<{ name: string; ctx: string }>) => void;
  readonly onRowRemove: (i: number) => void;
  readonly onAddRow: (name: string, ctx: string) => void;
}): React.JSX.Element {
  const { client, card, isCreate, rows, keyDraft, onRowChange, onRowRemove, onAddRow } = props;
  // --- §2 model manager lanes（144 P4 §4：随段入居的本地状态）-----------
  // 用户指令 12-17：manualOpen——手输行默认收回，只有菜单「手动输入…」能
  // 展开（提交或取消后收回）。newName/newCtx 是手输行的草稿；拉取候选不
  // 再借道它（选候选即直接成行，contextLength 随行）。
  const [newName, setNewName] = useState("");
  const [newCtx, setNewCtx] = useState("");
  const [manualOpen, setManualOpen] = useState(false);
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

  // 用户指令 12-17：选候选即成行——不经手输行（候选的 contextLength 直接
  // 随行，用户仍可在行上改）。菜单随选中收起。
  const pickCandidate = (m: PullCandidate): void => {
    onAddRow(m.name, m.contextLength != null ? String(m.contextLength) : "");
    setPullOpen(false);
  };

  // 手动输入的次级入口（菜单「手动输入…」）：收菜单、开手输行。拉取失败
  // （端点无 /models）时菜单只剩这一项——退路保能力不丢。
  const openManual = (): void => {
    setPullOpen(false);
    setManualOpen(true);
  };

  const closeManual = (): void => {
    setNewName("");
    setNewCtx("");
    setManualOpen(false);
  };

  const fallbackWindow = card?.defaultContextLength ?? card?.windowFallback;

  const visiblePool = pool === null ? [] : newName.trim() === "" ? pool : pool.filter((m) => m.name.toLowerCase().includes(newName.trim().toLowerCase()));

  return (
    <div className="model-manager">
      <div className="model-manager-head">{"模型"}</div>
      {rows.map((row, i) => {
        return (
          <div key={i} className="model-row">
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
      {rows.length === 0 && !manualOpen ? <div className="model-empty muted">{"尚未配置模型 —— 先「拉取模型」，或手动输入"}</div> : null}
      {/* 用户指令 12-17：添加行默认退役——默认只有「拉取模型」入口钮
          （无模型时零空输入框在场）；手输行仅在菜单「手动输入…」选中后展开。 */}
      {manualOpen ? (
        <div className="model-add">
          <input
            type="text"
            className="wudao-input ctl model-add-name"
            aria-label="模型名称"
            placeholder="模型名…"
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
          {/* 手输行收 ＋（提交）与 ✕（收回）两钮；拉取入口在手输行外
              （.model-entry），不再重复在行内。 */}
          <span className="model-add-actions">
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
                setManualOpen(false); // 提交后收回——回拉取先行的默认形
              }}
            >
              {"＋"}
            </button>
            <button
              type="button"
              className="ctl model-add-cancel"
              aria-label="收起手动输入"
              onClick={closeManual}
            >
              {"✕"}
            </button>
          </span>
          {trimmedName !== "" && !canAdd ? <span className="model-add-hint">{`该名称已配置——「${trimmedName}」在上方模型列表中`}</span> : null}
        </div>
      ) : (
        <div className="model-entry">
          <button
            type="button"
            className="ctl model-pull-toggle"
            aria-label="拉取 /models"
            aria-expanded={pullOpen}
            disabled={pulling || isCreate}
            onClick={togglePull}
          >
            {"拉取模型"}
            {/* 用户裁定 12-18 全局禁文本三角字形：▾ 字符退役 → 下拉指示图标 */}
            <IconChevronDown size={11} />
          </button>
        </div>
      )}
      {pullOpen && (pool !== null || pullError !== null) ? (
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
          {pool !== null && visiblePool.length === 0 ? <div className="model-pull-empty">{"无匹配模型"}</div> : null}
          {/* 用户指令 12-17：手动输入的次级路径——菜单底部的「手动输入…」
              退路（拉取失败/目录为空/无匹配时它都在场）。 */}
          <button
            type="button"
            role="option"
            aria-selected="false"
            className="model-pull-manual"
            onClick={openManual}
          >
            {"手动输入…"}
          </button>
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
