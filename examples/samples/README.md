# 样本数据

## 空厅里有掌声吗？ / Was there applause?

这里的 `self-experience.jsonl` 和 `later-events.jsonl` 是专为[夜间整理示例](../../docs/continuity-zh.md)写的虚构材料。后记中故意留有错误。请在仓库根目录运行以下只读命令。

The files above are fictional. Some later notes deliberately misquote the rehearsal. Run this read-only example from the repository root and [compare the results](../../docs/en/continuity.md).

```sh
node tools/nightly-consolidate.mjs examples/samples --json
```

## 再放一遍 / Play it again

[`replay/`](replay/) 单独放着虚构的听录音记录和一组互相冲突的后记。运行下方命令，找找「没」和「梦里」对工具输出有什么影响。对照 [中文稿](../../docs/reappraisal-zh.md) 看每条后记按出处能说到哪里。

The separate [replay sample](replay/) pairs a fictional listening session with conflicting notes. Check the effect of a negation or the words “in a dream.” [Read the translation and see what each note's sources support](../../docs/en/reappraisal.md).

```sh
node tools/nightly-consolidate.mjs examples/samples/replay --json
```

## 守灯人与折纸 / The lighthouse keeper and the origami

`sample-experiences.jsonl` 是三条**虚构**经历，用来演示格式，不含任何真人对话或隐私。

```sh
# 用新的临时数据根，避免覆盖已有记录
DEMO=$(mktemp -d) || exit 1
mkdir -p "$DEMO/plugin-data/biomimetic-memory"
cp examples/samples/sample-experiences.jsonl \
   "$DEMO/plugin-data/biomimetic-memory/self-experience.jsonl"

THEN_LATER_DATA_DIR="$DEMO" node adapters/cli/memory-cli.mjs recall --query "灯塔" --limit 2
```

三条记录分别演示：

- 带原文锚、有「还没完的事」的重要经历
- 后来改过主意的经历（`later` 有一条）
- 带场景、感受和想法的次要经历（`weight: minor`）

想换成英文内容，直接改 `text` / `thought` 即可，字段不用动。

`sample-experiences.jsonl` holds three fictional entries that show the format. No real conversations, nobody's private life. The commands above copy them into a new temporary directory, so nothing you already have is overwritten, and search for 灯塔 (lighthouse). The three entries show:

- an important one with a quote and something left unfinished
- one she later changed her mind about (`later` has one note)
- a minor one with a scene, a feeling and a thought (`weight: minor`)

To use English content, change `text` and `thought`. The fields stay the same.
