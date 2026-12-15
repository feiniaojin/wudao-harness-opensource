// ComposerMore — 146 真机走查弧 A（问题 3）：输入区工具行的「⋯ 更多」收口。
//
// 走查（docs/research/146-visual-walkthrough-1.md 主面问题 3）：简洁面工具行
// 一行 9 个异质控件（工作区/附件×2/顺便问/权限/模型/强度/上下文环/发送），
// 语义与视觉双双过载。修法分主次——常驻只留「附件 + 发送」（+右缘上下文
// 读数与忙时停止），次级控件全部收进本组件的「⋯ 更多」弹出：工作区、
// 权限档、模型、思考强度、顺便问（toggle，带说人话提示）。
//
// 弹层语言统一（走查「三个下拉样式各异」的收口）：一个 .pop .menu，分节
// 头 .lang-head + 行 .mi（.pop .mi.on 同族），不再各 chip 各弹一层。数据零
// 新源：权限档复用 ShieldSelector 的 SHIELD_TIERS（含 auto 两步确认门）、
// 工作区行复用 useRecentWorkspaces、模型行复用 ModelSelector 的分组与
// isSwitchableModel 路由语义。设置页盘点（146 报告）：模型/强度/权限在设置
// 页只有「默认值」入口（供应商 tab / 注册表绑定 footer），会话内即时切换
// 无设置入口——所以全部收进本弹出而非移设置页；语言 chip 已在设置页
// （ω99-234），不回迁。
//
// 机械承 .pop 家族（ShieldSelector 同款）：outside pointerdown 关（不抢焦）、
// Esc 关并还焦触发钮、重开重置。仅简洁面装配（SimpleComposer 的
// controlsPrefix 槽）；高级面工具行不受影响（bare InputBox 字节同形）。
import { useEffect, useRef, useState } from "react";
import type { RecentModel } from "../recent-models-store.js";
import type { FileOpsClient } from "../file-ops.js";
import { isSwitchableModel } from "../protocol.js";
import { useRecentWorkspaces } from "../use-recent-workspaces.js";
import { rootBasename } from "./AgentRootCard.js";
import { RISK_CONFIRM_TEXT, SHIELD_TIERS, shieldValueOf, type ShieldMode } from "./ShieldSelector.js";

export interface ComposerMoreProps {
  readonly connected: boolean;
  // --- 工作区分节（WorkspaceChip 的行式平铺） ---
  readonly client: FileOpsClient;
  readonly root: string;
  readonly bootRoot?: string;
  /** AGENT 根的 basename/全路径（显示与切换语义分离——WorkspaceChip 同款）。 */
  readonly labelName?: string;
  readonly labelPath?: string;
  readonly onPickWorkspace: (path: string) => void;
  readonly onOpenOtherWorkspace: () => void;
  // --- 权限档分节（ShieldSelector 的行式平铺，auto 两步门随迁） ---
  readonly mode: string;
  readonly onShield: (mode: ShieldMode) => void;
  // --- 模型分节（ModelSelector 的扁平行式） ---
  readonly modelLabel?: string | null;
  readonly modelProvider?: string;
  readonly modelChoices?: readonly { readonly provider: string; readonly model: string; readonly source: string }[] | null;
  readonly modelRecent?: readonly RecentModel[] | null;
  readonly onPickModel?: (model: string, provider: string) => void;
  readonly onPersistModelDefault?: () => void;
  // --- 思考强度分节（EffortSelector 的行式平铺） ---
  readonly effort?: string | null;
  readonly efforts?: readonly string[];
  readonly onPickEffort?: (level: string) => void;
  readonly effortProviderLabel?: string;
  readonly onPersistEffortDefault?: () => void;
  // --- 顺便问 toggle（走查：语义不明 → 收进弹出 + 说人话提示） ---
  readonly sideAskArmed: boolean;
  readonly onToggleSideAsk: () => void;
  readonly sideAskAvailable: boolean;
}

