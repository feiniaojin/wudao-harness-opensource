// 146 真机走查弧 A（问题 2）——欢迎面系统通知的人话摘要（纯函数层）。
//
// 走查发现（docs/research/146-visual-walkthrough-1.md 主面问题 2）：boot 后
// 的系统通知（workspace not trusted / 工具已加载 / 推理配置）以工程原文直出
// ——英文原文、`mcp__X__Y` 工具名、「小精灵」内部词、`↳` 树形字符——挤在
// 欢迎屏与输入框之间成一叠悬浮大卡。修法是输入框上方的可折叠摘要条：默认
// 一行人话概括（图标化警告 + 计数），点开才见明细；明细里英文原文译人话、
// 工具名收进等宽小字、内部词出清、树形字符弃用。
//
// 本模块只做「识别 + 翻译」，零 DOM：渲染面在 components/BootSummaryBar.tsx，
// 语义变体沿用 notice-variant 的三态（warn/ok/info）。识别不到的未知通知
// 原样透传（诚实优先——不认识的系统消息不假装翻译过）。
//
// 146 弧 C（最后一公里文案层）三修：
//   · trust 族全译：engine 有四条英文信任警告（trust.ts 的 base / skills.ts
//     ×2 / plugins.ts ×1 的「… skipped — workspace not trusted」变体），弧 A
//     只 startsWith 匹配了 base——其余变体漏翻直出。改 includes 族匹配，全部
//     译「工作区尚未信任」+ 行动入口（action:"trust"——渲染面出 [去信任] 钮，
//     缺席时指路文案兜底）。
//   · 工具汇总点名：折叠行从「N 个工具已就绪」升「已加载 MiniMax 联网搜索
//     等 N 个工具」——第一个人话名点名（mcp__ 桥名译人话，词典兜底原段）。
//   · 绝对路径人话：通知文本里的 /Users/…、/home/… 段换 basename（titleText
//     存原句供渲染面悬停全路径）。
import { classifyNotice, type NoticeVariant } from "./notice-variant.js";

/** 一条通知的人话摘要。 */
export interface NoticeDigest {
  /** 语义变体（warn=注意，ok=就绪回执，info=陈述）。 */
  readonly variant: NoticeVariant;
  /** 折叠行/明细头的人话一句话。 */
  readonly summary: string;
  /** 明细正文的人话补充句（缺席 = summary 已说全）。 */
  readonly detailText?: string;
  /** 工具名清单（「工具已加载」族）——渲染面收进等宽小字、缩进列表。 */
  readonly detailTools?: readonly string[];
  /** 行动入口（146 弧 C）：trust = 信任警告族——渲染面出 [去信任] 钮
   *  （onTrustAction 缺席时退指路文案）。 */
  readonly action?: "trust";
  /** summary 做过绝对路径压缩（→basename）时的原句——渲染面 title 悬停
   *  全路径（146 弧 C：/Users/… 直出退役）。 */
  readonly titleText?: string;
}

/** 工具名是否走等宽小字（mcp__ 桥名是机器语——146 问题 2 的点名项）。 */
export function isMachineToolName(name: string): boolean {
  return name.startsWith("mcp__");
}

/** mcp 桥名工具段的人话词典（server 段是品牌名直出；词典缺席回退下划线
 *  换空格的原文——诚实优先，不猜语义）。 */
const MCP_TOOL_LABELS: Readonly<Record<string, string>> = {
  web_search: "联网搜索",
  web_search_prime: "联网搜索",
  understand_image: "图像理解",
  analyze_image: "图像分析",
  analyze_video: "视频解读",
  analyze_data_visualization: "图表解读",
  diagnose_error_screenshot: "报错解读",
  ui_to_artifact: "界面转代码",
  ui_diff_check: "界面比对",
  extract_text_from_screenshot: "截图取字",
  understand_technical_diagram: "图纸解读",
  fetch: "网页读取",
  web_reader: "网页阅读",
  webReader: "网页阅读",
};

/** 工具名 → 人话名（146 弧 C）：`mcp__MiniMax__web_search` → 「MiniMax 联网
 *  搜索」。非 mcp 桥名（read_file 等内置工具）原样——它们在工具卡有自己的
 *  中文名体系，摘要里点名不抢戏。纯函数。 */
export function humanizeToolName(name: string): string {
  if (!isMachineToolName(name)) return name;
  const parts = name.split("__");
  if (parts.length < 3) return name;
  const server = parts[1]!;
  const tool = parts.slice(2).join("__");
  return `${server} ${MCP_TOOL_LABELS[tool] ?? tool.replaceAll("_", " ")}`;
}

