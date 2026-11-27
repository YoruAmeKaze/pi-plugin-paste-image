# 粘贴图片为附件 / Paste Image

PI-Desktop 插件：在对话输入框里按 **Ctrl+V** 粘贴图片时，图片直接作为附件进入对话，
不再插入图片路径或链接。微信、QQ 里“复制”的图片同样适用。

- 插件 id：`io.github.yoruanekaze.paste-image`
- 当前版本：`0.1.0`
- 许可证：MIT
- 要求：PI-Desktop `>= 0.8.0`

## 为什么需要它

PI-Desktop 自带的粘贴管线里，`text/plain` 一旦能被解析成本地文件路径，就会优先采用这段
文本、丢掉剪贴板里的图片字节。微信 / QQ 复制图片时剪贴板正是“图片 + 临时文件路径”的组合，
所以粘出来的是路径，想真正上传只能先存盘再手动找地址。

本插件在捕获阶段拦下输入框的粘贴事件：只要剪贴板里带图片，就用 `attachments.add`
把图片字节（而不是路径）交给宿主，图片以缩略图附件出现在草稿里。

## 行为细节

- 只接管**对话输入框**里的粘贴；插件面板、搜索框等保持宿主原行为。
- 只在剪贴板**确实带图片文件**时接管，并且要求 `text/plain` 为空、单行路径或单行链接。
  粘贴普通多行文本时完全不受影响。
- 多张图片会依次串行加入；单张上限 16 MiB，插件自身最多 20 个附件（宿主限制）。
- 图片附件不往草稿里写文本 token，只显示缩略图。
- 附件添加失败（例如首页没有会话）时，自动把原本该粘的文本补回输入框，不会静默吞掉粘贴；
  同时向控制台输出带 `[paste-image]` 前缀的告警。

## 命令

| 命令 id | 标题 | 说明 |
| --- | --- | --- |
| `paste-image.help` | 粘贴图片：使用说明 | 命令面板里弹一条说明，确认插件已加载 |

## 权限

| 权限 | 用途 |
| --- | --- |
| `renderer.extension` | 在 PI-Desktop 自己的窗口里运行 `renderer/index.mjs`（高风险：受信代码） |

只声明 `rendererActions: ["attachments.add", "composer.insertText"]`：插件只能往草稿里加附件，
或者在附件失败时把文本补回输入框；读不到草稿、发不了消息，也访问不了文件与网络。

## 结构

```text
manifest.json        渲染器扩展声明（id / renderer / rendererActions）
main.js              主进程侧：一条“使用说明”命令
renderer/index.mjs   粘贴拦截与附件添加（真正干活的部分）
LICENSE, CHANGELOG.md
```

## 安装

在 Plugins 页面安装打包后的 `dist/io.github.yoruanekaze.paste-image-<version>.piplug`，或在
**Load development plugin** 里直接选本目录。安装后无需额外设置，直接粘贴图片即可。

## 开发

本目录保存即热重载；校验与打包走插件的 `PluginCheck` / `PluginPack`。

- 改动 `manifest.json` 中 `permissions` 或 `rendererActions` 需要重新加载插件，热重载不会自动扩权。
- 排错时打开 DevTools 查看 `[paste-image]` 前缀的告警。

## 发布到插件中心

官方流程要求源码托管在发布者自己的公开 GitHub 仓库中，插件中心会重新拉取源码并审计：

1. 确认工作区干净，`manifest.json` 的 `version` 已按语义化版本递增。
2. 运行 `pi-plugin check` / `pi-plugin pack`，得到 `dist/<id>-<version>.piplug` 与 SHA-256。
3. 提交并打 tag `v<version>`，推送到 `origin`。
4. 在该 commit 的 GitHub Release 上附加 `.piplug`（publisher-release 模式）。
5. 用 GitHub 账号登录 [plugins.aiuo.net](https://plugins.aiuo.net) 控制台，绑定仓库并提交版本；
   中心核对 SHA-256、核对包内 manifest 与源码一致后上架，产物再镜像到分发仓库。

`dist/<id>-<version>.submission.json` 是提交载荷，记录了仓库、commit、tag、产物摘要与权限。