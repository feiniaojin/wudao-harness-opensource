// 145 下弧③（App 三壳拆分，纯搬家）：设置页覆盖面自 App.tsx 外提——
// App 的 settingsOpen 整页换壳位原样迁出（SettingsPage 的 props 线程化 +
// 三个 inline 缝：关页重读矩阵/偏好 chip 就地换面（armFaceSwap 同拍）/
// 本地 accent 拾取的陈旧回复卫兵），行为零变、JSX 逐字节同形（与
// AppBanners/AppModals 同族的外提渲染面先例）。
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { DriverStatus, SettingsStatus, UiClient } from "../protocol.js";
import { SettingsPage } from "./SettingsPage.js";
import type { NotifyFn } from "../notice-variant.js";
import type { AppUiMode } from "./SimpleShell.js";

/** The settings overlay face — App 的整页换壳位（自 App.tsx 外提，行为零变）。 */
export function AppSettingsFace(props: {
  readonly client: UiClient;
  readonly status: DriverStatus | null;
  /** final-review F1 的停靠权限横幅位（pendingPermission 在场即真）。 */
  readonly pendingAsk: boolean;
  readonly setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  readonly gateStatus: SettingsStatus | null;
  readonly setGateStatus: Dispatch<SetStateAction<SettingsStatus | null>>;
  readonly refreshGateStatus: () => void;
  readonly armFaceSwap: () => void;
  readonly setUiMode: Dispatch<SetStateAction<AppUiMode>>;
  readonly notify: NotifyFn;
  readonly accentTouched: MutableRefObject<boolean>;
}): React.JSX.Element {
  const { client, status, pendingAsk, setSettingsOpen, gateStatus, setGateStatus, refreshGateStatus, armFaceSwap, setUiMode, notify, accentTouched } = props;
  return (
    <SettingsPage
      client={client}
      status={status}
      // final-review F1: the same ask state that mounts the inline
      // .permission-card — the settings page replaces that column, so a
      // parked ask needs the page's own persistent banner naming it.
      pendingAsk={pendingAsk}
      onClose={() => {
        setSettingsOpen(false);
        // The settings page is the other surface where a key can land —
        // refresh the banner's matrix when it closes.
        refreshGateStatus();
      }}
      // ui-review-r2 I8: the 偏好 mode chips flip the LIVE shell the
      // moment the write lands. 144 P4 §1（模式切换去重载）：回执的
      // 「重载后完全生效」退役——换面已是就地的（草稿/滚动位/输入历史
      // 各有保序通道），文案不再教用户重载（审计 144 根因 1 的化石句）。
      // armFaceSwap 与 setUiMode 同拍：旧面滚动位在重渲染前一拍入 seed。
      onModeApplied={(mode) => {
        armFaceSwap();
        setUiMode(mode);
        notify(`已切换到${mode === "simple" ? "简洁模式" : mode === "buddy" ? "Buddy 模式" : "高级模式"}`);
      }}
      // ui-review-r4 I2: the local pick arms the stale-reply guard.
      onAccentPicked={() => {
        accentTouched.current = true;
      }}
      // ω99-234: #2 — the re-homed 语言 chip's value feed（迁移的挂载位
      // 搬家：composer 两挂载点停传三 props，设置页独苗收
      // gateStatus.language；旧服务端 null → 段隐藏）。The WRITE lane
      // lives inside the 偏好 tab (its settingsSet rides the page's
      // toasts — the App notify renders in the chat column this page
      // replaces, the receipt would be invisible).
      language={gateStatus?.language ?? null}
      // PR#6：页内写操作重读到的 settingsStatus 直接回写 gateStatus——
      // 语言默认值/供应商矩阵不必关页重开才跟上真值（社区贡献语义）。
      onSettingsChanged={setGateStatus}
    />
  );
}
