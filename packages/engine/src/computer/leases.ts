// 调研 143 #2（dsh-computer-use leases.ts 同源）—— Agent/Session/turn/app
// 四维读控租约：computer 面的观察/操作权限随租约走。裁定（dsh 形直取）：
//   · read=会话域——一次授权全会话有效（跨车道跨轮），durable 于内存侧车；
//   · control=车道+轮域——turn 结束（endTurn）/车道退出（releaseLane）/TTL
//     到期即失效；「授权对象是 App 而非动作类型」；
//   · denied=会话域终局——一次拒绝不再重复打扰（fail-closed 不重试）；
//   · configured=静态配置（grants/allowAllApps）免问直通；
//   · app=""（前台通配）是坐标/焦点路径的等价物——目标 app 结构不可知时的
//     唯一入口，具体 app 规则不冒名覆盖它（双向不越界）。
// 本管理器是纯状态机（零 IO 零缝）；交互授权（ask→seam）在 controls.ts 编排。
import type { ComputerLeaseGrantRule, ComputerLeaseIdentity, ComputerLeaseScope } from "./lease-types.js";

/** 租约决策：granted（带来源）/ denied（会话域终局）/ ask（需交互授权）。 */
export type ComputerLeaseDecision =
  | { readonly kind: "granted"; readonly source: "configured" | "approved" }
  | { readonly kind: "denied"; readonly reason: string }
  | { readonly kind: "ask" };

/** control 租约缺省 TTL：一轮任务内有效、跨任务不续命（无显式 ttl 时与轮同寿）。 */
export const CONTROL_LEASE_TTL_MS = 600_000;

interface ControlGrant {
  readonly turn: number;
  readonly until: number | undefined;
}

/** 四维读控租约管理器（随工具集闭包生命周期走——非模块级防跨会话泄漏）。 */
export class ComputerLeaseManager {
  /** 会话域 read 授权：sessionId → app 集合。 */
  private readonly readGrants = new Map<string, Set<string>>();
  /** 会话域终局拒绝：sessionId → `scope\0app` 集合。 */
  private readonly denials = new Map<string, Set<string>>();
  /** 车道+轮域 control 授权：sessionId → laneId → app → grant。 */
  private readonly controlGrants = new Map<string, Map<string, Map<string, ControlGrant>>>();

  constructor(
    private readonly config: {
      readonly grants?: readonly ComputerLeaseGrantRule[];
      readonly allowAllApps?: boolean;
      readonly controlTtlMs?: number;
      readonly now?: () => number;
    } = {},
  ) {}

  private get now(): number {
    return this.config.now?.() ?? Date.now();
  }

  private configured(app: string, scope: ComputerLeaseScope): boolean {
    if (this.config.allowAllApps === true) return true;
    return this.config.grants?.some((g) => g.app === app && g[scope] === true) === true;
  }

  /** 查询四维决策（纯读，不改状态）。 */
  decide(identity: ComputerLeaseIdentity, app: string, scope: ComputerLeaseScope): ComputerLeaseDecision {
    if (this.configured(app, scope)) return { kind: "granted", source: "configured" };
    if (scope === "read") {
      if (this.readGrants.get(identity.sessionId)?.has(app) === true) return { kind: "granted", source: "approved" };
    } else {
      const grant = this.controlGrants.get(identity.sessionId)?.get(identity.laneId)?.get(app);
      if (grant !== undefined && grant.turn === identity.turn && (grant.until === undefined || grant.until > this.now)) {
        return { kind: "granted", source: "approved" };
      }
    }
    if (this.denials.get(identity.sessionId)?.has(`${scope}\0${app}`) === true) {
      return {
        kind: "denied",
        reason: `computer ${scope} 租约：本会话早前已拒绝 ${app === "" ? "前台应用" : app}——不再重试；如需变更请用户重新授权或配置 grants`,
      };
    }
    return { kind: "ask" };
  }

  /** 会话域 read 授权落册（用户批准后）。 */
  grantRead(sessionId: string, app: string): void {
    let set = this.readGrants.get(sessionId);
    if (set === undefined) {
      set = new Set<string>();
      this.readGrants.set(sessionId, set);
    }
    set.add(app);
  }

  /** 车道+轮域 control 授权落册（用户批准后；TTL 可选）。 */
  grantControl(identity: ComputerLeaseIdentity, app: string): void {
    let byLane = this.controlGrants.get(identity.sessionId);
    if (byLane === undefined) {
      byLane = new Map<string, Map<string, ControlGrant>>();
      this.controlGrants.set(identity.sessionId, byLane);
    }
    let byApp = byLane.get(identity.laneId);
    if (byApp === undefined) {
      byApp = new Map<string, ControlGrant>();
      byLane.set(identity.laneId, byApp);
    }
    const ttl = this.config.controlTtlMs ?? CONTROL_LEASE_TTL_MS;
    byApp.set(app, { turn: identity.turn, until: ttl > 0 ? this.now + ttl : undefined });
  }

  /** 会话域终局拒绝落册（用户拒绝后——同 app 同 scope 不再打扰）。 */
  deny(sessionId: string, app: string, scope: ComputerLeaseScope): void {
    let set = this.denials.get(sessionId);
    if (set === undefined) {
      set = new Set<string>();
      this.denials.set(sessionId, set);
    }
    set.add(`${scope}\0${app}`);
  }

  /** 轮结束：回收该会话全部 control 租约（read 会话域不动）。 */
  endTurn(sessionId: string): void {
    this.controlGrants.delete(sessionId);
  }

  /** 车道退出：回收其 control 租约（read 会话域不动——dsh 同形）。 */
  releaseLane(laneId: string): void {
    for (const byLane of this.controlGrants.values()) byLane.delete(laneId);
  }

  /** 整会话清空（read+denied+control 全消亡）。 */
  releaseSession(sessionId: string): void {
    this.readGrants.delete(sessionId);
    this.denials.delete(sessionId);
    this.controlGrants.delete(sessionId);
  }
}