/** 「↳ 工具已加载：a, b（…）」的工具名拆取；非该族 → null。 */
function toolsLoadedOf(text: string): readonly string[] | null {
  const m = /^↳ 工具已加载：(.+?)（/.exec(text);
  if (m === null) return null;
  return m[1]!.split(", ").map((s) => s.trim()).filter((s) => s !== "");
}

/** 推理配置行的人话化：前缀换思考深度，内部词出清（小精灵/子代理）。 */
export function humanizeReasoningLine(text: string): string {
  return text
    .replace(/^推理配置：/, "思考深度：")
    .replace(/小精灵/g, "桌面小窗")
    .replace(/子代理/g, "后台代理")
    .replace(/同主对话/g, "随主对话");
}

/** 通知文本里的绝对路径段（/Users/… / /home/…）→ basename；返回压缩句 +
 *  被摘出的全路径清单（渲染面 title 悬停）。纯函数（146 弧 C）。 */
export function humanizeAbsPath(text: string): { text: string; paths: readonly string[] } {
  const re = /(?:\/Users\/[\w.-]+|\/home\/[\w.-]+)\/[^\s，。；）)、·]+/g;
  const paths: string[] = [];
  const out = text.replace(re, (p) => {
    paths.push(p);
    const base = p.split("/").pop() ?? p;
    return base;
  });
  return { text: out, paths };
}

/**
 * 单条通知文本 → 人话摘要。纯函数；识别不到的家族原样透传（variant 走
 * classifyNotice 的 ⚠️/✅ 前缀兜底）。
 */
