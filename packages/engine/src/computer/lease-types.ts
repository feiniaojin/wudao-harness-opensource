// 调研 143 #2 — computer 读控租约的公共类型（leases.ts 纯状态机与
// controls.ts 编排层共享；独立文件避免两模块互相 import 实体）。

/** 租约作用域：read=观察面（screen_observe/screen_capture/computer_wait）；
 *  control=操作面（type/key/click/scroll/drag/app_activate）。 */
export type ComputerLeaseScope = "read" | "control";

/** 四维身份：车道（laneId，子 agent/车道等价物）× 会话（sessionId）× 轮
 *  （turn）+ 目标 app（decide 的参数）。 */
export interface ComputerLeaseIdentity {
  readonly laneId: string;
  readonly sessionId: string;
  readonly turn: number;
}

/** 静态配置授权规则：按 app 精确匹配；app="" 为前台通配（坐标/焦点路径）。 */
export interface ComputerLeaseGrantRule {
  readonly app: string;
  readonly read?: boolean;
  readonly control?: boolean;
}
