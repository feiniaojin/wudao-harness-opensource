// TurnSummaryCard — 用户终裁 12-18 回合总结卡 v5a 粗环（终形参照
// /tmp/turncard-v5.html 的 v5a 段，取代 v4a 白卡+绿钩+分段条）：白卡柔影
// （与工具产物卡同构：surface 底 + radius-md + elev-2）+ 64px 双色粗环
// （SVG stroke 弧：浅绿底环 + 深绿=模型弧 + 中绿=工具弧，弧长=占比，环心
// 空无一物——环取代 v4a 绿钩圆标的视觉位）+ 「本回合 耗时 X」（mono 主绿
// 加重）+ 清单行（色点/名称/mono 时长/次数纯灰字/行尾灰百分比）。
//
// 百分比与弧长同口径：该段 ms /（模型+工具）归一化（与 v4a 条宽同源）——
// 头部总耗时与清单和可以不等（总墙钟含调度空隙，引擎计量口径）。四舍五入
// 取模型占比、工具补差，两段恒和 100。
// 缺段退化规则：两段皆正→双弧；只一段正→单弧整环（该行 100%）；两段皆无
// （`<1s` 回合 / 纯文本计量）→ 弧与清单省略，卡退为底环 + 头行（清单只看
// 段在场与否——`模型 <1s` 仍如实列出原文）。
import React from "react";
import type { TurnStats } from "../turn-summary.js";

// 64px 环的几何（v5a 原型）：viewBox 88 栅格、c 44、r 34、stroke 16px 加粗
// （stroke-width 在 CSS 声明）；圆周 = 2πr ≈ 213.6，dasharray 一位小数。
const RING_R = 34;
const RING_C = 2 * Math.PI * RING_R;
const fmt = (n: number): string => n.toFixed(1);

/** 清单行的一条：色点（与弧同色族，CSS 类对位）+ 名称 + mono 时长 +
 * 次数（工具行专属，纯灰字无胶囊）+ 行尾灰百分比（margin-left:auto 靠右）。 */
function ListRow({ sw, name, dur, count, pct }: {
  readonly sw: "m" | "t";
  readonly name: string;
  readonly dur: string;
  readonly count?: number;
  readonly pct: number;
}): React.JSX.Element {
  return (
    <div className="tsum-li">
      <i className={`tsum-sw tsum-sw-${sw}`} aria-hidden={true} />
      <span className="tsum-nm">{name}</span>
      <span className="tsum-dur">{dur}</span>
      {count !== undefined ? <span className="tsum-count">{`${count} 次`}</span> : null}
      <span className="tsum-pct">{`${pct}%`}</span>
    </div>
  );
}

export function TurnSummaryCard({ stats }: { readonly stats: TurnStats }): React.JSX.Element {
  const model = stats.modelMs !== undefined && stats.modelMs > 0 ? stats.modelMs : 0;
  const tool = stats.toolMs !== undefined && stats.toolMs > 0 ? stats.toolMs : 0;
  const hasModel = stats.modelText !== undefined;
  const hasTool = stats.toolText !== undefined;
  const two = model > 0 && tool > 0;
  // 四舍五入取模型占比、工具补差（恒和 100）；单段在 = 100%，皆无 = 0。
  const modelPct = two ? Math.round((model / (model + tool)) * 100) : model > 0 ? 100 : 0;
  const toolPct = two ? 100 - modelPct : tool > 0 ? 100 : 0;
  const modelLen = (modelPct / 100) * RING_C;
  const toolLen = (toolPct / 100) * RING_C;
  return (
    <div className="tsum" data-receipt="stats">
      {/* 环=完成语义的视觉位（取代 v4a 绿钩）：底环常驻，模型弧从 12 点起
          （svg rotate(-90deg)），工具弧接尾（负 offset=模型弧长）。环心
          空无一物——总耗时在头行。 */}
      <div className="tsum-ring" aria-hidden={true}>
        <svg viewBox="0 0 88 88">
          <circle className="tsum-ring-bg" cx="44" cy="44" r="34" fill="none" strokeWidth={16} />
          {modelPct > 0 ? (
            <circle
              className="tsum-ring-m"
              cx="44" cy="44" r="34" fill="none" strokeWidth={16}
              strokeDasharray={`${fmt(modelLen)} ${fmt(RING_C)}`}
            />
          ) : null}
          {toolPct > 0 ? (
            <circle
              className="tsum-ring-t"
              cx="44" cy="44" r="34" fill="none" strokeWidth={16}
              strokeDasharray={`${fmt(toolLen)} ${fmt(RING_C)}`}
              strokeDashoffset={fmt(-modelLen)}
            />
          ) : null}
        </svg>
      </div>
      <div className="tsum-main">
        <div className="tsum-top">
          <span className="tsum-title">{"本回合"}</span>
          <span className="tsum-total">{`耗时 ${stats.totalText}`}</span>
        </div>
        {hasModel ? <ListRow sw="m" name="模型" dur={stats.modelText!} pct={modelPct} /> : null}
        {hasTool ? <ListRow sw="t" name="工具" dur={stats.toolText!} count={stats.toolCount} pct={toolPct} /> : null}
      </div>
    </div>
  );
}