export function digestNoticeText(text: string): NoticeDigest {
  // 先剥 ⚠️/✅/ℹ️ 前缀拿变体——engine 的 trust 通知带 ⚠️ 前缀。
  const classified = classifyNotice(text);
  const body = classified.text;

  const tools = toolsLoadedOf(body);
  if (tools !== null) {
    const label = humanizeToolName(tools[0]!);
    return {
      variant: "ok",
      summary: tools.length > 1 ? `已加载 ${label}等 ${tools.length} 个工具` : `已加载 ${label}`,
      detailText: "本次启动接入的工具：",
      detailTools: tools,
    };
  }
  // 146 弧 C：includes 族匹配——skills.ts/plugins.ts 的「… skipped —
  // workspace not trusted」变体不以 base 开头，弧 A 的 startsWith 漏了它们
  // （复走查摘要条明细英文直出的根因）。四条变体在此全译。
  if (body.includes("workspace not trusted")) {
    // trust.ts formatTrustGateNotice 的 pinStale 分支追加中文行（被信任的
    // 资源已变更）——一句话带出，用户需要知道「重新确认」而非「首次信任」。
    const stale = body.includes("已变更");
    return {
      variant: "warn",
      summary: "工作区尚未信任",
      detailText: stale
        ? "部分项目能力（技能/插件/权限放宽）已暂停；此前信任过的内容有变化，需要重新确认一次。"
        : "部分项目能力（技能/插件/权限放宽）已暂停。",
      action: "trust",
    };
  }
  if (body.startsWith("推理配置：")) {
    return { variant: "info", summary: humanizeReasoningLine(body) };
  }
  // 148 走查弧 F（九件之 4）——工作目录切换通知的独立族。走查实见
  // 「mengshuling-pro (mengshuling-pro)」：engine 的通知原文是
  // `agent 工作目录已切换 → ${basename} (${path})`，兜底族 humanizeAbsPath
  // 把括号里的绝对路径也压成 basename → 同词复读。本族在压缩前接管：
  // 摘要只留一个目录名（title 悬停可达全路径原句），括号冗余根治。
  if (body.startsWith("agent 工作目录已切换 → ")) {
    const target = body.slice("agent 工作目录已切换 → ".length);
    const m = /^([^（(]*)[（(](.*)[)）]\s*$/.exec(target);
    const name = m !== null ? m[1]!.trim() : target.trim();
    return { variant: "info", summary: `工作目录已切换 → ${name}`, titleText: body };
  }
  if (body.startsWith("技能钩子已挂载")) {
    return { variant: "info", summary: "技能钩子已挂载（会话内生效）" };
  }
  // 兜底透传族：绝对路径段人话化（/Users/… → basename，titleText 存原句）。
  const plain = humanizeAbsPath(body);
  if (plain.paths.length > 0) {
    return { variant: classified.variant, summary: plain.text, titleText: body };
  }
  return { variant: classified.variant, summary: body };
}

/** 整份欢迎面通知的摘要汇总。 */
export interface BootDigest {
  /** 逐条人话摘要（输入序）。 */
  readonly items: readonly NoticeDigest[];
  /** 「工具已加载」族累计的工具数（0 = 无该族通知）。 */
  readonly readyTools: number;
  /** 工具族第一个人话名（点名用；无工具族 → null）。146 弧 C。 */
  readonly firstToolLabel: string | null;
  /** warn 变体条数。 */
  readonly warnCount: number;
}

/** 通知文本清单 → 摘要汇总。纯函数。 */
export function digestBootNotices(texts: readonly string[]): BootDigest {
  const items: NoticeDigest[] = [];
  let readyTools = 0;
  let firstToolLabel: string | null = null;
  let warnCount = 0;
  for (const t of texts) {
    const d = digestNoticeText(t);
    if (d.detailTools !== undefined) {
      readyTools += d.detailTools.length;
      if (firstToolLabel === null && d.detailTools.length > 0) {
        firstToolLabel = humanizeToolName(d.detailTools[0]!);
      }
    }
    if (d.variant === "warn") warnCount += 1;
    items.push(d);
  }
  return { items, readyTools, firstToolLabel, warnCount };
}

/**
 * 折叠行的一行文案。146 弧 C：工具段点名升形——「已加载 MiniMax 联网搜索
 * 等 4 个工具」（单人「已加载 MiniMax 联网搜索」）；注意段「N 条注意」不动。
 * 空输入 → null（零通知零渲染——零噪音门）。纯函数。
 */
export function digestCollapsedLine(d: BootDigest): string | null {
  const parts: string[] = [];
  if (d.readyTools > 0) {
    parts.push(
      d.firstToolLabel === null
        ? `${d.readyTools} 个工具已就绪`
        : d.readyTools > 1
          ? `已加载 ${d.firstToolLabel}等 ${d.readyTools} 个工具`
          : `已加载 ${d.firstToolLabel}`,
    );
  }
  if (d.warnCount > 0) parts.push(`${d.warnCount} 条注意`);
  if (parts.length === 0) {
    // 无工具无注意，但有 info/ok 通知——仍给一行计数（内容在明细里）。
    if (d.items.length === 0) return null;
    return `${d.items.length} 条动态`;
  }
  return parts.join(" · ");
}

// ---------------------------------------------------------------------------
// 146 走查弧 D — 旧史条渲染期人话（终审验证说明的后续）
// ---------------------------------------------------------------------------

/**
 * 历史通知条的展示形（146 弧 D）。复用判定记档：digestNoticeText 的词典
 * 函数（trust 族全译/工具汇总/推理配置/绝对路径压缩）**可直接复用**为翻
 * 译引擎；不能直接复用的是其 NoticeDigest 出形——那是折叠摘要条形
 * （action/detailTools 服务 BootSummaryBar 的展开明细与行动钮），历史
 * 胶囊是单行事实记录。故写本窄适配：只取 text（人话主句）、detailText
 * （补充句，entry 无自带明细时进展开块）、title（原句——悬停可达，弧 C
 * 「全路径悬停可达」同款诚实门）；action 不带（[去信任] 是 boot 当下的
 * 行动，历史条是已发生的事实）；detailTools 不带（title 原句里工具清单
 * 全量可达，不在胶囊里复刻明细列表）。
 *
 * 盘上纪律：append-only——旧 JSONL 原文一字不动，本函数只活在渲染路径
 * （HistoryList 的 NoticeBubble/NoticeGroup）。未知族原样透传（不认识的
 * 系统消息不假装翻译过——弧 A 同律），且不带 title（未翻译不制造悬停
 * 噪音，弧 C「无路径通知不带 title 属性」同律）。
 */
export interface HistoryNoticeFace {
  /** 人话主句（未知族 = 前缀剥离后的原文透传）。 */
  readonly text: string;
  /** 人话补充句（trust 族等；缺席 = summary 已说全）。 */
  readonly detailText?: string;
  /** 原句（做过翻译的条目才带——悬停可达持久化原文）。 */
  readonly title?: string;
}

/**
 * 单条历史通知文本 → 渲染期人话形。纯函数；判定「翻译过」= summary 与
 * 剥前缀原文不同、或携带 detailText/titleText（词典家族的出形标记）。
 */
export function humanizeHistoryNotice(text: string): HistoryNoticeFace {
  const classified = classifyNotice(text);
  const d = digestNoticeText(text);
  const translated =
    d.summary !== classified.text || d.detailText !== undefined || d.titleText !== undefined;
  if (!translated) return { text: d.summary };
  return {
    text: d.summary,
    ...(d.detailText !== undefined ? { detailText: d.detailText } : {}),
    title: classified.text,
  };
}
