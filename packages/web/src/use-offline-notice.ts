// use-offline-notice — 用户实报（2026-12-16）闪烁根因的呈现门：连接态
// （engine 传输面语义）对每次 SSE/WS error 事件都同步翻 "reconnecting"、
// 重连成功又翻回 "connected"——这是传输层该有的裸真（op 排队/重连梯子/
// submit 门都吃它），但「用户可见的离线横幅」直接挂裸状态就随网络瞬断
// 高频闪烁。本 hook 只动呈现：离线持续 ≥1.5s 才亮（去抖显示），恢复即时
// 灭，再亮需重满 1.5s（不回弹）。连接态本身零改动。
import { useEffect, useState } from "react";

/** 显示迟滞：连接持续非 connected 超过该毫秒数，离线横幅才点亮。亚秒级
 * 瞬断（浏览器原生自动重连通常 <1s 完成）不再闪屏。 */
export const OFFLINE_NOTICE_DELAY_MS = 1500;

/** 离线横幅的呈现门。`offline` = 裸连接态判死（如 `connection !==
 * "connected"`）。返回值只该喂给「给人看的横幅/指示器」——一切行为门
 * （submit disabled、op 排队）继续吃裸状态。 */
export function useOfflineNotice(offline: boolean): boolean {
  const [notice, setNotice] = useState(false);
  useEffect(() => {
    if (!offline) {
      setNotice(false); // 恢复即时隐藏；防回弹由显示门兜底（再亮需重满门宽）
      return;
    }
    const t = setTimeout(() => setNotice(true), OFFLINE_NOTICE_DELAY_MS);
    return () => clearTimeout(t); // 瞬断期内恢复：门作废，下次从头计时
  }, [offline]);
  return notice;
}
