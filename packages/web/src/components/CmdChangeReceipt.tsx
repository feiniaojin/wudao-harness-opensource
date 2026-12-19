// 用户报障 12-18（方案C）：「命令改动 N 文件」回执的原位展开形态——
// 摘要行（engine 目录分布文本直出）+ 内嵌清单三态（展开=前10；展开全部=
// 完整清单 240px 滚动帽；收起）。文件名永不默认平铺；完整结构化清单仍走
// 会话改动面板（changes 载荷零改动）。
import React, { useState } from "react";

const PREVIEW_N = 10;

/** 新格式识别（旧史回执同前缀也带 changes——但其文本是「文件：a · b」平铺形，
 *  不得误入本组件当摘要；新格式是「N 文件( · 分布)?」，无「：」）。 */
export const CMD_RECEIPT_RE = /^命令改动 \d+ 文件( ·|$)/;

export function CmdChangeReceipt({ text, changes }: {
  readonly text: string;
  readonly changes: readonly { readonly path: string }[];
}): React.JSX.Element {
  const [open, setOpen] = useState<"closed" | "preview" | "full">("closed");
  const paths = changes.map((c) => c.path);
  const shown = open === "full" ? paths : paths.slice(0, PREVIEW_N);
  const rest = paths.length - PREVIEW_N;
  return (
    <div className="cmd-receipt-wrap">
      <button type="button" className="cmd-receipt" onClick={() => setOpen(open === "closed" ? "preview" : "closed")}>
        <span className="cmd-receipt-line">{text}</span>
        <span className="cmd-toggle">{open === "closed" ? "展开" : "收起"}</span>
      </button>
      {open !== "closed" ? (
        <div className={open === "full" ? "cmd-files-full" : "cmd-files"}>
          {shown.map((p) => <div key={p} className="cmd-file">{p}</div>)}
          {open === "preview" && rest > 0 ? (
            <button type="button" className="cmd-all" onClick={() => setOpen("full")}>{`… 其余 ${rest} 个文件 · 展开全部`}</button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
