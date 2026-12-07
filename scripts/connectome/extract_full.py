#!/usr/bin/env python3
"""M-Fly L68 —— 全脑连接组提取器（构建期工具）。

从 MaleCNS 原始 feather 提取**多个脑区**的子回路——不只是蘑菇体。

区域目标（用户令「全部都做」）：
  MB   蘑菇体——记忆与价值评估（已有，对齐 v2 提取器）
  CX   中央复合体——决策与导航（果蝇的「前额叶」）
  AL   触角叶——嗅觉感知（感觉输入的第一站）
  LH   侧角——先天行为驱动（硬编码的本能回路）
  DN   下行神经元——脑→身体的运动指令（行为输出）

切法：annotation 表的 type/superclass + ROI 列。
确定性纪律同 extract.py：同输入 → 逐字节相同产物。

用法：python3 scripts/connectome/extract_full.py <输入目录> <输出目录>
"""
import hashlib
import json
import os
import sys
from collections import Counter, defaultdict

import pyarrow.feather as feather
import pyarrow.compute as pc

SCHEMA = 3
MIN_SYN_COUNT = 3

SOURCE = {
    "dataset": "male-cns-full",
    "version": "1.0",
    "url": "https://male-cns.janelia.org",
    "license": "CC-BY",
    "papers": ["FlyEM (HHMI Janelia) + Cambridge + MRC LMB + Google Research, 2026"],
}

# 区域定义——type/superclass 匹配模式（不区分大小写子串匹配）。
REGION_PATTERNS = {
    "MB": ["KC", "MBON", "PPL1", "PAM"],           # 蘑菇体
    "CX": ["FB", "EB", "NO", "PB", "CX"],           # 中央复合体（扇形体/椭球体/结节/桥）
    "AL": ["ORN", "LN", "PN", "AL"],                # 触角叶（嗅觉受体/局部/投射）
    "LH": ["LH", "LHN", "LHL"],                     # 侧角
    "DN": ["DN", "DNa", "DNb", "DNc", "DNd", "DNg", "DNp", "DNx"],  # 下行
}

# 超类匹配（更宽——type 前缀匹配后用 superclass 补充）。
SUPERCLASS_MAP = {
    "MB": ["KenyonCell", "MBON", "DAN"],
    "AL": ["OlfactoryReceptorNeuron", "LocalNeuron", "ProjectionNeuron"],
    "CX": ["CentralComplex"],
    "LH": ["LateralHorn"],
    "DN": ["DescendingNeuron"],
}


def sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def classify_neuron(type_str: str, superclass_str: str, roi_str: str) -> str:
    """根据 type/superclass/ROI 归入脑区。返回区域键或空串（不匹配）。"""
    ts = (type_str or "").lower()
    ss = (superclass_str or "").lower()
    rs = (roi_str or "").lower()

    for region, patterns in REGION_PATTERNS.items():
        for p in patterns:
            if p.lower() in ts:
                return region

    for region, supers in SUPERCLASS_MAP.items():
        for s in supers:
            if s.lower() in ss:
                return region

    # ROI 兜底（前缀匹配）
    if "mb" in rs.split("_")[0:1] or rs.startswith("mb"):
        return "MB"
    if "fb" in rs.split("_")[0:1] or "eb" in rs.split("_")[0:1] or "no" in rs.split("_")[0:1]:
        return "CX"
    if "al" in rs.split("_")[0:1] or "ant" in rs.split("_")[0:1]:
        return "AL"
    if "lh" in rs.split("_")[0:1] or "lhop" in rs:
        return "LH"

    return ""


