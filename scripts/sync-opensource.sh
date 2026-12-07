#!/bin/bash
# 同步工作流脚本 — 内部仓库 ↔ 开源仓库
#
# 用法:
#   ./sync-opensource.sh pull    # 拉外部开发者的变更到内部仓库
#   ./sync-opensource.sh push    # 清洗内部变更并推到开源仓库
#
# 前提:
#   内部仓库已有 remote: opensource → wudao-harness-opensource/

set -e
INTERNAL=/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness
OPENSOURCE=/Users/qinyujie/xdev/github/wudao-harness-opensource

case "$1" in
  pull)
    echo "=== 拉取开源仓库变更到内部仓库 ==="
    cd "$INTERNAL"
    git fetch opensource
    echo "开源仓库新提交："
    git log HEAD..opensource/main --oneline | head -10
    echo ""
    echo "合并："
    git merge opensource/main --no-edit -m "merge: sync from opensource (external contributions)"
    echo "✅ 已合并。冲突请手动解决后 git add + git commit。"
    ;;

  push)
    echo "=== 清洗并推送到开源仓库 ==="
    echo "⚠️  此操作会："
    echo "  1. 从内部仓库快照当前代码"
    echo "  2. 清洗竞品名/个人路径"
    echo "  3. 替换开源仓库的文件"
    echo "  4. 在开源仓库创建合并提交"
    echo ""
    read -p "确认继续？(y/N) " confirm
    [ "$confirm" != "y" ] && exit 0

    cd "$OPENSOURCE"

    # 记住当前开源 HEAD（保留外部开发者的提交历史）
    OPENSOURCE_HEAD=$(git rev-parse HEAD)

    # 清空工作目录（保留 .git；node_modules 可能带 pnpm 链接权限保护，
    # 交给下面的专用清理步处理，不在这硬删）
    find . -maxdepth 1 ! -name .git ! -name node_modules ! -name . -exec rm -rf {} +

    # 从内部仓库拷贝（源头就排除构建产物与依赖树——此前 cp -R 全量拷再删，
    # target/ 带只读权限文件时 rm 直接卡死，且白拷几个 GB）
    cd "$INTERNAL"
    # assets 随发——README 首行双形象图（幼年小精灵 + 成年形态）与 power.png
    # 源稿都在这，漏拷即 GitHub 上死图
    for item in packages apps scripts .github examples skills patches assets; do
      [ -d "$item" ] && rsync -a --delete \
        --exclude node_modules --exclude dist \
        --exclude 'src-tauri/target' --exclude 'src-tauri/binaries' \
        --exclude .omc --exclude .claude --exclude .agents --exclude .worktrees \
        --exclude 'companion' --exclude 'companion-*' --exclude 'wudao-brain' \
        "$item/" "$OPENSOURCE/$item/"
    done
    for file in package.json tsconfig.base.json pnpm-workspace.yaml pnpm-lock.yaml .gitignore .gitattributes .npmrc .env.example LICENSE README.md README.zh-CN.md CHANGELOG.md; do
      [ -f "$file" ] && cp "$file" "$OPENSOURCE/"
    done
    mkdir -p "$OPENSOURCE/docs"
    # onboarding/ 全目录随发——README 链接它 + cli 的 onboarding-links 测试读它；
    # GUIDE.md 同为 README 链接面；RELEASE.md 给外部贡献者发版口径。
    for item in onboarding; do
      [ -d "docs/$item" ] && cp -R "docs/$item" "$OPENSOURCE/docs/"
    done
    for item in ARCHITECTURE.md PROTOCOL.md GUIDE.md RELEASE.md; do
      [ -f "docs/$item" ] && cp "docs/$item" "$OPENSOURCE/docs/"
    done

    # 清理构建产物
    cd "$OPENSOURCE"
    rm -rf .claude .omc .agents .worktrees workspace-test
    rm -f "$OPENSOURCE/scripts/sync-opensource.sh"  # 此脚本列有全部待清名单,绝不外发
    rm -rf apps/desktop/src-tauri/target apps/desktop/src-tauri/binaries apps/desktop/.cache
    find . -name "node_modules" -type d -maxdepth 3 -exec rm -rf {} + 2>/dev/null
    find . -name "dist" -type d -maxdepth 3 -exec rm -rf {} + 2>/dev/null

    # 清洗竞品名
    echo "清洗竞品名..."
    # 功能性 ID 文件跳过——这些是协议标识符，不是竞品引用
    SKIP_CLEAN="persona/ids.ts"

    # 功能性 ID 文件跳过——cleanup 脚本不得改这些（是协议标识符不是竞品引用）
    # 改动 persona ID 必须原子化：builtins.ts + ids.ts + 测试文件 + 此清单 同步改
