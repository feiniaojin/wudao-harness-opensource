/** 测试连接的人话失败态（从 settings-ops.ts 抽出：draft-probe 需要这个类型，
 *  但不能回指 settings-ops——那会构成 depcruise 的 no-circular 违规）。 */
export type TestConnectionState =
  | "ok"
  | "auth"
  | "network"
  | "model"
  | "no-key"
  | "no-endpoint"
  | "http";
