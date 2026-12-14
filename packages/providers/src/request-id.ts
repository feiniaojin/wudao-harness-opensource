// packages/providers/src/request-id.ts — 调研 139 C9（kimi 9eda9fb）。
//
// 纯函数模块（零依赖，同 retry-after.ts 的形状纪律）：只读响应头，永不触碰
// 请求序列化（前缀缓存字节稳定红线）。
//
// 支持的响应头（头名大小写不敏感 —— 既是 Headers.get 的既有语义，也是本
// 模块自己的探测矩阵，duck-typed 的大小写敏感 get 实现同样受益）：
//   x-request-id   OpenAI 兼容族最常见回显 + 国产网关通用拼写（优先）
//   request-id     OpenAI 方言回显 / Anthropic 官方拼写（次选）
// 两头同在时以 x-request-id 为准（kimi requestIdFromHeader 同律）。
//
// 缺头=缺席不捏造：空串/纯空白 → undefined（omit-never-null，M56 纪律）；
// 真实值去首尾空白后原样返回。

/** The smallest structural need: a header lookup. Real `Headers` satisfies it
 *  (and is case-insensitive itself); test mocks may pass a plain object. */
export interface RequestIdHeadersLike {
  get(name: string): string | null | undefined;
}

/** 头名大小写变体：小写 / 首字母大写（HTTP 惯用拼写）/ 全大写（网关方言）。 */
function lookup(headers: RequestIdHeadersLike, name: string): string | undefined {
  const variants = [name.toLowerCase(), name.toUpperCase(), name.replace(/(^|-)[a-z]/g, (c) => c.toUpperCase())];
  for (const v of variants) {
    const raw = headers.get(v);
    if (raw !== null && raw !== undefined && raw.trim() !== "") return raw.trim();
  }
  return undefined;
}

/** Read a response's request id (x-request-id first, request-id family next).
 *  Fail-closed: absent/empty/whitespace headers → undefined, never a
 *  fabricated value. */
export function requestIdFromHeaders(headers: RequestIdHeadersLike | undefined): string | undefined {
  if (headers === undefined) return undefined;
  return lookup(headers, "x-request-id") ?? lookup(headers, "request-id");
}
