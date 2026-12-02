# semantic-search — Yomu 学习档案的本地语义 + 字符搜索

这是 study-with-yomu 技能的一部分：对学习者的 Yomu 档案做本地向量检索。
按意思找（多语 embedding，中/日/英互查）和按字找（正则）可以一起用。
全部本地运行：模型跑在 transformers.js（ONNX）上，不调任何云端 API。
搜索和建索引都只读档案、从不写入。

## 前置要求

- Node.js ≥ 20，npm
- 磁盘约 700MB：`node_modules/` 约 255MB + 模型约 130MB + 索引约 12MB
- 首次建索引需联网，从 Hugging Face 下载模型（约 130MB）；之后离线可用
- 建索引/搜索时内存峰值约 770MB（模型加载）

## 安装（一次）

```bash
cd <技能目录>/semantic-search
npm ci            # 按 package-lock.json 精确安装依赖
```

## 环境变量

默认路径都是 HOME 相对的；数据不在默认位置时用环境变量覆盖。

| 变量 | 默认 | 说明 |
|---|---|---|
| `YOMU_DATA_DIR` | `~/workspace/yomu-data/archive/v1` | 档案目录。必须指向学习者 Yomu 数据目录里的 `archive/v1`；不在默认位置时必须设置 |
| `EMBED_SEARCH_CACHE_DIR` | `<本目录>/models` | 模型缓存目录，可选 |
| `YOMU_KANA_PATH` | `~/workspace/user/japanese-kana-code-mnemonics.md` | 可选的假名记忆码笔记；文件不存在时自动跳过 |
| `YOMU_AUDIO_LESSONS_DIR` | `~/workspace/tools/yomu-audio/lessons` | yomu-audio 课记录目录，搜音频课时才需要 |

例：`YOMU_DATA_DIR=/path/to/yomu-data/archive/v1 node index.mjs`

## 建索引

```bash
cd <技能目录>/semantic-search
node index.mjs             # 增量：只嵌新增/变了的条目
node index.mjs --force     # 强制全量重建（首次约 5 分钟；只在换模型时用）
```

学完新内容或同步档案后跑一次增量即可，通常几秒。索引文件
`index-yomu.json` 就在本目录，只留本地、不进仓库、不用同步，丢了重建即可。

## 搜索

```bash
node search.mjs "重建"                        # 中文意思 -> 找到 復興 等记录
node search.mjs "復興"                        # 日语词
node search.mjs "て形"                        # 语法点
node search.mjs "reconstruction" --top 5     # 英文也行
node search.mjs "国.*" --regex-only          # 只按字符/正则找
node search.mjs "政府 合作" --semantic-only  # 只按意思找
node search.mjs "復興" --json                 # 机器可读输出
```

结果每条显示类型、标题、语义分、是否字符命中、来源和匹配上下文；
`--top N` 控制条数（默认 8）。也可以用 `npm run search -- "…" --top 5`；
`--json` 时要用 `npm run --silent search -- …`，否则 npm 的提示行会混进 JSON。

离线或模型还没下载时用 `--regex-only`：不加载模型，只按字符/正则匹配。

## 索引里有什么（yomu 集合）

单词和语法（词条、读音、意思、解释、例句、学习状态）、文章（标题 + 摘要）、
逐句句子、学习问答对话全文、测验输出（学习者自己的回答、正确答案、批改
和纠正），以及可选的假名记忆码笔记。

## 增量索引

重建不会重新嵌全部内容：每条按 `sha256(id + 文本)` 存哈希，只嵌新增或
文本变了的条目；没变的复用旧向量；档案里已不存在的条目从索引删掉。
无变化重建不加载模型，约 1 秒。只有换模型才需要 `--force` 全量重算
（向量跨模型不可比）。

## 模型

- `Xenova/paraphrase-multilingual-MiniLM-L12-v2`（量化版，384 维，约 130MB）
- 日/中/英三语：同义跨语言余弦约 0.77，无关内容约 0.00–0.05。
- 语义分阈值 0.05 较宽松，命中常上千条，看排序前几条即可。
- 正则查询直接当 RegExp 用，写错了自动退回按字面找。

## yomu-audio 集合（音频课）

`collections/yomu-audio.mjs` 读 yomu-audio 生成的课记录
（`YOMU_AUDIO_LESSONS_DIR` 目录里的 `*.lesson.json`），每课一条，
搜到后能直接找到音频/字幕/视频文件。只收语法讲解、对话、复习串讲、
词汇复习、听力练习五种；文章朗读、跟读练习、听写练习不收
（内容已在 yomu 集合里）。

```bash
node index.mjs --collection yomu-audio
node search.mjs "…" --collection yomu-audio
```

## 文件

| 文件 | 说明 |
|---|---|
| `index.mjs` | 通用增量索引器（不知道任何语言或数据格式） |
| `search.mjs` | 通用搜索 CLI（语义 + 正则合并去重） |
| `collections/yomu.mjs` | yomu 集合定义：档案布局、要嵌哪些字段 |
| `collections/yomu-audio.mjs` | yomu-audio 集合定义 |
| `index-<集合>.json` | 本地生成的索引（不进仓库） |
| `models/` | 模型缓存（首次运行自动下载） |
| `node_modules/` | `npm ci` 生成 |
| `package.json` / `package-lock.json` | 依赖清单；`npm ci` 的唯一依据 |

加新集合：新建 `collections/<名字>.mjs`，导出 `name`、`model`（可选）、
`typeLabels`（可选）和 `extractItems()`（返回 `{ id, type, title, text,
source, meta }` 数组，参考 `collections/yomu.mjs` 的注释契约），再用
`--collection <名字>` 建索引和搜索，不用改 `index.mjs` / `search.mjs`。

## 注意

- 只读保证：搜索和建索引都不写 Yomu 档案。
- 不要把索引文件、模型和 `node_modules/` 提交进仓库；都能本地重建或重新下载。
