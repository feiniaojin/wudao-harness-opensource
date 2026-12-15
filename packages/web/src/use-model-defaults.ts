// P5 T5.3 续（F2）外提：模型/持久化小族（App.tsx 瘦身弧，纯搬家：动作与
// 写点效应原样迁出，行为零变；解构名与渲染面原名一致保 JSX 零改）。内容：
// 模型 chip 的 pickModel（同 provider /model、跨 provider /provider——0.5.11
// 起命令构造与提交都随视图车道）+「设为默认」双 footer（model.defaultModel
// 全局档 / providerEffortSavePayload 的 FULL-echo 注册表绑定）+「最近使用」
// store 的快照驱动写点（effect 盯 LIVE 视图车道模型实变）。
import { useCallback, useEffect, useRef, useState } from "react";
import { modelPickCommand, providerEffortSavePayload, type DriverStatus, type SettingsStatus, type UiClient } from "./protocol.js";
import type { LaneView } from "./use-lane-view.js";
import { readRecent, touchRecent, writeRecent, type RecentModel } from "./recent-models-store.js";
import type { NoticeVariant } from "./notice-variant.js";

/** 模型/持久化小族的 App 缝状态（P5 T5.3 续自 App.tsx 外提，行为零变）。 */
export function useModelDefaults(opts: {
  readonly client: UiClient;
  readonly notify: (text: string, variant?: NoticeVariant) => void;
  readonly view: LaneView;
  /** 视图车道的生效模型块（App 先解好「车道 model ?? 主车道 model」的回落）。 */
  readonly viewModel: DriverStatus["model"] | null | undefined;
  readonly gateStatus: SettingsStatus | null;
  readonly refreshGateStatus: () => void;
}): {
  readonly pickModel: (model: string, provider: string) => void;
  readonly persistModelDefault: () => void;
  readonly persistEffortProviderDefault: () => void;
  readonly recentModels: readonly RecentModel[];
} {
  const { client, notify, view, viewModel, gateStatus, refreshGateStatus } = opts;

  // 模型 chip 下拉 (用户反馈 2026-08-28: 不要弹窗) — the pick rides the SAME
  // submission lanes the retired modal rode: same-provider rows submit /model
  // (live-config mutation + model_change entry), cross-provider rows submit
  // /provider (M63 §A: endpoint switch, provider_change entry, fully cold
  // cache). Pure frontend — the driver-side switch machinery is untouched.
  const pickModel = useCallback(
    (model: string, provider: string): void => {
      // 0.5.11 — 同/跨 provider 的命令构造读视图车道自己的 provider（副车道
      // 读 lanes[sid].model——此前读主车道：车道在 glm-code、主车道在 deepseek
      // 时会误发 /model 把别家模型名打进当前端点）；提交带视图车道的 sid。
      const line = modelPickCommand({ provider, model }, viewModel?.provider);
      const cross = line.startsWith("/provider");
      void client
        .submit(line, view.sid === null ? undefined : { sid: view.sid })
        .then(() => notify(cross
          ? `供应商 → ${provider} 已切换 — 下一条消息起使用（缓存全冷）` // ω99-195: #7 钉随源演进（2026-12-13 泊车显示律：文案改口「已切换—下一条消息起使用」，与状态面即切显示对齐；旧尾语退役）
          : `模型 → ${model} 已切换 — 下一条消息起使用`)) // ω99-195: #8 钉随源演进（2026-12-13 泊车显示律：同 #7 改口）
        .catch((e: unknown) => notify(`${line.split(" ")[0]} 失败：${e instanceof Error ? e.message : String(e)}`, "warn")); // ω99-200: #3
    },
    [client, notify, viewModel?.provider, view.sid],
  );
  // The ModelSelector footer — persists the SESSION's current model as the
  // boot default (model.defaultModel → the global settings tier; the boot
  // applies it when no flag/env pins the field). The R6 quickwin's Ctrl+S
  // lane, made visible as a menu row.
  const persistModelDefault = useCallback((): void => {
    // 0.5.11 — 读视图车道的模型（副车道会话也能「设为默认」）。
    const m = viewModel;
    if (m == null || m.label === "") return;
    const provider = m.provider ?? "deepseek";
    void client
      .settingsSet("model.defaultModel", { provider, model: m.label })
      .then(() => notify(`已设为默认:${provider}/${m.label} —— 下次启动 wudao ui 生效`))
      .catch((e: unknown) => notify(`默认模型保存失败：${e instanceof Error ? e.message : String(e)}`, "warn"));
  }, [client, notify, viewModel]);

  // The EffortSelector's 设为 {provider} 默认 footer — pins the SESSION's
  // current effort as this provider's registry binding. A FULL-echo
  // settingsSaveProvider (the wholesale-replace rule: providerEffortSavePayload
  // rebuilds the row from the wire card; a bare {effort} would eat it).
  const persistEffortProviderDefault = useCallback((): void => {
    // 0.5.11 — provider 读视图车道（副车道会话的档也随其 provider 落绑）。
    const provider = viewModel?.provider;
    const level = gateStatus?.current?.effort;
    if (provider == null || provider === "" || level == null || level === "") {
      notify("当前会话没有生效的推理档，无法设为默认", "warn");
      return;
    }
    const card = (gateStatus?.providers ?? []).find((p) => p.provider === provider);
    if (card === undefined) {
      notify(`找不到供应商 ${provider} 的注册表卡片，无法保存`, "warn");
      return;
    }
    void client
      .settingsSaveProvider(provider, providerEffortSavePayload(card, level))
      .then((r) => {
        if (r.ok) {
          notify(`已设为 ${card.label} 默认推理档:${level} —— 新会话生效`);
          refreshGateStatus();
        } else notify(`保存失败：${r.error}`, "warn");
      })
      .catch((e: unknown) => notify(`保存失败：${e instanceof Error ? e.message : String(e)}`, "warn"));
  }, [client, notify, viewModel?.provider, gateStatus, refreshGateStatus]);

  // ω99-218: #4 — 模型选择器「最近使用」：读 store 初始化 + 快照驱动写点。
  // effect 盯 LIVE status.model 的 {label, provider} 实变（不是 gateStatus —
  // 那份快照在模型切换后不刷新，会漏掉选择器/slash 输入/persona 路由的切换；
  // WS state 帧是唯一全切换面覆盖的信号）。上次已写对存 ref，快照变且 ≠ ref
  // 才 touch（失败 op 不产生快照变化就不记录——诚实写点）；boot 首观察即播种
  // 当前模型（首见=在用，列表从第一天自 populate）。写不回灌快照 = 零自激。
  const [recentModels, setRecentModels] = useState<readonly RecentModel[]>(readRecent);
  const recentModelsRef = useRef<readonly RecentModel[]>(recentModels);
  const lastTouchedModelRef = useRef<RecentModel | null>(null);
  useEffect(() => {
    // 0.5.11 — 记视图车道的模型（副车道切换也进「最近使用」；主车道视图不变）。
    const m = viewModel;
    if (m == null || m.label === "" || m.provider === undefined || m.provider === "") return;
    const entry: RecentModel = { provider: m.provider, model: m.label };
    const last = lastTouchedModelRef.current;
    if (last !== null && last.provider === entry.provider && last.model === entry.model) return;
    lastTouchedModelRef.current = entry;
    const next = writeRecent(touchRecent(recentModelsRef.current, entry));
    recentModelsRef.current = next;
    setRecentModels(next);
  }, [viewModel?.label, viewModel?.provider]);

  return { pickModel, persistModelDefault, persistEffortProviderDefault, recentModels };
}
