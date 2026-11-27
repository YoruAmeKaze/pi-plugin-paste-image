/**
 * 粘贴图片为附件 —— 渲染器扩展入口。
 *
 * 为什么需要它：宿主自己的粘贴管线里，`text/plain` 一旦能被解析成本地文件路径，
 * 就会优先采用这段文本、丢掉剪贴板里的图片字节（微信 / QQ 复制图片时正是
 * “图片 + 临时文件路径”的组合）。所以这里在捕获阶段拦下粘贴事件：只要剪贴板
 * 带图片，就直接走 `attachments.add` 把图片字节交给宿主，图片以缩略图附件进对话，
 * 不再插入路径文本。
 *
 * 契约要点（见 docs/spec/07-plugins 与 plugin-sdk/src/renderer.ts）：
 * - 本模块在宿主自己的窗口里执行，宿主调用 `onLoad(pi)`，组件通过模块级 `host` 访问宿主。
 * - 只能 dispatch `manifest.rendererActions` 里声明过的动作，这里只用 `attachments.add`。
 * - `attachments.add` 收 `{ name, mimeType, content }`，`content` 必须是文件内容本身
 *   （ArrayBuffer / Uint8Array / base64 字符串），传路径会被宿主拒绝。
 */

/** @type {null | { dispatch: (action: string, payload: unknown) => Promise<unknown>, ui?: any }} */
let host = null;
/** 是否已挂上 document 级监听，避免热重载时重复注册。 */
let listening = false;
/** 插件被卸载后不再拦截任何粘贴。 */
let disposed = false;

/** 宿主输入框：可编辑容器或 textarea。 */
const COMPOSER_SELECTOR =
  'textarea, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';

/** 文件名兜底用的扩展名，宿主只认 `name.ext` 形式的文件名。 */
const EXTENSION_BY_MIME = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/bmp": "bmp",
  "image/avif": "avif",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/tiff": "tiff",
  "image/svg+xml": "svg",
};

/** 宿主对附件名的限制：必须有扩展名，不能带路径分隔符或控制字符。 */
const SAFE_FILE_NAME = /^[^/\\\u0000-\u001F\u007F]{1,200}\.[A-Za-z0-9]{1,10}$/;

/** 逐张串行加入，避免多次 `attachments.add` 同时改写草稿。 */
let queue = Promise.resolve();

/**
 * 判断粘贴目标是不是对话输入框。
 * 只有输入框里的粘贴才由本插件接管，插件面板、搜索框等保持宿主行为。
 */
function isComposerTarget(target) {
  if (!(target instanceof Element)) return false;
  return target.closest(COMPOSER_SELECTOR) !== null;
}

/**
 * 取出剪贴板里的图片文件。
 * 必须在粘贴事件同步阶段调用：`DataTransferItem.getAsFile()` 在事件结束后失效。
 */
function clipboardImages(dataTransfer) {
  const images = [];
  const seen = new Set();
  const collect = (file) => {
    if (!file || typeof file.type !== "string") return;
    if (!file.type.toLowerCase().startsWith("image/")) return;
    const key = `${file.name}|${file.size}|${file.lastModified}|${file.type}`;
    if (seen.has(key)) return;
    seen.add(key);
    images.push(file);
  };

  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  for (const item of items) {
    if (item.kind !== "file") continue;
    collect(item.getAsFile());
  }
  if (!images.length && dataTransfer.files) {
    for (const file of Array.from(dataTransfer.files)) collect(file);
  }
  return images;
}

/**
 * 整体文本是不是“图片引用”而不是正文。
 * 纯图片：空文本 → 接管。
 * 微信/QQ/资源管理器：单行路径或链接 → 接管。
 * 正文（多行、或普通句子）：交回宿主，不抢用户的粘贴。
 */
function textIsImageReference(text) {
  const value = (text || "").trim();
  if (!value) return true;
  if (value.length > 2000 || /[\r\n]/.test(value)) return false;
  return (
    /^[a-z]:[\\/]/i.test(value) ||
    value.startsWith("\\\\") ||
    value.startsWith("/") ||
    /^(?:file|https?|data|blob):/i.test(value) ||
    /\.(?:png|jpe?g|gif|webp|bmp|heic|heif|avif|tiff?|svg)$/i.test(value)
  );
}

/** 生成宿主接受的文件名；剪贴板里的名字常常为空或带路径。 */
function attachmentName(file) {
  const raw = (file.name || "").trim();
  if (SAFE_FILE_NAME.test(raw)) return raw;
  const extension = EXTENSION_BY_MIME[file.type.toLowerCase()] || "png";
  const stamp = Date.now().toString(36);
  const salt = Math.random().toString(36).slice(2, 6);
  return `pasted-image-${stamp}-${salt}.${extension}`;
}

/** 把一张图片作为附件交给宿主。图片附件只显示缩略图，不会往草稿里插文本。 */
async function addImage(file) {
  const content = await file.arrayBuffer();
  await host.dispatch("attachments.add", {
    name: attachmentName(file),
    mimeType: file.type,
    content,
  });
}

/** 失败不静默：控制台留痕，宿主提供提示通道时再弹一条。 */
function reportFailure(error) {
  const message = error && error.message ? error.message : String(error);
  console.warn("[paste-image] 添加图片附件失败：", message);
  try {
    if (typeof host?.ui?.showToast === "function") {
      host.ui.showToast(`粘贴图片失败：${message}`);
    }
  } catch {
    // 宿主没有渲染器侧提示通道时忽略。
  }
}

/**
 * 回退通道：附件加不上时，把宿主原本会粘进来的文本补回输入框。
 * 宁可退回旧行为，也不让用户按了 Ctrl+V 之后什么都没发生。
 */
async function restoreText(text) {
  if (!text) return;
  try {
    await host.dispatch("composer.insertText", { text });
  } catch (error) {
    reportFailure(error);
  }
}

/**
 * 捕获阶段的粘贴拦截：先于宿主在输入框上的处理函数执行，
 * 命中图片时阻止默认粘贴，改为添加附件。
 */
function onPaste(event) {
  if (disposed || event.defaultPrevented) return;
  const dataTransfer = event.clipboardData;
  if (!dataTransfer) return;
  if (!isComposerTarget(event.target)) return;

  const images = clipboardImages(dataTransfer);
  if (!images.length) return;
  const text = dataTransfer.getData("text/plain");
  if (!textIsImageReference(text)) return;

  event.preventDefault();
  event.stopImmediatePropagation();
  event.stopPropagation();

  const pending = queue.then(async () => {
    try {
      // 串行加入，避免多次 add 同时改写草稿。
      for (const file of images) await addImage(file);
    } catch (error) {
      reportFailure(error);
      await restoreText(text);
    }
  });
  queue = pending.catch(reportFailure);
}

/** 宿主在加载插件时调用，`pi` 是本插件专用的渲染器 API。 */
export function onLoad(pi) {
  host = pi;
  disposed = false;
  if (listening) return;
  window.addEventListener("paste", onPaste, true);
  listening = true;
}

/** 卸载时摘掉监听，避免遗留拦截。 */
export function onUnload() {
  disposed = true;
  if (!listening) return;
  window.removeEventListener("paste", onPaste, true);
  listening = false;
}
