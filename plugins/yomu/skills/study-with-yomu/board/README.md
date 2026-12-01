# Yomu 互动板书生成器（Drawcast 模板 v2）

把一课的 Drawcast 板书变成可发布的互动页面：根是句子列表页，每句下面
**对话 / 白板 / 视频** 三个按钮；`/board/` 是互动板书；`video/` 是本课的
Drawcast MP4。本地可下载页和发布版是同一份 bundle（一个发布、一个没发布）。

## 安装

Node 20+。第一次：

```sh
cd board
npm install
```

只需要 `react`、`react-dom`、`@excalidraw/excalidraw`、`esbuild`
（版本见 `package.json`）。不需要装 Drawcast 本身，但课 bundle
（`data/player-data.json` + `audio/` + `player/`）由 Drawcast 板书管线
从可视化脚本生成，见 drawcast 技能。

## 生成

```sh
node generate.mjs [bundleDir] [outDir] [videoPath]
```

- `bundleDir`：课 bundle 目录（默认取模板目录旁边的
  `drawcast-interactive-test`，即 v1 的形状）。必须有
  `data/player-data.json`、`audio/`、`player/`。
- `outDir`：输出目录，默认 `<模板目录>/dist`。
- `videoPath`：本课的 Drawcast MP4（可选）。不给时自动在
  `drawcast-videos/v2-test/` 和 Drawcast 视频目录里找带课名和
  `visual` 的 MP4；找不到时列表页照常生成，视频按钮显示“未生成”。

输出是一份 bundle，发布就是把这些文件原样拷到 Pages 仓库：

```
outDir/index.html            句子列表页（根）
outDir/video/<name>.mp4      本课 Drawcast MP4（若有）
outDir/board/index.html      互动板书（子路径 /board/）
outDir/board/app.js          板书 bundle（esbuild）
outDir/board/app.css         Excalidraw 样式（须保持字节不变）
outDir/board/*.woff2         字体（esbuild 产出）
outDir/board/player/         Excalidraw 播放器资源
outDir/board/data/           player-data.json（课 bundle）
outDir/board/audio/          每步旁白音频
```

本地用 HTTP 打开（模块脚本需要 HTTP，不能直接双击）：

```sh
cd <outDir> && python3 -m http.server 8903
```

## 板书行为（v2）

- 播放时自动收起顶部工具栏和底部面板，触控锁住白板；点一下只出现
  **接管**按钮（播放中唯一出口，点它暂停并恢复）。
- 提问用底部悬浮输入框（只输入）。答案由 DeepSeek 输出严格 JSON 的
  drawcast 脚本（steps，每步 `say` 显示文本 + `saySafe` 旁白安全版、
  不含假名/汉字 + `ja` + `elements`，只允许 text/rectangle/ellipse/
  arrow/line，坐标在 1920×1080 内），并附上下文包（整课步骤 + 分支
  已有内容 + 点击信息 + 目标节点坐标 + 现有元素）。流式时目标节点处
  只显示加载 icon，流完验证，通过直接画成新分支；不过自动重试一次，
  还不过显示“复制详细信息”按钮，问题留在输入框。分支只存浏览器本地，
  可导出 JSON 回聊天归档进 Yomu。
- 编码规范嵌在板书页面的 `#encoding-spec` JSON 里。
- **密钥**：DeepSeek key 只存浏览器 localStorage，绝不进仓库或文件；
  key 栏默认空。日文永远用原文，绝不用罗马音或同音字代替；未掌握的词
  按板书注音规则在板上标读音。

## 源码说明

`generate.mjs`、`src/`（`list.html`、`index.html`、`template.jsx`）是
本生成器的全部源码。`dist/`、`player/`、`node_modules`、`dbg-*` 是开发
产物，不进 bundle，也不进技能仓库。
