/**
 * 粘贴图片为附件 / Paste Image — PI-Desktop plugin entry.
 *
 * 这个插件真正的工作在 renderer/index.mjs（渲染器扩展）里：
 * 输入框收到粘贴时若剪贴板带图片，就直接把图片字节加成附件。
 * 主进程侧只提供一个说明命令，方便你在命令面板里找到它。
 */

const HELP_TITLE = "粘贴图片为附件";
const HELP_BODY =
  "在输入框里直接 Ctrl+V 粘贴图片即可：图片会成为对话附件，而不是路径或链接。微信/QQ 复制来的图片同样适用。";

async function onLoad() {
  await pi.commands.register({
    id: "paste-image.help",
    title: "粘贴图片：使用说明",
    keywords: ["paste", "image", "clipboard", "粘贴", "图片"],
    run: async () => {
      await pi.ui.showToast(`${HELP_TITLE}：${HELP_BODY}`);
    },
  });
}

async function onUnload() {
  await pi.commands.unregister("paste-image.help");
}

module.exports = { onLoad, onUnload };
