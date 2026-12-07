#!/usr/bin/env python3
"""M-Fly L2 —— 真实连接组子回路提取器（构建期工具，产物打进安装包）。

设计：docs/specs/2026-11-19-connectome-data-design.md
用法：python3 scripts/connectome/extract.py <输入目录> <输出目录>
  输入目录 = 下载的 feather/npy 原始文件所在目录
  输出目录 = packages/companion/data/（版本化 JSON 产物落这里）

确定性纪律：同输入 → 逐字节相同产物（排序 + 固定键序 + sort_keys）。
两个数据集各自提取蘑菇体（MB）子回路；MaleCNS 额外提取 VNC 运动侧 motif。

MB 切法（两个数据集对齐）：
  FlyWire：connection 表的 neuropil 列前缀 "MB_"（成体 MB 分区命名）。
  MaleCNS：annotation 表的 type/superclass 含 KC/MBON/PPL1/PAM + connection 表
           的 ROI 名含 MB（两道都过——annotation 定神经元身份、ROI 定突触位置）。

VNC 运动侧（MaleCNS 独有）：descending neuron（DN*）→ 运动神经元（superclass
  MotorNeuron 或 type MN*）的连接——将来「行为」念头的结构底座。
"""
import hashlib
import json
import os
import sys

import pyarrow.feather as feather
import pyarrow.compute as pc

SCHEMA = 2

# 可靠连接阈（连接组学惯例：≥3 突触的连接视为信号，单突触多为噪声）。
MIN_SYN_COUNT = 3

SOURCE_FLYWIRE = {
    "dataset": "flywire-fafb",
    "version": "783.0",
    "url": "https://zenodo.org/records/10676866",
    "license": "CC-BY-4.0",
    "papers": [
        "Dorkenwald et al. 2024 (connectome)",
        "Buhmann et al. 2021 (synapse detection)",
        "Eckstein/Bates et al. 2024 (neurotransmitter prediction)",
    ],
}
SOURCE_MALECNS = {
    "dataset": "male-cns",
    "version": "1.0",
    "url": "https://male-cns.janelia.org",
    "license": "CC-BY",
    "papers": ["FlyEM (HHMI Janelia) + Cambridge + MRC LMB + Google Research, 2026"],
}


def sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def norm_nt(row_nt: dict) -> dict:
    """神经递质概率 → 定点 4 位小数（确定性 + 压尺寸）。"""
    return {k: round(v, 4) for k, v in row_nt.items() if isinstance(v, (int, float))}


def extract_flywire_mb(indir: str) -> dict:
    """FlyWire v783 → MB 子回路（neuropil 前缀 MB_ 切）。

    v2 收紧（MaleCNS 244MB 教训的同款修法，首跑 30min 未出活的根因）：
    - **同对聚合**：原表是 per-neuropil 的连接行，同一 (pre,post) 对可拆在
      多个 MB 分区行里 → 按 (pre,post) 聚合突触数，去重后的对才有回路语义；
    - **紧凑编码**：[pre, post, syn] 三元组（键名开销是富编码爆炸的主因）；
      per-edge 的 nt 概率与 neuropil 不再逐边携带——分区聚合进 compartments，
      nt 面由 MaleCNS 产物承载（神经元级，更准）；
    - **≥3 突触阈**（连接组学可靠连接标准，与 MaleCNS 同口径）。
    过滤在 Arrow 里做（is_in/starts_with + 聚合），Python 只走紧凑循环。"""
    conns_path = os.path.join(indir, "proofread_connections_783.feather")
    tbl = feather.read_table(conns_path)
    n_total = tbl.num_rows
    neuropil = pc.cast(tbl.column("neuropil"), "string")
    sub = tbl.filter(pc.starts_with(neuropil, "MB_"))
    sub = sub.filter(pc.greater_equal(sub.column("syn_count"), MIN_SYN_COUNT))
    cols = {c: sub.column(c).to_pylist() for c in sub.column_names}
    # 同对聚合（dict[(pre,post)] → syn 总和；per-neuropil 行语义合并）。
    pair_syn: dict = {}
    pair_np: dict = {}
    pair_np_syn: dict = {}
    for i in range(sub.num_rows):
        pre = cols["pre_pt_root_id"][i]
        post = cols["post_pt_root_id"][i]
        syn = cols["syn_count"][i]
        key = (pre, post)
        pair_syn[key] = pair_syn.get(key, 0) + syn
        np_ = cols["neuropil"][i]
        # 代表分区 = 该对最大单行所在的 neuropil（展示面用；严格 max 追踪）。
        if syn > pair_np_syn.get(key, -1):
            pair_np_syn[key] = syn
            pair_np[key] = np_
    connections = [[k[0], k[1], v] for k, v in pair_syn.items()]
    connections.sort(key=lambda r: (r[0], r[1]))
    by_neuropil: dict = {}
    for (pre, post), syn in pair_syn.items():
        np_ = pair_np[(pre, post)]
        by_neuropil.setdefault(np_, {"synTotal": 0, "edges": 0})
        by_neuropil[np_]["synTotal"] += syn
        by_neuropil[np_]["edges"] += 1
    return {
        "schema": SCHEMA,
        "source": {**SOURCE_FLYWIRE, "sha256Inputs": {
            os.path.basename(conns_path): sha256(conns_path)}},
        "stats": {"totalEdges": n_total, "mbEdgesRaw": sub.num_rows,
                  "mbEdges": len(connections),
                  "neurons": len({c[0] for c in connections} | {c[1] for c in connections})},
        "compartments": {k: v for k, v in sorted(by_neuropil.items())},
        "connections": connections,
    }


