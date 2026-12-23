# Yomu · 一页日语

在手机上读短文、查词、复习闪卡和练习写作。初始阅读水平为 N5–N4，讲解使用简体中文。四个入口共用同一种学习档案。

| 入口 | 打开或安装 |
| --- | --- |
| 本地网页版 | [下载独立 HTML](https://github.com/MonyeHi/yomu/raw/refs/heads/main/skills/study-with-yomu/assets/yomu.html)，用 Chrome 打开。阅读和复习册支持离线。 |
| GitHub 网页版 | [打开在线阅读器](https://monyehi.github.io/yomu/)。在「AI 工作台」填写密钥。也可以从个人版 HTML 导入两项密钥，仅保存到当前浏览器。 |
| 独立 Skill | 安装 [study-with-yomu](skills/study-with-yomu)。支持该格式的 Codex、Muse 等智能体可从此目录使用。 |
| Yomu 插件 | [下载插件 ZIP](https://monyehi.github.io/yomu/yomu-plugin.zip)，或从 [GitHub 插件目录](plugins/yomu) 安装。 |

## 用 Lichtung 的连接选材

Lichtung 将学习白板同步到同一私库的 `lichtung/graph.json` 后，Yomu 在下次 GitHub 同步时直接读取已上传的连接、忽略决定和最近一次练习结果。Yomu 仍负责义项和学习档案，Lichtung 负责白板关系。未上传的本机修改不会出现在另一端。没有新增配置或反馈文件。

选材时用 `prepare-news` 获取最多四组复现目标，再用 `prepare-news passage.txt` 检查原文中的义项。优先考虑近期失误、到期复习、熟悉的搭配和主题偏好。只在发现结果与学习分片一致时才采用高分建议，且仅用来辅助选材。解释和练习可参考已连接的义项；不会因为相连就判定同义或计入掌握。停用的记录、已忽略的关系及合并掉的旧编号不会作为连接提供给模型。无连接时沿用原流程。

也可以直接更新 Lichtung 白板文件：`node skills/study-with-yomu/scripts/yomu.cjs --dir <数据目录> lichtung` 把学习档案更新进数据目录 `lichtung/graph.json` 的默认 `yomu` 白板（`--board 名称` 指定其它命名 board，没有则新建并补 boardId/purpose；`--main` 更新主 graph；`--app Lichtung.html` 带本体路径返回打开步骤；`--out` 改文件位置），保留用户布局、ink/bin 与人工边，新记录排新位，connections 边按 verified 实线 / candidate 虚线写入并带证据，写前自动备份。用 Lichtung 本地网页打开该 graph.json 即可；`--html` 才额外生成独立单文件网页。

图谱推荐（graph recommend）为最高优先级、非强制：环境变量 `YOMU_TURSO_TOKEN` 有 Turso 只读 token 时，`prepare-news` 把近期错题（30 天内 +6）、到期复习（+4，逾期每天 +0.05、上限 +1.5）、学习中（+2.5）/新词（+1）与词频语域覆盖（newspaper/wikipedia/web/subtitles，utility×3＋coverage×0.5）、已有 connections（上限 +2）统一评分排序目标（`source=graph`），连接目标只补位；每条目标带 `category`（mistake 错题/review 复习/new 新词）、`categoryLabel`、`score` 与 `reasons` 说明为何推荐，网页端与 skill CLI 共用同一逻辑，设置页可看当前推荐，分析/聊天的额外复现词也按图谱推荐排序。学习上下文会为 plan 预留配额（maxChars 的 1/4，6000 时 1500 字符），related 记录塞满也不会把 plan 挤掉。材料自然性可覆盖推荐。无 token、查询失败或无 UID 条目时降级原逻辑（同一评分与分类），audit 规则不变。

## 网页学习

两种网页版都直接用 DeepSeek 生成逐句讲解、接续对话、组织义项、出题和批改。可以启用 Gemini Decisions 做评分复核和讲解深度判断。达到设置的本机上限、额度不足或服务不可用时，沿用 DeepSeek。网页只将密钥发送给相应服务。个人定制 HTML 按文件持有者使用，程序仓库的下载包不包含任何人的密钥。

右上角的对话按钮打开最近对话，历史列表可切换对话。进入「输出任务」会按需补足三道题，通过一道后补一道，重做和草稿保留。首次读完的回应、选材、出题与讲解提示词均可调整。顶部「导出更新」生成 yomu-update.json，完整备份和独立 HTML 复习册可在网页内导出。

### 有声互动白板

生成阅读讲解和针对原句的问答时，板书会随内容一起保存。打开句子或回答旁的「白板」可翻看步骤，点原句里的词可继续提问。较早没有板书的注释可以单独补生成。

同步到私库后，配音请求保存在 `board-audio/requests/`。启用配音时，将 [工作流文件](scripts/board-audio/yomu-board-audio.yml) 安装到私有 `yomu-data` 的 `.github/workflows/yomu-board-audio.yml`。工作流从 Yomu 取得程序，在 GitHub 云端调用 Kokoro 合成英语、VOICEVOX 朗读日语，并将音频与时间轴提交到 `board-audio/results/`。打开白板即可下载，缓存后支持离线回放。配音完成前可以手动翻看步骤。语音标注为 VOICEVOX: 四国めたん。

若工作流尚未安装或需补处理旧请求，可在私库启用 Actions 后手动运行一次「Yomu board audio」。电脑和手机可在任务运行时关机。私库的 Actions 云端运行时间计入 GitHub 账号额度。

## Agent 和插件

Agent 在当前对话里选新闻、生成阅读支持、批改写作和更新档案。手机普通 Chat 需所在账号可安装相应插件。已开放插件上传的 ChatGPT 网页可在 Plugins 上传 ZIP。工作区管理员也可导入本仓库作为 marketplace。Codex CLI 可运行：

```sh
codex plugin marketplace add MonyeHi/yomu
codex plugin add yomu@yomu-learning
```

没有本地脚本执行环境的对话可使用更新文件或已授权连接器，详见 [跨端交接](skills/study-with-yomu/references/exchange.md)。实际定时学习由支持后台调度的 Agent 按用户同意的时段执行。

## 学习档案和同步

在自己的 GitHub 账号创建私有的 yomu-data 仓库。网页版接受仅授权该仓库 Contents 读写的细粒度令牌。勾选「在此设备记住令牌」后会在同一浏览器和阅读器地址上重新验证、连接。通过「退出并忘记令牌」解除。设置里的「合入」可将当前设备的学习记录合入首次连接的账号。

「学习档案」显示最近修改的时间和来源，包括本地网页版、GitHub 网页版、Muse、ChatGPT Skill、ChatGPT 插件和文件导入。携带版本的更新包沿用原修改来源。最近成功同步单独记录。Agent 用 Node 20+，每位学习者使用独立的 `--dir` 目录。以下命令分别查看本机信息、只读核对私库、同步实际变更。

```sh
node skills/study-with-yomu/scripts/yomu.cjs sync-info
node skills/study-with-yomu/scripts/yomu.cjs sync-info --remote
node skills/study-with-yomu/scripts/yomu.cjs sync
```

私库按记录类型及编号分片，查询用 `status`、`unread`、`words`、`lookup`、`materials` 或 `find learning lemma '^読む$' --fields id,lemma,sense,seenCount`。修改后 Agent 汇报实际同步状态，遇到账号或内容冲突先询问。

## 构建

运行 `python3 scripts/build.py` 更新两个网页、Skill 资源与插件 ZIP，运行 `node --test tests/*.test.cjs` 检查。浏览器测试使用 Playwright 与 Chromium。发布分支是 gh-pages，运行 `sh scripts/publish-pages.sh` 发布已提交的 docs 目录。
