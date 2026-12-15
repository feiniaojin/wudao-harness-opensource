// ω99-317（P5 T5.3 外提）——「定时 N」chip + 定时任务管理面板的状态族
// （App.tsx 瘦身弧，纯搬家：行快照/动作回执/面板开合原样迁出，行为零变）。
// 数据语义见原注释（随迁）：行快照与 313 侧栏 ⏰ 同节拍（会话切换 /
// sessionsEpoch bump 重读）+ schedEpoch（管理动作回执 bump → 开着的面板
// 就地翻新）；旧 server 无 op 或读败 → null → chip 静默隐藏（313 同款
// 缺省，绝不白屏）。会话名 join 的全量行（schedSessions）由 App 的同一趟
// sessions 读喂入（255 W2 的「零多余重读」钉——本 hook 不另开读节拍）。
import { useCallback, useEffect, useState } from "react";
import type { ScheduleListRow, UiClient } from "./protocol.js";
import type { NoticeVariant } from "./notice-variant.js";

/** 定时任务面板/芯片的 App 缝状态（P5 T5.3 自 App.tsx 外提，行为零变）。 */
export function useSchedulesFace(
  client: UiClient,
  notify: (text: string, variant?: NoticeVariant) => void,
  sessionId: string | undefined,
  sessionsEpoch: number,
): {
  readonly rows: readonly ScheduleListRow[] | null;
  readonly open: boolean;
  readonly setOpen: (v: boolean) => void;
  readonly onToggle: (id: string, enabled: boolean) => void;
  readonly onRemove: (id: string) => void;
  readonly onRun: (id: string, resetBreaker: boolean) => void;
} {
  const [rows, setRows] = useState<readonly ScheduleListRow[] | null>(null);
  const [epoch, setEpoch] = useState(0);
  const [open, setOpen] = useState(false);

  // 「定时 N」chip 的数据车道：schedulesList 的行快照（会话切换 /
  // sessionsEpoch bump / 管理动作回执三节拍重读；读败 → null → 静默隐藏）。
  useEffect(() => {
    let cancelled = false;
    client
      .schedulesList()
      .then((rs) => {
        if (!cancelled) setRows(rs);
      })
      .catch(() => {
        if (!cancelled) setRows(null);
      });
    return () => {
      cancelled = true;
    };
  }, [client, sessionId, epoch, sessionsEpoch]);

  // 管理面三动作的公共收尾：守护中文回执原样 notify（ok/false 皆然——回执
  // 本身就是用户可读的判决），然后 bump 纪元就地重读行快照。传输层错误
  // （掉线/旧 server）走 ⚠️ 前缀的失败通知。
  const actionFailed = useCallback(
    (e: unknown): void => {
      notify(`定时任务操作没成功：${e instanceof Error ? e.message : String(e)}`, "warn");
    },
    [notify],
  );
  const onToggle = useCallback(
    (id: string, enabled: boolean): void => {
      void client.schedulesSetEnabled(id, enabled).then(
        (r) => {
          notify(r.message);
          setEpoch((e) => e + 1);
        },
        actionFailed,
      );
    },
    [client, notify, actionFailed],
  );
  const onRemove = useCallback(
    (id: string): void => {
      void client.schedulesRemove(id).then(
        (r) => {
          notify(r.message);
          setEpoch((e) => e + 1);
        },
        actionFailed,
      );
    },
    [client, notify, actionFailed],
  );
  const onRun = useCallback(
    (id: string, resetBreaker: boolean): void => {
      void client.schedulesRunNow(id, resetBreaker ? { resetBreaker: true } : undefined).then(
        (r) => {
          notify(r.message);
          setEpoch((e) => e + 1);
        },
        actionFailed,
      );
    },
    [client, notify, actionFailed],
  );

  return { rows, open, setOpen, onToggle, onRemove, onRun };
}
