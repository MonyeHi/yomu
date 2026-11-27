# Yomu · 一页日语

给日语入门者的阅读器。用手机读短文、查词、复习闪卡和练习写作。当前对话的 agent 负责选新闻、逐句注释、回答和批改。初始设为 N5–N4，使用简体中文。

| 入口 | 用法 |
| --- | --- |
| 本地阅读器 | [下载单文件 HTML](https://github.com/MonyeHi/yomu/raw/refs/heads/main/docs/index.html)，保存到手机，用 Chrome 打开。 |
| GitHub Pages | 直接打开 [在线阅读器](https://monyehi.github.io/yomu/)。公开网页按当前浏览器保存档案。 |
| Agent | 安装 [study-with-yomu](skills/study-with-yomu)。在对话里说“按我的学习记录选一篇日语新闻”或“处理我的 Yomu 待办”。 |

### 安装和使用

Codex 可把仓库的 `skills/study-with-yomu` 目录复制到个人 skills 目录，支持 GitHub 技能安装器的环境也可按仓库和该目录安装。Muse 或其他能操作电脑、执行 Node 的智能体可直接使用同一目录。能导入 Skill 的 ChatGPT 环境可安装它；普通对话把网页的请求 JSON 作为附件发给 agent 即可。阅读和固定模板复习册均可离线打开。

在 **AI 工作台 → Agent 学习偏好** 自定义读完后的指令，例如“只用一句中文说我连续读了 {streak} 天，再用一句 N5 日语鼓励我”。也可编辑选材、出题和讲解提示。输出入口常备三道题，三级提示按需打开，通过一题补一题。练习反馈、修订答案、草稿和读后回应可以跨端保留。实际定时消息由有后台调度能力的 agent 按用户设置创建。

### 交换与同步

- **导出更新** 位于顶部工具栏。第一次导出当前记录，以后导出变更。**导出完整备份** 用于一次性迁移整套资料。
- **交给 Agent** 可单独导出某次提问或评分请求。把返回的 `yomu-replies.json` 导入工作台。逐句新闻包文件名为 `yomu-news.json`。
- 如需多端同步，在个人账号建立私有 `yomu-data` 仓库。网页工作台的 **GitHub 同步** 接受仅授权该仓库 Contents 读写的细粒度令牌，令牌只在本页内存停留。选中“将本机学习记录合入”可上传已有本地档案。已授权设备离线时可继续学习。
- 学习数据在私库内按类别和 ID 分片，索引、事件和修改在同一提交发送。Agent 可用下列命令按字段和正则选择条目。

```sh
node skills/study-with-yomu/scripts/yomu.cjs summary
node skills/study-with-yomu/scripts/yomu.cjs find learning lemma '^読む$' --fields id,lemma,sense,seenCount
node skills/study-with-yomu/scripts/yomu.cjs sync
```

命令需要 Node 20 以上。用 `--dir` 指定每位用户独立的数据目录，默认在用户主目录下。使用已授权的 GitHub CLI、私有环境变量 YOMU_GITHUB_TOKEN 或智能体已有的 GitHub 连接器。首次使用完整学习数据前，可先在网页导出 JSON 备份。

### 构建和发布

运行 `python3 scripts/build.py` 和 `node --test tests/*.test.cjs`。本地网页和线上网页来自同一构建。本仓库发布分支为 `gh-pages`。提交构建后，可用 `sh scripts/publish-pages.sh` 发布同一版本。自己的仓库也可在 **Settings → Pages → Deploy from a branch** 选择 **main /docs**。部署只需要程序仓库；学习档案始终放在当前用户的私有仓库或自己的设备上。