def _type_contains(tbl, col_name: str, kw: str):
    col = pc.cast(tbl.column(col_name), "string")
    return pc.match_substring(col, kw, ignore_case=True)


def extract_malecns_mb(indir: str) -> dict:
    """MaleCNS v1.0 → MB 子回路 + VNC 运动侧 motif（type 注释 + 连接权重）。"""
    ann = feather.read_table(os.path.join(indir, "body-annotations.feather"))
    types = pc.cast(ann.column("type"), "string").to_pylist()
    supers = pc.cast(ann.column("superclass"), "string").to_pylist()
    body_ids = ann.column("bodyId").to_pylist()
    mb_kind = {}
    for bid, t, sup in zip(body_ids, types, supers):
        ts = (t or "")
        ss = (sup or "")
        if "MBON" in ts:
            mb_kind[bid] = "MBON"
        elif "PPL1" in ts:
            mb_kind[bid] = "DAN-PPL1"
        elif "PAM" in ts:
            mb_kind[bid] = "DAN-PAM"
        elif ts == "KC" or ts.startswith("KC"):
            mb_kind[bid] = "KC"
    motor_ids = set()
    for bid, t, sup in zip(body_ids, types, supers):
        if "Motor" in (sup or "") or (t or "").startswith("MN"):
            motor_ids.add(bid)
    dn_ids = {bid for bid, t in zip(body_ids, types) if (t or "").startswith("DN")}

    w = feather.read_table(os.path.join(indir, "connectome-weights.feather"))
    wnames = w.column_names
    pre_col = next((c for c in ("pre", "body_pre", "pre_pt_root_id") if c in wnames), None)
    post_col = next((c for c in ("post", "body_post", "post_pt_root_id") if c in wnames), None)
    weight_col = next((c for c in ("weight", "syn_count", "count", "synCount") if c in wnames), None)
    roi_col = next((c for c in ("roi", "neuropil", "primary_post", "roi_post") if c in wnames), None)
    if pre_col is None or post_col is None or weight_col is None:
        raise SystemExit(f"connectome-weights 列名未识别: {wnames}")
    # 1.5 亿行——先 pyarrow 向量过滤（is_in），只把命中子集物化成 Python
    #（整表 to_pylist 会吃 >10 GB 内存，纪律：过滤在 Arrow 里做）。
    import pyarrow as pa
    mb_set = set(mb_kind)
    pre_arr = w.column(pre_col)
    post_arr = w.column(post_col)
    mb_ids_arr = pa.array(sorted(mb_set), type=pre_arr.type)
    pre_in = pc.is_in(pre_arr, value_set=mb_ids_arr)
    post_in = pc.is_in(post_arr, value_set=mb_ids_arr)
    # v2 收紧（首跑 244 MB 教训）：**两端都在 MB 身份集内**（KC↔MBON/DAN 回路内
    # 边——正是 M-Fly 仿真的 motif）。「任一端在」会把 ORN→KC 等全部感觉传入
    # 拉进来（250 万边）。另加突触强度阈 ≥3（连接组学可靠连接标准）。
    mb_mask = pc.and_(pre_in, post_in)
    mb_sub = w.filter(mb_mask)
    wcol = mb_sub.column(weight_col)
    mb_sub = mb_sub.filter(pc.greater_equal(wcol, MIN_SYN_COUNT))
    mcols = {c: mb_sub.column(c).to_pylist() for c in mb_sub.column_names}
    # 紧凑编码：连接 = [pre, post, syn] 三元组数组（类型由 neurons 表查）——
    # dict-per-edge 的键名开销是 244 MB 的主因。
    mb_conn = [[mcols[pre_col][i], mcols[post_col][i], mcols[weight_col][i]]
               for i in range(mb_sub.num_rows)]
    mb_conn.sort(key=lambda r: (r[0], r[1]))
    # 运动侧：DN → motor（在 MB 之外的行里过滤——复用全表但用独立掩码）。
    dn_arr = pa.array(sorted(dn_ids), type=pre_arr.type)
    motor_arr = pa.array(sorted(motor_ids), type=pre_arr.type)
    motor_mask = pc.and_(pc.is_in(pre_arr, value_set=dn_arr),
                         pc.is_in(post_arr, value_set=motor_arr))
    motor_sub = w.filter(motor_mask)
    mo_w = motor_sub.column(weight_col)
    motor_sub = motor_sub.filter(pc.greater_equal(mo_w, MIN_SYN_COUNT))
    mo_cols = {c: motor_sub.column(c).to_pylist() for c in motor_sub.column_names}
    motor_conn = [[mo_cols[pre_col][i], mo_cols[post_col][i], mo_cols[weight_col][i]]
                  for i in range(motor_sub.num_rows)]
    motor_conn.sort(key=lambda r: (r[0], r[1]))
    # 神经递质表：ID 列名 body、预测是字符串（predicted_nt/consensus_nt），非概率列。
    nt_tbl = feather.read_table(os.path.join(indir, "body-neurotransmitters.feather"))
    nt_map = {}
    nt_body_col = next((c for c in ("body", "bodyId", "body_id") if c in nt_tbl.column_names), None)
    nt_pred_col = next((c for c in ("consensus_nt", "predicted_nt") if c in nt_tbl.column_names), None)
    if nt_body_col and nt_pred_col:
        nt_body = nt_tbl.column(nt_body_col).to_pylist()
        nt_pred = [str(x) for x in nt_tbl.column(nt_pred_col).to_pylist()]
        nt_map = dict(zip(nt_body, nt_pred))
    neurons = {}
    for bid in sorted({c[0] for c in mb_conn} | {c[1] for c in mb_conn}):
        idx = body_ids.index(bid) if bid in body_ids else None
        neurons[str(bid)] = {
            "kind": mb_kind.get(bid),
            "type": types[idx] if idx is not None else None,
            "superclass": supers[idx] if idx is not None else None,
            **({"nt": nt_map[bid]} if bid in nt_map and nt_map[bid] else {}),
        }
    return {
        "schema": SCHEMA,
        "source": {**SOURCE_MALECNS, "sha256Inputs": {
            "body-annotations.feather": sha256(os.path.join(indir, "body-annotations.feather")),
            "connectome-weights.feather": sha256(os.path.join(indir, "connectome-weights.feather"))}},
        "stats": {"mbEdges": len(mb_conn), "motorEdges": len(motor_conn),
                  "mbNeurons": len(neurons),
                  "typeCounts": {"MBON": sum(1 for v in mb_kind.values() if v == "MBON"),
                                  "DAN-PPL1": sum(1 for v in mb_kind.values() if v == "DAN-PPL1"),
                                  "DAN-PAM": sum(1 for v in mb_kind.values() if v == "DAN-PAM"),
                                  "KC": sum(1 for v in mb_kind.values() if v == "KC")}},
        "neurons": neurons,
        "connections": mb_conn,
        "motorMotif": motor_conn[:5000],
    }


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    indir, outdir = sys.argv[1], sys.argv[2]
    os.makedirs(outdir, exist_ok=True)
    if os.path.exists(os.path.join(indir, "proofread_connections_783.feather")):
        out = extract_flywire_mb(indir)
        path = os.path.join(outdir, "flywire-mb-v783.json")
        with open(path, "w", encoding="utf-8") as f:
            json.dump(out, f, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        print(f"flywire-mb-v783.json: {os.path.getsize(path) // 1024} KB, "
              f"{out['stats']['mbEdges']} 边")
    if os.path.exists(os.path.join(indir, "connectome-weights.feather")):
        out = extract_malecns_mb(os.path.join(indir, "malecns")
                                 if os.path.isdir(os.path.join(indir, "malecns")) else indir)
        path = os.path.join(outdir, "malecns-mb-motor-v1.json")
        with open(path, "w", encoding="utf-8") as f:
            json.dump(out, f, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        print(f"malecns-mb-motor-v1.json: {os.path.getsize(path) // 1024} KB, "
              f"{out['stats']['mbEdges']} MB 边 + {out['stats']['motorEdges']} 运动边")


if __name__ == "__main__":
    main()
