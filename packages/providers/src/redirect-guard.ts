// packages/providers/src/redirect-guard.ts — 调研 139 A3（2026-12-15）：
// 跨源重定向拒绝（hermes 终态方案，848a9ab838/5d8014ca/6ba5b56b）。
//
// 问题：默认 fetch（redirect:"follow"）在 307/308 上重发方法、body（对话
// 内容）与全部请求头；undici 按 fetch 规范只剥跨源的 Authorization——
// x-api-key、registry extraHeaders、persona headers 与请求 body 仍会到达
// 重定向指向的任意第三方源。按 header 名单做黑名单永远列不全（hermes
// 先试过 _CREDENTIAL_HEADERS 集合后的结论）。终态方案：**钉首请求
// origin，任何 redirect 目标异源即抛类型化 CrossOriginRedirectError**——
// 第二跳从未发出，凭据与对话 body 绝不随行。
//
// 实现形状：redirect:"manual" + 手动同源跟随（逐跳 manual——同源放行后
// 也绝不交回 undici 的 follow，否则后续同→异跳又回到默认语义）。
// origin 语义与 httpx/hermes 对齐：scheme://hostname:effectivePort——
// 缺省端口填协议默认（http 80 / https 443，URL 解析已剥显式默认端口），
// 显式端口原样比较（:0 ≠ 缺省，hermes 6ba5b56b）；host 逐字比较（尾点
// host 是异源）。相对 Location 以当前 URL 解析——天然同源。端口不同=
// 异源。scheme 不同=异源。
//
// 用户自定义 baseURL（http://内网网关）的同源重定向不受影响；registry
// extraHeaders / persona headers 全程照带（同源才可能带出去）。
// 错误分类：isRetryableProviderError / isNetworkClassFailure 均按 name
// 拒收（终态——同一请求撞同一重定向，重试只会烧梯子；hermes 5d8014ca
// 的原案：一次拒绝即收口）。模型 fallback 链保持 eligible（缺省透传——
// 另一个端点是正确的逃生路）。
/** 类型化终态错误：异源重定向拒绝。两个 origin（首请求钉住的 + 重定向
 *  指向的）、状态码与目标 host 全进结构化字段与消息（清晰归因）；消息
 *  明说「请求与凭据从未跟随」。retry ladder / network-grace 均按 name
 *  拒收（isRetryableProviderError / isNetworkClassFailure，同
 *  ContextLengthError 家族的 name-armed 形状）。 */
export class CrossOriginRedirectError extends Error {
  readonly firstOrigin: string;
  readonly targetOrigin: string;
  readonly status: number;
  readonly targetHost: string;

  constructor(status: number, firstOrigin: string, targetOrigin: string, targetHost: string) {
    super(
      `refused cross-origin redirect: ${status} from ${firstOrigin} to ${targetOrigin} (target host ${targetHost}) — ` +
        `the request body and credentials never followed the redirect; ` +
        `pin the endpoint or fix the gateway so ${firstOrigin} does not redirect off-origin`,
    );
    this.name = "CrossOriginRedirectError";
    this.firstOrigin = firstOrigin;
    this.targetOrigin = targetOrigin;
    this.status = status;
    this.targetHost = targetHost;
  }
}

/** fetch 会跟随的重定向状态码（fetch 规范；300/304/305/306 原样返回）。 */
const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

/** 同源链跳数帽（undici follow 的默认同值——超帽即环）。 */
const MAX_SAME_ORIGIN_HOPS = 20;

/** 缺省端口表：URL 解析已剥显式默认端口，这里只补「完全没写端口」的。 */
const DEFAULT_PORTS: Readonly<Record<string, string>> = { "http:": "80", "https:": "443" };

/** `scheme://hostname:effectivePort` —— 与 httpx 同形的 origin 比较键。
 *  显式端口原样（含 0——只有「缺席」才是协议默认端口）；hostname 逐字
 *  （WHATWG URL 已小写化、保留 IPv6 方括号与尾点）。 */
function originOf(url: URL): string {
  const port = url.port !== "" ? url.port : (DEFAULT_PORTS[url.protocol] ?? "");
  return `${url.protocol}//${url.hostname}:${port}`;
}

/** 包一层 fetch 实现：钉首请求 origin，异源 redirect 即抛
 *  CrossOriginRedirectError（第二跳未发出）；同源 redirect 按 fetch 规范
 *  手动跟随（303→GET 弃 body；301/302 仅 POST 降 GET；307/308 保方法保
 *  body；3xx 无 Location 原样返回；20 跳封顶）。
 *  生产接入点=四家 doFetch 解析处（openai-compatible / anthropic /
 *  responses / balance）——引擎与 SSE 流式路径经参数穿透自动覆盖。 */
export function originPinnedFetch(impl: typeof fetch): typeof fetch {
  const pinned = async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    // Request 对象的 body 是一次性流——首跳原样透传（init 只加 manual），
    // 若需保方法重发则 fail-closed（生产调用点全部是 string URL + init）。
    const req = input instanceof Request ? input : undefined;
    let currentUrl = new URL(req ? req.url : String(input));
    const firstOrigin = originOf(currentUrl);
    let currentInput: Parameters<typeof fetch>[0] = input;
    let currentInit: RequestInit = { ...init, redirect: "manual" };
    for (let hop = 0; ; hop += 1) {
      const res = await impl(currentInput, currentInit);
      const status = res.status;
      if (!REDIRECT_STATUSES.has(status)) return res;
      // 3xx 无 Location（或空值）：按 fetch 语义原样返回。
      const location = res.headers?.get("location");
      if (location === null || location === "") return res;
      const target = new URL(location, currentUrl);
      const targetOrigin = originOf(target);
      // 钉 origin：异源即终态拒绝——第二跳从未发出。
      if (targetOrigin !== firstOrigin) {
        throw new CrossOriginRedirectError(status, firstOrigin, targetOrigin, target.hostname);
      }
      // 同源链封顶（undici follow 同值语义：1 次原请求 + 至多 20 次跟随，
      // 第 21 个 3xx 即环——错误在「跟随它」之前抛出）。
      if (hop >= MAX_SAME_ORIGIN_HOPS) {
        throw new Error(
          `same-origin redirect chain exceeded ${MAX_SAME_ORIGIN_HOPS} hops (possible loop) — pinned origin ${firstOrigin}, still at ${currentUrl.href}`,
        );
      }
      // 同源跟随：fetch 规范的方法/body 改写。
      const method = (currentInit.method ?? req?.method ?? "GET").toUpperCase();
      let nextInit: RequestInit = { ...currentInit };
      if (status === 303 || ((status === 301 || status === 302) && method === "POST")) {
        nextInit = { ...nextInit, method: "GET", body: undefined };
        delete nextInit.duplex;
      } else if (req !== undefined && currentInit.body === undefined && req.body !== null) {
        // Request 携带的一次性 body 无法跨同源跳重发（undici follow 同样做不到）。
        throw new Error(
          `cannot re-send a one-shot request body across a same-origin ${status} redirect (${firstOrigin}${currentUrl.pathname} → ${target.href}) — pass a string body instead`,
        );
      }
      currentInput = target;
      currentInit = nextInit;
      currentUrl = target;
    }
  };
  return pinned as typeof fetch;
}