def extract_full(indir: str, outdir: str) -> None:
    ann_path = os.path.join(indir, "body-annotations.feather")
    nt_path = os.path.join(indir, "body-neurotransmitters.feather")
    conn_path = os.path.join(indir, "connectome-weights.feather")

    for p in (ann_path, nt_path, conn_path):
        if not os.path.exists(p):
            raise SystemExit(f"Missing input: {p}")

    # === 1. 读注释表——分类神经元到区域 ===
    print("Reading annotations...")
    ann = feather.read_table(ann_path)
    ann_names = ann.column_names
    print(f"  annotations: {ann.num_rows} rows, cols: {ann_names[:8]}")

    # 找 bodyId / type / superclass 列
    id_col = "bodyId" if "bodyId" in ann_names else ann_names[0]
    type_col = "type" if "type" in ann_names else None
    super_col = "superclass" if "superclass" in ann_names else None

    body_ids = pc.cast(ann.column(id_col), "string").to_pylist()
    types = pc.cast(ann.column(type_col), "string").to_pylist() if type_col else [""] * ann.num_rows
    supers = pc.cast(ann.column(super_col), "string").to_pylist() if super_col else [""] * ann.num_rows

    # 分类
    neuron_region = {}
    region_counts = Counter()
    for bid, tp, sp in zip(body_ids, types, supers):
        region = classify_neuron(tp, sp, "")
        if region:
            neuron_region[str(bid)] = region
            region_counts[region] += 1

    print(f"  region classification: {dict(region_counts)}")
    print(f"  total classified: {len(neuron_region)} / {ann.num_rows}")

    # === 2. 读递质表 ===
    print("Reading neurotransmitters...")
    nt_tbl = feather.read_table(nt_path)
    nt_names = nt_tbl.column_names
    nt_ids = pc.cast(nt_tbl.column("bodyId"), "string").to_pylist() if "bodyId" in nt_names else []

    neuron_nt = {}
    # 找主递质列（通常是 top_prediction 或 main_nt）
    nt_pred_col = None
    for candidate in ["top_prediction", "main_nt", "neurotransmitter", "prediction"]:
        if candidate in nt_names:
            nt_pred_col = candidate
            break
    if nt_pred_col:
        nt_preds = pc.cast(nt_tbl.column(nt_pred_col), "string").to_pylist()
        for bid, pred in zip(nt_ids, nt_preds):
            neuron_nt[str(bid)] = pred

    # === 3. 读连接表——只保留两个端都在目标区域内的连接 ===
    print("Reading connections (this may take a few minutes for 1.1GB)...")
    conn = feather.read_table(conn_path)
    conn_names = conn.column_names
    print(f"  connections: {conn.num_rows} rows, cols: {conn_names[:6]}")

    # 找 pre/post/syn 列
    pre_col = "bodyId_pre" if "bodyId_pre" in conn_names else conn_names[0]
    post_col = "bodyId_post" if "bodyId_post" in conn_names else conn_names[1]
    syn_col = None
    for candidate in ["syn_count", "weight", "synCount", "count"]:
        if candidate in conn_names:
            syn_col = candidate
            break

    pres = pc.cast(conn.column(pre_col), "string").to_pylist()
    posts = pc.cast(conn.column(post_col), "string").to_pylist()
    syns = pc.cast(conn.column(syn_col), "int64").to_pylist() if syn_col else [1] * conn.num_rows

    # 聚合：同对多行合一 + ≥3 突触阈 + 只保留已分类的神经元
    edge_map = defaultdict(int)
    inter_region = defaultdict(int)  # (region_from, region_to) -> syn_count
    for pre, post, syn in zip(pres, posts, syns):
        if syn < MIN_SYN_COUNT:
            continue
        pre_region = neuron_region.get(str(pre), "")
        post_region = neuron_region.get(str(post), "")
        if not pre_region or not post_region:
            continue
        edge_map[(str(pre), str(post))] += syn
        if pre_region != post_region:
            inter_region[(pre_region, post_region)] += syn

    print(f"  edges (≥{MIN_SYN_COUNT} syn, both classified): {len(edge_map)}")
    print(f"  inter-region edges: {len(inter_region)}")

    # === 4. 构建产物 ===
    # 神经元表（区域+类型+递质）
    neurons = {}
    for bid, region in sorted(neuron_region.items()):
        neurons[bid] = {
            "region": region,
            "type": "",
            "nt": neuron_nt.get(bid, ""),
        }
    # 从注释补充 type
    for bid, tp in zip(body_ids, types):
        if str(bid) in neurons:
            neurons[str(bid)]["type"] = tp[:30] if tp else ""

    # 连接表（紧凑三元组）
    connections = sorted(
        [[pre, post, syn] for (pre, post), syn in sorted(edge_map.items())]
    )

    # 区间连接摘要
    inter_summary = [
        {"from": f, "to": t, "synTotal": s}
        for (f, t), s in sorted(inter_region.items())
    ]

    # 统计
    stats = {
        "totalNeurons": len(neurons),
        "totalConnections": len(connections),
        "totalSynapses": sum(s for _, _, s in connections),
        "regionNeurons": dict(region_counts),
        "regionConnections": {
            f"{f}->{t}": s for (f, t), s in sorted(inter_region.items())
        },
    }

    product = {
        "schema": SCHEMA,
        "source": {
            **SOURCE,
            "sha256Inputs": {
                "body-annotations.feather": sha256(ann_path),
                "body-neurotransmitters.feather": sha256(nt_path),
                "connectome-weights.feather": sha256(conn_path),
            },
        },
        "stats": stats,
        "neurons": neurons,
        "connections": connections,
        "interRegion": inter_summary,
    }

    # === 5. 写产物 ===
    os.makedirs(outdir, exist_ok=True)
    out_path = os.path.join(outdir, "malecns-fullbrain-v1.json")
    with open(out_path, "w") as f:
        json.dump(product, f, separators=(",", ":"), sort_keys=True)
    size_mb = os.path.getsize(out_path) / 1024 / 1024
    print(f"\nProduct: {out_path} ({size_mb:.1f} MB)")
    print(f"Stats: {json.dumps(stats, indent=2)}")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print(f"Usage: {sys.argv[0]} <input_dir> <output_dir>")
        sys.exit(1)
    extract_full(sys.argv[1], sys.argv[2])
