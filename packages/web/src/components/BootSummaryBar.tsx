// BootSummaryBar — 系统通知行组（用户裁定 12-18 方案 B：通栏浅灰底行 +
// 点击展开）。原话脉络：「系统消息不需要卡片啊，就按照文字消息……系统消
// 息属于是通知」→ 三原型（/tmp/sysmsg-variants.html）里用户选定 B 案。
//
// 演进史：146 弧 A 的可折叠摘要条 → 弧 G ① 迁入会话流 → 弧 T4 并入 hero
// 收尾 → 12-17 二轮系统信息卡（.toolcard 同皮 + 卡头「系统」）→ 12-18 去
// 卡片化（文字行组 + wash 底 + elev 阴影）→ 本轮**方案 B 终形**：阴影/
// wash 整体退役，每条通知 = 占满行宽的浅灰底行（--pill 族映射到既有
// surface-2 令牌；小圆角 radius-sm 档；无边框、无阴影、无浮卡）。
//
// 交互（用户裁定的补充条）：**默认只显示一行**——超长截断省略号；**点该行
// toggle 展开**完整信息（多行正文、工具名 mono 清单逐行列出、trust
// [去信任] 钮等明细；浅灰底保持、多行自然撑高），再点收起回单行。展开态
// 底色深半档（--hover 洗，仍在灰族内，无新结构）。行级展开态 = React
// state（每行独立）；行面是原生 <button>（键盘 Enter/Space 原生可达）+
// aria-expanded；无折叠头行、无计数句（去折叠报障的负钉语义保持——展开
// 是行的自然行为，不是折叠控件回潮）。
//
// 展开指示（用户裁定 12-18：「多长的情况下，最好是有个『展开』或者『>』」
// → ▸/▾ 字形被否「太难看太小气」改文字 → 追报「单行系统消息居然也有展
// 开和收起？」→ **两报障定则：有隐藏载荷才展开，字数阈值整体退役**）：
// 工具型行（藏工具名清单）恒可展开——短摘句也要「展开」（报障 ①「已加载
// …等 N 个工具」应可展开，展开看的就是清单）；纯摘句型（思考深度——
// summary 即全文）**永不展开**（报障 ②：长文本截断不构成展开理由，title
// 悬停兜底）；trust 短行行动钮行内直出、不展开。可展开的行行尾右贴
// caption 档灰字「展开」，展开态同位换「收起」。
// 判定 = 纯函数（jsdom 直测、与 boot-digest 同处可钉域）。
//
// 识别/翻译在 src/boot-digest.ts（纯函数层，测试同源钉）。挂载位保持弧
// T4 的并入语义（hero 收尾区——EmptyHero 的 systemRow 缝，简洁面/高级面/
// buddy 面三面同位）。零通知零渲染（零噪音门——245 健康行同款纪律）。
import { useState } from "react";
import { digestBootNotices, isMachineToolName, type NoticeDigest } from "../boot-digest.js";

export function BootSummaryBar({ notices, onTrustAction }: {
  /** 欢迎面（会话为空时）的普通通知文本（card:true 的注入卡不入此列——
   *  它们是内容不是系统状态，照旧在史区渲染）。 */
  readonly notices: readonly string[];
  /** 146 弧 C：trust 警告族的行动入口（[去信任] 钮的 onClick——SimpleShell
   *  预填 /trust）。缺席时行内退指路小字（「在输入框输入 /trust」）。 */
  readonly onTrustAction?: () => void;
}): React.JSX.Element | null {
  const digest = digestBootNotices(notices);
  if (digest.items.length === 0) return null;
  return (
    <div className="sysnotes">
      {digest.items.map((item, i) => (
        <SysNoteRow key={i} item={item} onTrustAction={onTrustAction} />
      ))}
    </div>
  );
}

