# 107 — 会话存储生命周期基准（ω99-52，2026-09-05）

> 来源：ω99-52 存储后端一致性套件弧（brief `.superpowers/sdd/2026-09-01-newref/omega99-52-storage-conformance-brief.md`）。
> 形状学 pi C5 的 repository lifecycle benchmark——pi 用同类数据决策了 sharding（94108a1ac）；wudao 在未来
> 面对「JSONL 单文件够不够 / 要不要 SQLite」时，需要同样的数据。**bench 不进 CI 门禁**
> （`storage.bench.ts` 不匹配 `vitest run` 的 `tests/**/*.test.ts`，只有显式 `npx vitest bench --run` 会跑）。

## 方法

- 工具：vitest 2.1.8 bench 模式（`packages/core` 下 `npx vitest bench --run`），每项默认 500ms 采样 + 预热。
- 档位：**JSONL = 真实档**（`createJsonlSessionStore`，tmpdir 真文件）；**memory = 参考档**
  （`createMemorySessionStore`，ω99-52 新建）——它标定「纯调度开销」的量级，不是候选替换。
- fork 无 memory 档：fork 是文件系统字节拷贝（CLI `/fork` 机制，`fork-session.ts` 的 copyFile），
  在 SessionStore 接口之外；内存里的等价物是 entries 重放，不可比。

## 数字（2026-09-05，macOS Darwin 21.6.0，APFS tmpdir，Node 22）

### JSONL 后端（真实档）

| 操作 | hz | mean | min | p99 | rme |
| --- | --- | --- | --- | --- | --- |
| open：新 root + 首条 append + load | 736.6 | 1.36ms | 1.08ms | 2.44ms | ±3.4% |
| append ×50 再 load（串行写） | 61.6 | 16.22ms | 14.51ms | 23.67ms | ±4.1% |
| fork ×20：100 条会话字节拷贝 | 22.5 | 44.43ms | 38.93ms | 59.71ms | ±10.6% |
| list：root 下 100 个会话 | 844.3 | 1.18ms | 0.84ms | 1.59ms | ±1.1% |

拆解（近似）：append×50 的 mean 16.2ms ⟹ **~324µs/条**（含每条 writeEntry 的整文件读 + torn-tail 分析 + appendFile）；
fork 档 mean 44.4ms = 播种 100 条（~32ms）+ 20 次拷贝（~12ms）⟹ **~0.6ms/fork**；list 对 100 会话 1.18ms（含 100 次 stat）。

### memory 后端（参考档）

| 操作 | hz | mean |
| --- | --- | --- |
| open：新 store + 首条 append + load | 242,936 | ~4.1µs |
| append ×50 再 load | 15,660 | ~64µs |
| list：100 会话 | 11,077 | ~90µs |

量级差：append 路径 **~3 个数量级**（324µs vs ~1.3µs/条），open ~330x，list ~13x（JSONL 的 list 是纯 readdir+stat，
本来就便宜）。这不是「内存后端更好」——它是没有持久化、没有字节面、没有崩溃语义的调度底价。

## 读法与结论预留

1. **当前量级无瓶颈信号**：单条 append ~0.3ms、单 fork ~0.6ms、百会话 list ~1ms——单用户 CLI 的写频
   （人机对话节奏）离这些数字都很远。
2. **写路径是 O(文件大小) 的**（writeEntry 每条先整读 + analyzeTornTail 全文扫）——append×50 的稳定性
   （min 14.5ms / max 23.7ms）已能看到文件变长的影子。当会话到数千条、或 cron/monitor 类高频写者落地时，
   这里是第一个要重测的地方；届时再立档对比 SQLite（WAL append）。
3. **list 的 stat 风暴**：100 会话 = 100 次 stat。千会话量级若 list 进热路径（autocomplete / picker），
   需要 mtime 缓存或目录侧记；现在不动。
4. 对比锚点：pi 当年用同形状数据 + sharding 消化了仓库级增长；wudao 的会话目录是每会话一文件，
   天然分片——增长压力先落在「单会话文件的写路径」而不是目录大小。

## 复现

```bash
cd packages/core && npx vitest bench --run
```
