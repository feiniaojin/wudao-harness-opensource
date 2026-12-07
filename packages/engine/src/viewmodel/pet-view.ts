// engine/viewmodel/pet-view —— 精灵态的投影纯函数（spec §5、P5 T5.1）。
// 输入 = 宠物车道的 DriverStatus 快照切片（web pet/pet-state.ts 的 PetInput
// 同一形状）；产出 = 精灵此刻的稳态（steady）。无 IO、时钟零依赖（transient
// 的 done 态属于 web 侧机器的 falling-edge 记忆，不进投影——投影只看快照）。
//
// twin 纪律：web pet-state.ts 的 petSteadyState 与本投影的 steady 梯逐字
// 对齐（两边各有钉件）；P5 收敛方向 = web 改 import 本包，单一事实源归 engine。

/** 精灵的稳态（快照的确定读数，无瞬态）。 */
export type PetSteadyState = "idle" | "thinking" | "working" | "answering" | "waiting-user";

/** 宠物车道快照的投影输入切片（字段名与 DriverStatus 一一对应）。 */
export interface PetViewSnapshot {
  readonly busy: boolean;
  /** 停泊审批 ≠ null/undefined = y/a/N 卡在场（挡住的是用户，不是模型）。 */
  readonly pendingPermission: unknown;
  readonly live: {
    readonly reasoning: string;
    readonly answer: string;
    readonly busyTools: readonly unknown[];
  };
}

/** projectPetView 的产出：精灵面的只读视图。 */
export interface PetView {
  /** 稳态梯（优先级自上而下）：waiting-user（停泊审批压倒一切）→
   *  working（在飞工具胜过流文本）→ thinking（reasoning 先于 answer）→
   *  answering → idle。 */
  readonly steady: PetSteadyState;
  /** 会话 busy 位（done 庆祝的 falling-edge 判据源，直通投影）。 */
  readonly busy: boolean;
  /** 停泊审批在场（waiting-user 的判据原样透出——精灵窗自己的卡面）。 */
  readonly pendingPermission: boolean;
}

/** 精灵态的投影器（spec §5 契约第三器）。纯、确定性、表驱动可测。 */
export function projectPetView(snapshot: PetViewSnapshot): PetView {
  let steady: PetSteadyState = "idle";
  if (snapshot.pendingPermission != null) steady = "waiting-user";
  else if (snapshot.live.busyTools.length > 0) steady = "working";
  else if (snapshot.live.reasoning !== "") steady = "thinking";
  else if (snapshot.live.answer !== "") steady = "answering";
  return { steady, busy: snapshot.busy, pendingPermission: snapshot.pendingPermission != null };
}
