import random
import time
import timeit

from bubble_sort import bubble_sort


# ============ 排序算法实现 ============

def insertion_sort(arr):
    """插入排序（升序），原地排序。"""
    for i in range(1, len(arr)):
        key = arr[i]
        j = i - 1
        while j >= 0 and arr[j] > key:
            arr[j + 1] = arr[j]
            j -= 1
        arr[j + 1] = key
    return arr


def quick_sort(arr):
    """快速排序（返回新列表，不修改原数组）。"""
    if len(arr) <= 1:
        return arr
    pivot = arr[len(arr) // 2]
    left = [x for x in arr if x < pivot]
    mid = [x for x in arr if x == pivot]
    right = [x for x in arr if x > pivot]
    return quick_sort(left) + mid + quick_sort(right)


# ============ 性能对比（表格） ============

def measure(func, arr):
    """测量单次排序耗时（毫秒）。"""
    start = time.perf_counter()
    func(arr.copy())
    return (time.perf_counter() - start) * 1000


def benchmark_sizes(sizes):
    """返回 {size: {algo: ms}} 的计时结果。"""
    algos = {
        "冒泡排序": bubble_sort,
        "插入排序": insertion_sort,
        "快速排序": quick_sort,
        "内置sorted": lambda a: sorted(a),
    }
    results = {}
    for size in sizes:
        arr = [random.randint(0, 10000) for _ in range(size)]
        results[size] = {}
        for name, func in algos.items():
            # 多次计时取最小值，减少抖动
            times = [measure(func, arr) for _ in range(5)]
            results[size][name] = min(times)
    return results


def print_table(results):
    print("\n" + "=" * 72)
    print("排序算法性能对比（单位：毫秒，多次取最小）")
    print("=" * 72)
    algos = ["冒泡排序", "插入排序", "快速排序", "内置sorted"]
    header = f"{'数据规模':>10}" + "".join(f"{name:>14}" for name in algos)
    print(header)
    print("-" * 72)
    for size, row in results.items():
        line = f"{size:>10}"
        for name in algos:
            line += f"{row[name]:>12.3f}ms"
        print(line)


# ============ 折线图（matplotlib） ============

def plot_results(results, sizes, output="sorting_comparison.png"):
    """绘制各算法耗时折线图并保存为 PNG。"""
    import matplotlib
    matplotlib.use("Agg")  # 无界面环境，直接保存图片
    import matplotlib.pyplot as plt

    plt.rcParams["font.sans-serif"] = [
        "PingFang HK", "PingFang SC", "Hiragino Sans GB",
        "Arial Unicode MS", "Songti SC", "Heiti TC", "DejaVu Sans",
    ]
    plt.rcParams["axes.unicode_minus"] = False

    fig, ax = plt.subplots(figsize=(9, 6))
    colors = ["#e74c3c", "#f39c12", "#3498db", "#2ecc71"]
    for (name, color) in zip(["冒泡排序", "插入排序", "快速排序", "内置sorted"], colors):
        times = [results[s][name] for s in sizes]
        ax.plot(sizes, times, marker="o", label=name, color=color, linewidth=2)

    ax.set_xlabel("数据规模（元素个数）")
    ax.set_ylabel("耗时（毫秒）")
    ax.set_title("排序算法性能对比")
    ax.grid(True, linestyle="--", alpha=0.5)
    ax.legend()
    fig.tight_layout()
    fig.savefig(output, dpi=120)
    plt.close(fig)
    print(f"\n📊 折线图已保存: {output}")


if __name__ == "__main__":
    sizes = [100, 200, 500, 1000, 2000, 3000]
    print("正在基准测试，请稍候（冒泡排序较慢）...")
    results = benchmark_sizes(sizes)
    print_table(results)
    plot_results(results, sizes)