export function ComposerMore(props: ComposerMoreProps): React.JSX.Element {
  const { connected, client, root, bootRoot, labelName, labelPath, onPickWorkspace, onOpenOtherWorkspace, mode, onShield, modelLabel, modelProvider, modelChoices, modelRecent, onPickModel, onPersistModelDefault, effort, efforts, onPickEffort, effortProviderLabel, onPersistEffortDefault, sideAskArmed, onToggleSideAsk, sideAskAvailable } = props;
  const [open, setOpen] = useState(false);
  // auto 档两步确认（ShieldSelector 同款）：menu 作用域，关闭即重置。
  const [confirming, setConfirming] = useState(false);
  const popRef = useRef<HTMLDivElement>(null);
  const chipRef = useRef<HTMLButtonElement>(null);
  const recents = useRecentWorkspaces(client, open);

  const close = (refocus = true): void => {
    setOpen(false);
    setConfirming(false);
    if (refocus) {
      setTimeout(() => {
        if (document.activeElement === document.body) chipRef.current?.focus();
      }, 0);
    }
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e: Event): void => {
      if (popRef.current !== null && !popRef.current.contains(e.target as Node)) close(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const shieldValue = shieldValueOf(mode);
  const choices = modelChoices ?? [];
  // 分组（ModelSelector 同款首现序）+ 最近使用滤层（choices 仍在的同对）。
  const order: string[] = [];
  const byProvider = new Map<string, { provider: string; model: string; source: string }[]>();
  for (const c of choices) {
    let rows = byProvider.get(c.provider);
    if (rows === undefined) {
      rows = [];
      byProvider.set(c.provider, rows);
      order.push(c.provider);
    }
    rows.push(c);
  }
  const seenRecent = new Set<string>();
  const recentRows: RecentModel[] = [];
  for (const e of modelRecent ?? []) {
    const key = `${e.provider}/${e.model}`;
    if (seenRecent.has(key)) continue;
    if (byProvider.get(e.provider)?.some((c) => c.model === e.model) !== true) continue;
    seenRecent.add(key);
    recentRows.push(e);
  }
  const showModel = modelLabel != null && choices.length > 0 && onPickModel !== undefined;
  const showEffort = efforts != null && efforts.length > 0 && onPickEffort !== undefined;

  const pick = (action: () => void): void => {
    action();
    close();
  };

  return (
    <div
      className="pop more-pop"
      ref={popRef}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        }
      }}
    >
      <button
        type="button"
        ref={chipRef}
        className="chip more"
        disabled={!connected}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="更多选项（工作区、权限、模型、思考强度、顺便问）"
        title="更多选项：工作区 · 权限档 · 模型 · 思考强度 · 顺便问"
        onClick={() => {
          setConfirming(false);
          setOpen(!open);
        }}
      >
        ⋯
      </button>
      {open ? (
        <div className="menu composer-more" role="menu" aria-label="更多选项">
          {/* --- 工作区（WorkspaceChip 的行式平铺：默认空间钉项 + recents + 打开其他） --- */}
          <div className="lang-head" data-section="workspace">{`工作区 · ${labelName ?? rootBasename(root)}`}</div>
          {bootRoot !== undefined && bootRoot !== "" ? (
            <button
              type="button"
              role="menuitem"
              className="mi"
              disabled={!connected}
              title={bootRoot}
              onClick={() => pick(() => onPickWorkspace(bootRoot))}
            >
              <span className="mlabel">{`默认空间 · ${rootBasename(bootRoot)}`}</span>
            </button>
          ) : null}
          {(recents ?? []).map((w) => (
            <button
              key={w.path}
              type="button"
              role="menuitem"
              className={`mi${w.path === root ? " on" : ""}`}
              disabled={!connected}
              title={w.path}
              onClick={() => pick(() => onPickWorkspace(w.path))}
            >
              <span className="mlabel">{rootBasename(w.path)}</span>
            </button>
          ))}
          <button
            type="button"
            role="menuitem"
            className="mi"
            disabled={!connected}
            onClick={() => pick(onOpenOtherWorkspace)}
          >
            <span className="mlabel">打开其他目录…</span>
          </button>

          {/* --- 权限档（SHIELD_TIERS 行式平铺；auto 两步门随迁） --- */}
          <div className="lang-head" data-section="shield">权限</div>
          {SHIELD_TIERS.map((tier) => {
            const selected = shieldValue === tier.mode;
            const gate = tier.risky && !selected;
            const armed = gate && confirming;
            return (
              <button
                key={tier.mode}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                className={`mi${selected ? " on" : ""}`}
                data-mode={tier.mode}
                title={tier.hint}
                onClick={() => {
                  if (gate && !confirming) {
                    setConfirming(true);
                    return;
                  }
                  pick(() => onShield(tier.mode));
                }}
              >
                {armed ? (
                  <span className="confirm">{RISK_CONFIRM_TEXT}</span>
                ) : (
                  <span className="mlabel">{tier.label}</span>
                )}
                {tier.risky ? <span className="warned">{armed ? "再点一次确认" : "需确认"}</span> : null}
              </button>
            );
          })}

          {/* --- 模型（扁平行式：最近使用 + 按供应商组；跨端点行走 onPickModel 的 provider 路由） --- */}
          {showModel ? (
            <>
              <div className="lang-head" data-section="model">模型</div>
              {recentRows.length > 0 ? (
                recentRows.map((e) => {
                  const isCurrent = modelLabel === e.model && (modelProvider === undefined || modelProvider === e.provider);
                  return (
                    <button
                      key={`recent/${e.provider}/${e.model}`}
                      type="button"
                      role="menuitemradio"
                      aria-checked={isCurrent}
                      className={`mi${isCurrent ? " on" : ""}`}
                      data-recent="true"
                      data-model={e.model}
                      data-provider={e.provider}
                      title={isSwitchableModel(e, modelProvider) ? `切换到 ${e.model}` : `跨供应商切换为 ${e.provider} ${e.model}——历史全量重处理（缓存全冷）`}
                      onClick={() => pick(() => onPickModel?.(e.model, e.provider))}
                    >
                      <span className="mlabel">{e.model}</span>
                      <span className="msub">{e.provider}</span>
                    </button>
                  );
                })
              ) : null}
              {order.map((p) =>
                byProvider.get(p)!.map((c) => {
                  const isCurrent = modelLabel === c.model && (modelProvider === undefined || modelProvider === c.provider);
                  return (
                    <button
                      key={`${c.provider}/${c.model}`}
                      type="button"
                      role="menuitemradio"
                      aria-checked={isCurrent}
                      className={`mi${isCurrent ? " on" : ""}`}
                      data-model={c.model}
                      data-provider={c.provider}
                      title={isSwitchableModel(c, modelProvider) ? `切换到 ${c.model}` : `跨供应商切换为 ${c.provider} ${c.model}——历史全量重处理（缓存全冷）`}
                      onClick={() => pick(() => onPickModel?.(c.model, c.provider))}
                    >
                      <span className="mlabel">{c.model}</span>
                      {c.provider !== modelProvider ? <span className="msub">{c.provider}</span> : null}
                    </button>
                  );
                }),
              )}
              {onPersistModelDefault !== undefined ? (
                <button
                  type="button"
                  role="menuitem"
                  className="mf"
                  data-action="persist-default"
                  onClick={() => pick(onPersistModelDefault)}
                >
                  设为默认(下次启动)
                </button>
              ) : null}
            </>
          ) : null}

          {/* --- 思考强度（EffortSelector 行式平铺） --- */}
          {showEffort ? (
            <>
              <div className="lang-head" data-section="effort">思考强度</div>
              {efforts!.map((level) => {
                const selected = level === (effort ?? null);
                return (
                  <button
                    key={level}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    className={`mi${selected ? " on" : ""}`}
                    data-effort={level}
                    title="会话内生效，下一轮起使用"
                    onClick={() => pick(() => onPickEffort?.(level))}
                  >
                    <span className="mlabel">{level}</span>
                  </button>
                );
              })}
              {effortProviderLabel !== undefined && onPersistEffortDefault !== undefined ? (
                <button
                  type="button"
                  role="menuitem"
                  className="mf"
                  data-action="persist-effort-default"
                  title="把当前强度存为该供应商的注册表绑定（覆盖跟随全局；模型不受影响）"
                  onClick={() => pick(onPersistEffortDefault)}
                >
                  {`设为 ${effortProviderLabel} 默认`}
                </button>
              ) : null}
            </>
          ) : null}

          {/* --- 顺便问 toggle（走查：语义不明 → 说人话提示随行） --- */}
          {sideAskAvailable ? (
            <>
              <div className="lang-head" data-section="sideqa">对话方式</div>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={sideAskArmed}
                className={`mi${sideAskArmed ? " on" : ""}`}
                data-sideqa-toggle=""
                disabled={!connected}
                title="顺便问：不打断主任务，旁路问一句——开启后下一条消息走侧问，发完自动切回主线"
                onClick={onToggleSideAsk}
              >
                <span className="mlabel">{sideAskArmed ? "顺便问 · 已开启" : "顺便问"}</span>
                <span className="msub">{sideAskArmed ? "下一条消息走侧问" : "不打断主任务地问一句"}</span>
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
