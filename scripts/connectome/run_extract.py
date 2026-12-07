#!/usr/bin/env python3
"""全脑提取器——从 MaleCNS feather 提取五区域连接组。"""
import pyarrow.feather as feather
import pyarrow.compute as pc
from collections import Counter, defaultdict
import json, os, time

RAW = "/Users/qinyujie/xdev/github/wudao-harness-project/connectome-raw"
OUT = "/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness/packages/companion/data"

t0 = time.time()

def log(msg):
    print(f"[{time.time()-t0:.0f}s] {msg}", flush=True)

# === 1. 分类 ===
log("读注释表...")
ann = feather.read_table(os.path.join(RAW, "body-annotations.feather"))
body_ids = ann.column("bodyId").to_pylist()
types = pc.cast(ann.column("type"), "string").to_pylist()
supers = pc.cast(ann.column("superclass"), "string").to_pylist()
log(f"注释: {ann.num_rows} 行")

def classify(t, s):
    if not t or not s: return ""
    if s == "descending_neuron": return "DN"
    if s != "cb_intrinsic": return ""
    if any(k in t for k in ["KC", "MBON", "PPL1", "PAM"]): return "MB"
    tu = t.upper()
    if any(k in tu for k in ["FB", "EB", "NO", "PB", "EL", "GA", "DELTA"]): return "CX"
    if any(k in t for k in ["ORN", "LN", "PN"]): return "AL"
    if "LH" in tu: return "LH"
    return "OTHER_CB"

neuron_region = {}
for bid, t, s in zip(body_ids, types, supers):
    r = classify(t, s)
    if r:
        neuron_region[str(bid)] = r

log(f"分类: {dict(Counter(neuron_region.values()))}")

# 递质
log("读递质表...")
nt_tbl = feather.read_table(os.path.join(RAW, "body-neurotransmitters.feather"))
nt_names = nt_tbl.column_names
nt_pred_col = None
for c in ["top_prediction", "main_nt", "neurotransmitter", "prediction"]:
    if c in nt_names: nt_pred_col = c; break
neuron_nt = {}
if nt_pred_col:
    for bid, pred in zip(nt_tbl.column("bodyId").to_pylist(), pc.cast(nt_tbl.column(nt_pred_col), "string").to_pylist()):
        neuron_nt[str(bid)] = pred or ""
log(f"递质: {len(neuron_nt)}")

# === 2. 连接表 ===
log("读连接表（1.1GB，最耗时）...")
conn = feather.read_table(os.path.join(RAW, "connectome-weights.feather"))
cn = conn.column_names
log(f"连接表: {conn.num_rows} 行, 列: {cn[:8]}")

pre_col = cn[0]
post_col = cn[1]
syn_col = None
for c in cn:
    if "syn" in c.lower() or "weight" in c.lower() or "count" in c.lower():
        syn_col = c
        break
if syn_col is None and len(cn) > 2:
    syn_col = cn[2]
log(f"用列: pre={pre_col} post={post_col} syn={syn_col}")

log("转 string...")
pre_str = pc.cast(conn.column(pre_col), "string")
post_str = pc.cast(conn.column(post_col), "string")

log("转 Python list...")
pre_list = pre_str.to_pylist()
post_list = post_str.to_pylist()
syn_vals = conn.column(syn_col).to_pylist() if syn_col else [1] * conn.num_rows
log(f"列转换完成: {len(pre_list)} 行")

log("过滤（只保留目标区域连接 ≥3 突触）...")
edge_map = defaultdict(int)
inter_region = defaultdict(int)

for i in range(len(pre_list)):
    pre = pre_list[i]
    post = post_list[i]
    syn = syn_vals[i]
    if syn is None or syn < 3:
        continue
    pre_r = neuron_region.get(pre, "")
    post_r = neuron_region.get(post, "")
    if not pre_r or not post_r:
        continue
    edge_map[(pre, post)] += syn
    if pre_r != post_r:
        inter_region[(pre_r, post_r)] += syn

log(f"区域边: {len(edge_map)}, 区间: {len(inter_region)}")

# === 3. 构建 JSON ===
log("构建产物...")
neurons = {}
for bid, region in sorted(neuron_region.items()):
    neurons[bid] = {"region": region, "type": "", "nt": neuron_nt.get(bid, "")}
for bid, t in zip(body_ids, types):
    if str(bid) in neurons:
        neurons[str(bid)]["type"] = (t or "")[:40]

connections = sorted([[p, q, s] for (p, q), s in sorted(edge_map.items())])

region_counts = Counter(neuron_region.values())
stats = {
    "totalNeurons": len(neurons),
    "totalConnections": len(connections),
    "totalSynapses": sum(s for _, _, s in connections),
    "regionNeurons": dict(region_counts),
    "interRegion": {f"{a}->{b}": s for (a, b), s in sorted(inter_region.items())},
}

product = {
    "schema": 3,
    "source": {
        "dataset": "male-cns-fullbrain",
        "license": "CC-BY",
        "papers": ["FlyEM (HHMI Janelia) + Cambridge + MRC LMB + Google Research, 2026"],
        "sha256Inputs": {
            "body-annotations.feather": "2177e246113e4cfbf1e7772ec37c6da1955ff22e8063d0b1f833101f99a9a3b2",
            "body-neurotransmitters.feather": "95c9289220663abeb3409f3ad9e5a7f8a53f8093f5139d15502cd08da8879621",
            "connectome-weights.feather": "e35da783d1c686b2b58b3b87cd6a403ae43bfcfba8bff28e08ef752c1a56afc1",
        },
        "url": "https://male-cns.janelia.org",
        "version": "1.0",
    },
    "stats": stats,
    "neurons": neurons,
    "connections": connections,
    "interRegion": [{"from": a, "to": b, "synTotal": s} for (a, b), s in sorted(inter_region.items())],
}

out_path = os.path.join(OUT, "malecns-fullbrain-v1.json")
with open(out_path, "w") as f:
    json.dump(product, f, separators=(",", ":"), sort_keys=True)
size_mb = os.path.getsize(out_path) / 1024 / 1024
log(f"产物: {out_path} ({size_mb:.1f} MB)")

# L72 —— regions sidecar（运行时热路径读这个：source/stats/interRegion 的 KB 级
# 摘要，与全产物同源；56MB 全产物随包但不进热路径——marathon 双跑曾在全产物
# 解析下顶破超时）。
sidecar = {
    "schema": 3,
    "source": product["source"],
    "stats": stats,
    "neurons": {},
    "connections": [],
    "interRegion": product["interRegion"],
}
sidecar_path = os.path.join(OUT, "malecns-fullbrain-regions-v1.json")
with open(sidecar_path, "w") as f:
    json.dump(sidecar, f, separators=(",", ":"), sort_keys=True)
log(f"sidecar: {sidecar_path} ({os.path.getsize(sidecar_path)} bytes)")

log(f"统计: {json.dumps(stats, indent=2)}")
log("DONE")