# 功能性 ID 文件跳过——cleanup 不得改这些（是协议标识符不是竞品引用：builtins
    # 里的 x-claude-code-session-id 是 wire 契约 header 名，被竞品名清洗改写即坏）。
    # 必须是 alternation：此前写成空格分隔单串，grep -v 永远匹配不上——三个文件
    # 一直在被误清洗（开源树 providers 校验红揭发）。
    FUNCTIONAL_ID_FILES='persona/builtins[.]ts|persona/ids[.]ts|plugin-compat[.]ts|persona-builtins[.]test[.]ts|persona-wire-repl[.]test[.]ts'

    find packages/ apps/ scripts/ -type f \( -name "*.ts" -o -name "*.tsx" -o -name "*.rs" -o -name "*.css" -o -name "*.js" -o -name "*.mjs" -o -name "*.py" \) | grep -vE "$FUNCTIONAL_ID_FILES" | while read f; do
      sed -i '' \
        -e 's/deepseek-harness/a reference harness/g' \
        -e 's/CodeWhale/a reference harness/g' \
        -e 's/hermes-agent/a reference harness/g' \
        -e 's/ZCode/a reference harness/g' \
        -e 's/SoL-Pi/a reference project/g' \
        -e 's/mini-pi/a reference project/g' \
        -e 's/open-harness/a reference harness/g' \
        -e 's/OpenHarness/a reference harness/g' \
        -e 's/claude-code-sourcemap/a reference harness/g' \
        -e 's/claude-code/a reference harness/g' \
        -e 's/claude_code/ref_harness/g' \
        -e 's/\bcodex\b/ref/g' \
        -e 's/\bopencode\b/ref/g' \
        -e 's/codex_cli_rs/wudao_harness/g' \
        -e 's/\bdsh\b/ref/g' \
        -e "s|/Users/qinyujie/xdev/github/wudao-harness-project/[^/\s\"]*/|external/|g" \
        -e 's|/Users/qinyujie|~|g' \
        "$f"
    done

    # 清洗 README/docs
    for md in README.md CHANGELOG.md docs/ARCHITECTURE.md; do
      [ -f "$md" ] && sed -i '' \
        -e 's/deepseek-harness/a reference harness/g' \
        -e 's/CodeWhale/a reference harness/g' \
        -e 's/claude-code/a reference harness/g' \
        -e 's/Claude Code/a reference harness/g' \
        -e 's/\bcodex\b/a reference project/g' \
        -e 's/\bdsh\b/ref/g' \
        -e 's|/Users/qinyujie|~|g' \
        "$md"
    done

    # 提交（安全闸：node_modules 绝不入库——缺 .gitignore 时 git add -A 会把它卷进来）
    if [ ! -f .gitignore ]; then
      echo "❌ 开源仓缺 .gitignore —— 拒绝提交（node_modules 会被卷入）；从内部仓拷贝后重试"
      exit 1
    fi
    git add -A
    if git status --porcelain | grep -q "node_modules"; then
      echo "❌ 暂存区包含 node_modules —— .gitignore 失效？拒绝提交"
      exit 1
    fi
    VERSION=$(grep '"version"' packages/cli/package.json | head -1 | sed 's/.*"version": "\(.*\)".*/\1/')
    git commit -m "sync: v$VERSION from internal development" --quiet
    echo "✅ 已推送到开源仓库: $(git log --oneline -1)"
    echo ""
    echo "注意：开源仓库的旧提交（含外部开发者 PR）已保留（$OPENSOURCE_HEAD 为 merge-base）"
    ;;

  *)
    echo "用法: $0 <pull|push>"
    echo "  pull — 拉取开源仓库的外部变更到内部"
    echo "  push — 清洗内部变更并推送到开源"
    ;;
esac
