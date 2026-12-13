/** 网关在无需思考的轮次会回传纯空白 reasoning_content（实测单空格 " "，
 *  workbuddy/deepseek-v4.1-flash 会话 01a25f3a 约七成条目）——它不是思考。
 *  判定用 trim，返回值不 trim（前缀缓存字节稳定：内容原样落盘）。 */
export function normalizeReasoning(reasoning: string | undefined): string | undefined {
  return reasoning !== undefined && reasoning.trim() !== "" ? reasoning : undefined;
}
