// 调研 139 B4（codex e8bc202b80 "Reject FIFO destinations in exec-server
// writes and copies"）：对已存在的 FIFO/socket/设备目标做一次裸 fs 写，
// open 会永远等不到读者——进程无限阻塞；替换写还会先截断目标。写家族
// （write_file / edit / file-history 回滚恢复）在任何 open 之前用 stat
// 检查目标类型，非常规即干净报错。
//
// 边界：
//   * stat 默认 follow 符号链接——链接指向 FIFO 同样拒，指向普通文件照常。
//   * 目标不存在（新建路径）不经过本检查——正常 create。
//   * 目录不在本检查范围——既有 EISDIR 自然错误保持。
//   * 只读工具族（read_file/glob/grep）不在本弧范围（读 FIFO 语义不同，
//     可 nonblocking）。
import type { Stats } from "node:fs";

/** 已存在目标的非常规类型名（FIFO/socket/字符设备/块设备）；常规文件与
 *  目录返回 undefined（写照常进行，目录走既有自然错误）。 */
export function nonRegularWriteTarget(s: Stats): string | undefined {
  if (s.isFIFO()) return "named pipe (FIFO)";
  if (s.isSocket()) return "socket";
  if (s.isCharacterDevice()) return "character device";
  if (s.isBlockDevice()) return "block device";
  return undefined;
}

/** 确定性拒绝文案（同输入同字节——prefix-cache 纪律）：告知目标类型与
 *  两条出路——换普通文件路径，或用 shell 工具显式操作管道/设备。 */
export function nonRegularWriteRefusal(kind: string, pathArg: string): string {
  return `${pathArg} is a ${kind}, not a regular file — writing it could block forever. Use a regular file path, or operate on the pipe/device explicitly with a shell command.`;
}
