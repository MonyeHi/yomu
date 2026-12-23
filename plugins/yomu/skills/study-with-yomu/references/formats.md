# 阅读包与学习档案

新闻单例为格式示意。实际选材替换来源、发布日期、编号和正文，新闻编号用稳定的 ASCII 字母数字、下划线或连字符。对明文新闻包重复导入按文章 ID 去重。

```json
{"format":"yomu-news","version":1,"id":"sample-neko","title":"ねこです","source":{"url":"https://example.org/source","publisher":"示例","published":"2026-01-01","edition":"adapted"},"text":"ねこです。","summary":"介绍一只猫。","sentences":[{"id":"s1","translation":"是猫。","tokens":[{"surface":"ねこ","lemma":"ねこ","reading":"ねこ","pos":"名词","sense":"猫","meaning":"猫"},{"surface":"です","lemma":"です","reading":"です","pos":"助动词","sense":"礼貌判断","meaning":"是"}],"grammar":[{"kind":"grammar","surface":"です","form":"〜です","connection":"NOUN","meaning":"礼貌地说明身份或类别","explanation":"接在名词ねこ后，表示是猫。"}]}]}
```

用 split 生成编号。文本与换行来自 text。每句每次出现的实词、功能词和数词都要有独立可点的 support。标点可以留给程序对齐。保留助词与连体词边界，例如「生まれました／が」「その／生活」。token.reading 是辞书形读音，furigana 为表层词读音，汉字加 ruby，如 東京 的 [["東","とう"],["京","きょう"]]；数字无注音，1933年 的 ruby 为 [["年","ねん"]]。每句有中文 translation 和至少一个真实形式类条目，包含 kind（grammar/collocation/pattern/expression）、规范形 form、原文 surface 或有序 anchors、meaning、explanation；grammar 另给 connection（UPOS 记法不带〈〉，如 VERB:て形、NOUN；旧值 V-て形/N/A-い 自动转换）。四类判定与规范形见 SKILL.md「四类规范形」：〜ている 是 grammar，写真を撮る 是 collocation，〈NOUN1〉は〈NOUN2〉です 是 pattern，〈NUM〉本 是 expression；槽位词类用 UD UPOS 标签〈NOUN〉〈VERB:て形〉〈ADJ:い〉〈NUM〉等，编号如〈NOUN1〉〈NOUN2〉。形式校验不合格会报错打回，修正最多三轮，仍失败进 audit 待用户终审。网页待办的 analysis 格式还允许引用其提供的 learning_ref；独立导入新闻包直接给 lemma、义项和语法表述。

### 逐句板书

新闻包中，每个 `sentences` 元素也生成 `board`。已有新闻包没有该字段时仍可导入，并可单独补做板书。

```json
{"board":{"steps":[{"focus":"ねこ","note":"名词「ねこ」表示猫。","en":"The highlighted noun means cat."},{"focus":"です","note":"「です」让这个判断句听起来更礼貌。","en":"The highlighted ending makes the statement polite."}]}}
```

给 1–4 个简短步骤。focus 必须是原句中的连续片段，无法定位时填空字符串。note 是显示在白板上的中文说明。en 是只含英语的配音稿，日语词用 the highlighted word 等表达指代。阅读器会保存原句，配音任务另用 VOICEVOX 读日语。同一句的追问可复用这一格式，附在回答 JSON 的顶层 `board` 字段。

归档布局是 archive/v1/index.json 与 archive/v1/种类/0..f.jsonl。一行对应一条记录。用 where 计算路径；JSON 解析后匹配字段，空格、日文转义和分隔符不会改变索引。索引提供 parts、metrics、lastReadingAt、latestMaterial、nextTasks、pendingHooks、pendingRequests。按需选择下列字段。

| 种类 | 典型信息 |
| --- | --- |
| profile、preference | 阅读者级别、目标；偏好每项用单独 ID，如 study.finished、prompts.chat |
| learning、archive | id、kind、lemma、reading、pos、sense、status、seenCount、askedCount、contextEnabled；回收站原样保存 |
| material、support、read | 原文标题、正文、新闻来源；逐句注释和已读标记使用 文章ID/句ID |
| thread、message | 按 pid 或 tid 查询；只读取允许用于上下文的消息 |
| task、attempt | 题型、难度、三个提示、草稿、hintLog、任务状态；答案、日期、hintLevel、逐项评分和修订 |
| request、history-finishHooks | 单次请求及原始目标；读后提示和当时统计快照 |
| history-formAudit | 形式校验三次失败的候选条目：kind、form、surface、meaning、issues、status（pending/confirmed/rejected）；用户逐条终审 |
| history-sentences、history-passages、history-chats | 唯一阅读、完篇与提问事件，供累计和跨端去重 |

学习记录手动修改用 save-record，kind 用 vocabulary/grammar/collocation/pattern/expression，形式类 lemma 写规范形、sense 留空；编辑已有记录时提供原 ID。audit 待审用 `Y audit` 查看，用户确认后 `Y audit-confirm ID [--kind K --form F]`，驳回用 `Y audit-reject ID`。删除用 delete-record。经过用户确认后，merge 保留的ID 其他ID... 会去重学习事件并保留笔记。切换 contextEnabled 或更改义项不应制造一次新遇见。输出反馈通过 answer 保存，正确率来自有效提交，低置信度只待复核。已提交的失败答案和未完成任务均可继续。

`review` 用固定 HTML 模板读取本文、逐句注释、学习条目、对话和相关输出；青竹、纸白、靛蓝三种配色在网页和 agent 端相同。
