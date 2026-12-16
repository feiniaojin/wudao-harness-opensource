// BootSummaryBar — 146 真机走查弧 A（问题 2 + 5）：欢迎面的系统通知摘要条。
//
// 旧形：boot 通知以工程原文直出在欢迎屏史区（悬浮大卡，走查主面问题 2），
// 且截胡了「问候→CTA→输入」的垂直动线（问题 5）。新形：贴在输入框上方的
// 一条可折叠摘要——默认一行（图标化警告 + 人话概括「3 个工具已就绪 ·
// 1 条注意」），点开才见逐条明细；明细里英文原文译人话、`mcp__X__Y` 工具名
// 收进等宽小字不抢行、「小精灵」等内部词出清、树形字符弃用。
//
// 146 弧 C（最后一公里文案层）三修：
//   · [去信任] 行动入口：trust 警告族的明细配行动钮（onTrustAction 缝由
//     SimpleShell 装配——预填 /trust 进输入框）；缝缺席时退指路文案（老挂载
//     点/测试双不破）。
//   · 绝对路径悬停：做过路径压缩（→basename）的明细行 title 带原句——全路径
//     不直出但悬停可达。
//   · 折叠行工具段点名形（boot-digest 升「已加载 MiniMax 联网搜索等 4 个
//     工具」）在本面直出。
//
// 识别/翻译在 src/boot-digest.ts（纯函数层，测试同源钉）。动效挂 P3 toast
// 语言：入场一档 toast-in（dur-med + 单一 ease，transform/opacity 两属性），
// 明细展开骑 .pop 家族的 pop keyframe；reduced-motion 由全局塌缩块灭灯。
// 零通知零渲染（零噪音门——245 健康行同款纪律）。
import { useState } from "react";
import { digestBootNotices, digestCollapsedLine, isMachineToolName } from "../boot-digest.js";
import { Icon } from "./Icon.js";
import { IconCheck } from "./icons.js";

export function BootSummaryBar({ notices, onTrustAction }: {
  /** 欢迎面（会话为空时）的普通通知文本（card:true 的注入卡不入此列——
   *  它们是内容不是系统状态，照旧在史区渲染）。 */
  readonly notices: readonly string[];
  /** 146 弧 C：trust 警告族的行动入口（[去信任] 钮的 onClick——SimpleShell
   *  预填 /trust）。缺席时明细退指路文案（「在输入框输入 /trust」）。 */
  readonly onTrustAction?: () => void;
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false);
  const digest = digestBootNotices(notices);
  const line = digestCollapsedLine(digest);
  if (line === null) return null;
  const warn = digest.warnCount > 0;
  return (
    <div className="bootbar" data-open={open} data-variant={warn ? "warn" : "info"}>
      <button
        type="button"
        className="bootbar-head"
        aria-expanded={open}
        aria-label={open ? "收起系统状态明细" : "展开系统状态明细"}
        title={open ? "收起明细" : "查看启动状态明细"}
        onClick={() => setOpen(!open)}
      >
        {warn ? (
          <Icon name="triangle-alert" size={11} className="ic" />
        ) : (
          <IconCheck size={11} className="ic" />
        )}
        {/* 用户报障（12-16）：展开态头行换中性短题——摘要句已在明细首条，
            头行再出就是同句两现。收起恢复摘要句。 */}
        <span className="bootbar-line">{open ? "系统状态" : line}</span>
        <span className="bootbar-caret" aria-hidden={true}>{open ? "▴" : "▾"}</span>
      </button>
      {open ? (
        <div className="bootbar-detail" role="region" aria-label="启动状态明细">
          {digest.items.map((item, i) => (
            <div key={i} className="bootbar-item" data-variant={item.variant}>
              {item.variant === "warn" ? <Icon name="triangle-alert" size={11} className="ic" /> : null}
              <div className="bootbar-item-body">
                <span
                  className="bootbar-item-line"
                  // 146 弧 C：路径压缩行的悬停全路径（/Users/… 不直出但可达）。
                  {...(item.titleText !== undefined ? { title: item.titleText } : {})}
                >
                  {item.summary}
                </span>
                {item.detailText !== undefined ? (
                  <span className="bootbar-item-note">{item.detailText}</span>
                ) : null}
                {item.action === "trust" ? (
                  onTrustAction !== undefined ? (
                    <button type="button" className="bootbar-act" onClick={onTrustAction}>
                      去信任
                    </button>
                  ) : (
                    <span className="bootbar-item-note">在输入框输入 /trust 可查看并信任。</span>
                  )
                ) : null}
                {item.detailTools !== undefined && item.detailTools.length > 0 ? (
                  // 146 问题 2：工具名收进等宽小字、缩进列表不抢行；mcp__ 桥名
                  // 是机器语（.bootbar-tool 钉 mono + caption 档）。
                  <ul className="bootbar-tools">
                    {item.detailTools.map((name) => (
                      <li key={name} className={isMachineToolName(name) ? "bootbar-tool machine" : "bootbar-tool"}>
                        {name}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