/** 行是否可展开（带「展开/收起」指示）：**有隐藏载荷才展开**（用户两报
 *  障 12-18 定则；字数阈值整体退役——截断不构成展开理由）。
 *  · 工具型（detailTools 非空）：摘句背后藏工具名清单 → 恒可展开（摘句
 *    再短也要「展开」——展开看的就是清单）；
 *  · 补充句型（无行动钮、detailText 实质长于 summary 的额外信息）→
 *    可展开；
 *  · trust 族（action 在场）：行动钮已行内直出，零隐藏载荷 → 不展开；
 *  · 纯摘句型（思考深度等——summary 即全文，detailText 缺席）→ 永不
 *    展开。纯函数，jsdom 直测。 */
export function sysRowExpandable(item: NoticeDigest): boolean {
  if (item.detailTools !== undefined && item.detailTools.length > 0) return true;
  if (item.action !== undefined) return false; // trust：钮行内直出，不展开
  return item.detailText !== undefined && item.detailText.trim().length > item.summary.trim().length;
}

/** 一条通知 = 一行（方案 B）。可展开行（有隐藏载荷）：行面是原生按钮
 *  （点击/Enter/Space toggle 展开），行尾「展开/收起」指示，展开态 =
 *  完整内容（主句自然换行 + 明细区）。纯摘句行：**纯静态文字**——DIV
 *  非按钮、零指示零 aria；trust 行动钮例外：行内直出（onTrustAction
 *  缺席退行内指路小字）。 */
function SysNoteRow({ item, onTrustAction }: {
  readonly item: NoticeDigest;
  readonly onTrustAction?: () => void;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const expandable = sysRowExpandable(item);
  const titleProps = item.titleText !== undefined ? { title: item.titleText } : {};
  return (
    <div
      className="sys-note"
      data-variant={item.variant}
      {...(open ? { "data-open": "open" } : {})}
    >
      {/* 行面：可展开行（有隐藏载荷）默认单行（主句区 nowrap+ellipsis 截
          断），展开态换 natural 换行；「展开/收起」指示在行尾右贴（flex
          截断区外）——aria-hidden（状态已由 aria-expanded 承载，不重复读
          字）。146 弧 C：路径压缩行的悬停全路径（/Users/… 不直出但可达）。 */}
      {expandable ? (
        <button
          type="button"
          className="sys-note-line"
          aria-expanded={open}
          onClick={() => { setOpen(!open); }}
          {...titleProps}
        >
          <span className="sys-note-main">{item.summary}</span>
          <span className="sys-note-toggle" aria-hidden="true">{open ? "收起" : "展开"}</span>
        </button>
      ) : (
        // 纯摘句行（两报障定则）：summary 即全文——纯静态文字，不是按钮、
        // 零展开语义；trust 行动钮例外行内直出（不再藏进展开态）。
        <div className="sys-note-line" {...titleProps}>
          <span className="sys-note-main">{item.summary}</span>
          {item.action === "trust" ? (
            onTrustAction !== undefined ? (
              <button type="button" className="sys-act" onClick={onTrustAction}>
                去信任
              </button>
            ) : (
              <span className="sys-note-hint">在输入框输入 /trust 可查看并信任。</span>
            )
          ) : null}
        </div>
      )}
      {open ? (
        <div className="sys-note-detail">
          {item.detailText !== undefined ? (
            <div className="sys-note-text">{item.detailText}</div>
          ) : null}
          {item.action === "trust" ? (
            onTrustAction !== undefined ? (
              <button type="button" className="sys-act" onClick={onTrustAction}>
                去信任
              </button>
            ) : (
              <span className="sys-note-text">在输入框输入 /trust 可查看并信任。</span>
            )
          ) : null}
          {item.detailTools !== undefined && item.detailTools.length > 0 ? (
            // 工具名 mono 清单逐行列出（用户裁定 12-18）：mcp__ 桥名是机器
            // 语（.sys-tool 钉 mono + caption 档），不与人话主句同行。
            <ul className="sys-tools">
              {item.detailTools.map((name) => (
                <li key={name} className={isMachineToolName(name) ? "sys-tool machine" : "sys-tool"}>
                  {name}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
