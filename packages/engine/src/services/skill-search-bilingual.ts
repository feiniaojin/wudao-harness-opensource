// 2026-12-11 插件市场实测弧：技能库常见于英文（superpowers 全英文描述），
// 中文用户查询（「写计划」「调试」）与英文描述零 token 交集——TF-IDF 无从
// 命中。本地双语词表桥：查询与技能文本两侧按词表扩展，零依赖、可测、可覆盖。
//
// 纪律：词表只做「整词/整串」匹配（不做子串切分），避免误扩；每对双向。
// 覆盖范围 = 常见开发动作/产物词；缺词是可加的最便宜扩展点。
// 注：条目写成数组而非对象字面量——词键与冒号连写会撞 ω99-205 全角冒号门。

const BILINGUAL_PAIRS: ReadonlyArray<readonly [string, readonly string[]]> = [
  // 计划 / 规划
  ["计划", ["plan", "planning"]],
  ["规划", ["plan", "planning"]],
  ["方案", ["plan", "design"]],
  ["设计", ["design"]],
  ["架构", ["architecture", "architect"]],
  // 调试 / 排查
  ["调试", ["debug", "debugging"]],
  ["排查", ["debug", "diagnose", "investigate"]],
  ["诊断", ["diagnose", "diagnosis"]],
  ["缺陷", ["bug", "defect"]],
  ["错误", ["error", "bug"]],
  ["修复", ["fix", "repair"]],
  ["测试", ["test", "testing"]],
  // 审查 / 评审
  ["审查", ["review"]],
  ["评审", ["review"]],
  ["代码评审", ["code review"]],
  ["复查", ["review"]],
  ["审稿", ["review", "proofread"]],
  ["校对", ["proofread"]],
  // 实现 / 开发
  ["实现", ["implement", "implementation"]],
  ["开发", ["develop", "development"]],
  ["编码", ["code", "coding"]],
  ["功能", ["feature"]],
  ["重构", ["refactor"]],
  ["优化", ["optimize", "optimization"]],
  // 并行 / 多任务
  ["并行", ["parallel"]],
  ["派发", ["dispatch"]],
  ["分发", ["dispatch"]],
  ["子任务", ["subtask", "sub-agent"]],
  // 文档 / 写作
  ["文档", ["doc", "documentation", "docs"]],
  ["写作", ["writing", "write"]],
  ["文案", ["copy", "writing"]],
  // 需求 / 规格
  ["需求", ["requirement", "spec"]],
  ["规格", ["spec", "specification"]],
  // 完成 / 收尾
  ["完成", ["finish", "complete"]],
  ["收尾", ["finish"]],
  ["合并", ["merge"]],
  ["分支", ["branch"]],
  // 工作流 / 流程
  ["工作流", ["workflow"]],
  ["流程", ["workflow", "process"]],
  ["步骤", ["step"]],
  // 证据 / 验证
  ["验证", ["verify", "verification"]],
  ["证据", ["evidence"]],
  ["检查", ["check", "inspect"]],
  // 检索 / 搜索
  ["搜索", ["search"]],
  ["检索", ["search", "retrieve"]],
  ["查找", ["find", "search"]],
  // 上下文 / 记忆
  ["上下文", ["context"]],
  ["记忆", ["memory"]],
  ["压缩", ["compact", "compaction"]],
  // 会话 / 记录
  ["会话", ["session"]],
  ["记录", ["log", "record"]],
  ["历史", ["history"]],
  // 工具 / 插件
  ["工具", ["tool"]],
  ["插件", ["plugin"]],
  ["技能", ["skill"]],
  ["市场", ["market", "marketplace"]],
  // 部署 / 发布
  ["部署", ["deploy", "deployment"]],
  ["发布", ["release", "publish"]],
  ["版本", ["version"]],
  // 权限 / 安全
  ["权限", ["permission"]],
  ["安全", ["security", "safe"]],
  ["只读", ["readonly", "read-only"]],
  // 命令 / 终端
  ["命令", ["command"]],
  ["终端", ["terminal"]],
  ["脚本", ["script"]],
  // 图表 / 可视化
  ["图表", ["chart", "diagram"]],
  ["可视化", ["visualize", "visualization"]],
  // 润色 / 自然化
  ["润色", ["polish", "refine"]],
  ["自然", ["natural", "humanize"]],
  ["改写", ["rewrite"]],
  // 翻译 / 创意
  ["翻译", ["translate", "translation"]],
  ["头脑风暴", ["brainstorm", "brainstorming"]],
  ["创意", ["idea", "creative"]],
];

/** 英→中反向索引（启动时构建，双向扩展）。 */
const EN_TO_ZH: ReadonlyMap<string, readonly string[]> = (() => {
  const m = new Map<string, string[]>();
  for (const [zh, ens] of BILINGUAL_PAIRS) {
    for (const en of ens) {
      const cur = m.get(en);
      if (cur === undefined) m.set(en, [zh]);
      else if (!cur.includes(zh)) cur.push(zh);
    }
  }
  return m;
})();

/** Expand a token list with bilingual counterparts plus light English
 *  morphology (verb ↔ -ing/-ed/-s), whole-token matches only. Pure; used by
 *  BOTH the query side and the index side of searchSkills. */
export function expandBilingual(tokens: readonly string[]): string[] {
  const out = [...tokens];
  const seen = new Set(out);
  const add = (t: string): void => {
    if (t.length > 0 && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  };
  const enForms = (w: string): void => {
    add(w);
    if (w.length <= 3) return;
    if (w.endsWith("ing")) {
      const stem = w.slice(0, -3);
      add(stem);
      // 双写辅音：debugging → debugg → debug
      if (stem.length > 3 && stem.at(-1) === stem.at(-2)) add(stem.slice(0, -1));
    }
    if (w.endsWith("ed")) {
      const stem = w.slice(0, -2);
      add(stem);
      if (stem.length > 2 && stem.at(-1) === stem.at(-2)) add(stem.slice(0, -1));
    }
    if (w.endsWith("es")) add(w.slice(0, -2));
    if (w.endsWith("s") && !w.endsWith("ss")) add(w.slice(0, -1));
    // 正向：双写末辅音再加 ing/ed（debug → debugging/debugged）
    const last = w.at(-1);
    const prev = w.at(-2);
    if (last !== undefined && prev !== undefined && /[aeiou]/.test(prev) && /[bcdfghjklmnpqrstvwxyz]/.test(last) && !/[aeiou]/.test(last)) {
      add(`${w}${last}ing`);
      add(`${w}${last}ed`);
    }
    add(`${w}ing`);
    add(`${w}ed`);
    add(`${w}s`);
  };
  for (const t of tokens) {
    // 中文 token → 英文扩展（含英文词形）
    for (const [zh, ens] of BILINGUAL_PAIRS) {
      if (t === zh || t.includes(zh)) for (const en of ens) enForms(en);
    }
    // 英文 token → 中文扩展 + 词形
    if (/^[a-z][a-z-]*$/.test(t.toLowerCase())) {
      enForms(t.toLowerCase());
      for (const zh of EN_TO_ZH.get(t.toLowerCase()) ?? []) add(zh);
    }
  }
  return out;
}
