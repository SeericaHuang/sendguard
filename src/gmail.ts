import { checkDraft, type Finding } from "./checker";
import { createHint, createPanel, type HintController, type PanelController } from "./panel";

const EDITOR_SELECTOR = '[contenteditable="true"][role="textbox"]';
/** 引用的历史邮件和签名不是这次写的内容，不参与检查。 */
const IGNORED_SELECTOR = '.gmail_quote, .gmail_signature, [data-smartmail="gmail_signature"], blockquote';
const BLOCK_TAGS = new Set([
  "DIV", "P", "LI", "UL", "OL", "TR", "TABLE", "PRE", "H1", "H2", "H3", "H4", "H5", "H6",
]);

export interface Compose {
  editor: HTMLElement;
  subject: string;
  sendButton: HTMLElement | null;
  /** 已上传的附件、正文里的图片和云端文件链接的数量。 */
  attachments: number;
}

/** Gmail 的发送按钮没有稳定的 id，靠提示里的快捷键（⌘Enter / Ctrl-Enter）和样式类识别。 */
export function isSendButton(element: Element): boolean {
  if (element.getAttribute("role") !== "button") return false;
  const hint = `${element.getAttribute("data-tooltip") ?? ""} ${element.getAttribute("aria-label") ?? ""}`;
  return /Enter/i.test(hint) || element.classList.contains("aoO");
}

function sendButtonFromEvent(event: Event): HTMLElement | null {
  for (const target of event.composedPath()) {
    if (!(target instanceof Element)) continue;
    const button = target.closest<HTMLElement>('[role="button"]');
    return button && isSendButton(button) ? button : null;
  }
  return null;
}

/** 从写信窗口里的任意元素出发，找到它所属的那一封草稿。 */
export function findCompose(from: Element): Compose | null {
  for (let node: Element | null = from; node; node = node.parentElement) {
    const editor = node.matches(EDITOR_SELECTOR)
      ? (node as HTMLElement)
      : node.querySelector<HTMLElement>(EDITOR_SELECTOR);
    if (!editor) continue;
    // 编辑器本身不含主题和发送按钮，继续往上找到同时包住它们的容器。
    const sendButton =
      Array.from(node.querySelectorAll<HTMLElement>('[role="button"]')).find(isSendButton) ?? null;
    if (!sendButton && node.parentElement) continue;
    const scope = draftScope(node);
    return {
      editor,
      subject: scope.querySelector<HTMLInputElement>('input[name="subjectbox"]')?.value ?? "",
      sendButton,
      attachments: countAttachments(scope, editor),
    };
  }
  return null;
}

/**
 * 一封草稿的完整范围：Gmail 里主题框、附件和“正文 + 发送按钮”不在同一个最小容器里，需要往上找；
 * 到写信弹窗为止，或者上层容器里出现第二个编辑器（说明已经越过这封草稿）时停止。
 */
function draftScope(composeRoot: Element): Element {
  let scope = composeRoot;
  for (let node = composeRoot.parentElement; node && node !== node.ownerDocument.body; node = node.parentElement) {
    if (node.querySelectorAll(EDITOR_SELECTOR).length > 1) break;
    scope = node;
    if (node.getAttribute("role") === "dialog") break;
  }
  return scope;
}

/** Gmail 上传附件后会生成 name="attach" 的隐藏字段，并在写信窗口底部显示 .dL 文件卡片。 */
const ATTACHMENT_SELECTOR = 'input[type="hidden"][name="attach"], .dL';
const CLOUD_LINK_SELECTOR = 'a[href*="drive.google.com"], a[href*="docs.google.com"]';

export function countAttachments(scope: Element, editor: HTMLElement): number {
  const uploaded = scope.querySelectorAll(ATTACHMENT_SELECTOR).length;
  const body = editor.cloneNode(true) as HTMLElement;
  for (const ignored of Array.from(body.querySelectorAll(IGNORED_SELECTOR))) ignored.remove();
  const inline = body.querySelectorAll(`img, ${CLOUD_LINK_SELECTOR}`).length;
  return uploaded + inline;
}

function appendText(node: Node, out: string[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    out.push(node.textContent ?? "");
    return;
  }
  if (!(node instanceof Element)) return;
  if (node.tagName === "BR") {
    out.push("\n");
    return;
  }
  const isBlock = BLOCK_TAGS.has(node.tagName);
  if (isBlock) out.push("\n");
  for (const child of Array.from(node.childNodes)) appendText(child, out);
  if (node.tagName === "TD" || node.tagName === "TH") out.push("\t");
  if (isBlock) out.push("\n");
}

/** 取出用户这次写的正文文字，按块级元素换行。 */
export function extractDraftText(editor: HTMLElement): string {
  const clone = editor.cloneNode(true) as HTMLElement;
  for (const ignored of Array.from(clone.querySelectorAll(IGNORED_SELECTOR))) ignored.remove();
  const out: string[] = [];
  appendText(clone, out);
  return out.join("").replace(/ /g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

function block(event: Event): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}

/** 停止输入多久后重新检查，避免每敲一个字就闪一次。 */
export const HINT_DELAY_MS = 500;

export function installSendGuard(doc: Document = document): () => void {
  const view = doc.defaultView;
  // 挂在 window 的捕获阶段，保证先于 Gmail 自己的处理拿到事件。
  const eventRoot: EventTarget = view ?? doc;
  const panels = new Map<HTMLElement, PanelController>();
  const hints = new Map<HTMLElement, HintController>();
  const timers = new Map<HTMLElement, number>();
  /** 上次检查时的附件数。上传附件不会触发输入事件，靠页面变化时对比这个数字来刷新提示。 */
  const attachmentCounts = new Map<HTMLElement, number>();
  let attachmentCheck: number | undefined;
  const bypass = new WeakSet<HTMLElement>();
  /** 一次鼠标点击由 mousedown、mouseup、click 组成，只在 mousedown 时检查一次。 */
  let gesture: "none" | "allowed" | "blocked" = "none";

  const removeHint = (editor: HTMLElement) => {
    const timer = timers.get(editor);
    if (timer !== undefined) view?.clearTimeout(timer);
    timers.delete(editor);
    hints.get(editor)?.destroy();
    hints.delete(editor);
    attachmentCounts.delete(editor);
  };

  const checkAttachmentChanges = () => {
    attachmentCheck = undefined;
    for (const [editor, previous] of Array.from(attachmentCounts)) {
      if (!editor.isConnected) continue;
      const current = findCompose(editor)?.attachments;
      if (current !== undefined && current !== previous) refreshHint(editor);
    }
  };

  /** 写信过程中的检查：有问题显示右下角的小标签，没问题就收起。 */
  const refreshHint = (editor: HTMLElement) => {
    timers.delete(editor);
    const compose = editor.isConnected ? findCompose(editor) : null;
    const findings = compose
      ? checkDraft({
          subject: compose.subject,
          body: extractDraftText(editor),
          attachments: compose.attachments,
        })
      : [];
    if (compose) attachmentCounts.set(editor, compose.attachments);
    if (!compose || findings.length === 0) {
      removeHint(editor);
      return;
    }
    let hint = hints.get(editor);
    if (!hint) {
      const sendButton = compose.sendButton;
      hint = createHint(editor, () => (sendButton?.isConnected ? sendButton : null));
      hints.set(editor, hint);
    }
    hint.update(findings);
    hint.setSuppressed(panels.has(editor));
  };

  const scheduleHint = (editor: HTMLElement) => {
    const previous = timers.get(editor);
    if (previous !== undefined) view?.clearTimeout(previous);
    const timer = view?.setTimeout(() => refreshHint(editor), HINT_DELAY_MS);
    if (timer !== undefined) timers.set(editor, timer);
  };

  const removePanel = (editor: HTMLElement) => {
    const panel = panels.get(editor);
    if (!panel) return;
    panel.destroy();
    panels.delete(editor);
    hints.get(editor)?.setSuppressed(false);
  };

  const resend = (button: HTMLElement) => {
    bypass.add(button);
    try {
      for (const type of ["mousedown", "mouseup", "click"]) {
        button.dispatchEvent(
          new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, button: 0 }),
        );
      }
    } finally {
      bypass.delete(button);
    }
  };

  const showPanel = (compose: Compose, findings: Finding[]) => {
    const { editor, sendButton } = compose;
    removePanel(editor);
    hints.get(editor)?.setSuppressed(true);
    const controller = createPanel(editor, findings, {
      anchor: () => (sendButton?.isConnected ? sendButton : null),
      onReview: () => {
        removePanel(editor);
        editor.focus();
      },
      onSendAnyway: () => {
        removePanel(editor);
        removeHint(editor);
        if (sendButton?.isConnected) resend(sendButton);
      },
    });
    panels.set(editor, controller);
  };

  /** 检查草稿；有问题就拦下这次发送并提示。返回是否拦下。 */
  const guard = (event: Event, compose: Compose): boolean => {
    const findings = checkDraft({
      subject: compose.subject,
      body: extractDraftText(compose.editor),
      attachments: compose.attachments,
    });
    if (findings.length === 0) {
      removePanel(compose.editor);
      removeHint(compose.editor);
      return false;
    }
    block(event);
    showPanel(compose, findings);
    return true;
  };

  const onMouseDown = (event: Event) => {
    if ((event as MouseEvent).button !== 0) return;
    const button = sendButtonFromEvent(event);
    if (!button || bypass.has(button)) return;
    const compose = findCompose(button);
    if (!compose) return;
    gesture = guard(event, { ...compose, sendButton: button }) ? "blocked" : "allowed";
  };

  const onMouseUp = (event: Event) => {
    const button = sendButtonFromEvent(event);
    if (!button || bypass.has(button)) return;
    if (gesture === "blocked") block(event);
  };

  const onClick = (event: Event) => {
    const button = sendButtonFromEvent(event);
    if (!button || bypass.has(button)) return;
    const current = gesture;
    gesture = "none";
    if (current === "blocked") {
      block(event);
      return;
    }
    if (current === "allowed") return;
    // 没有经过 mousedown 的点击（例如辅助技术触发），在这里补一次检查。
    const compose = findCompose(button);
    if (compose) guard(event, { ...compose, sendButton: button });
  };

  const onKeyDown = (event: Event) => {
    const key = event as KeyboardEvent;
    const target = key.composedPath().find((item): item is Element => item instanceof Element);
    if (!target) return;

    const button = sendButtonFromEvent(event);
    if (button && (key.key === "Enter" || key.key === " ")) {
      if (bypass.has(button)) return;
      const compose = findCompose(button);
      if (compose) guard(event, { ...compose, sendButton: button });
      return;
    }

    if (key.key === "Enter" && (key.metaKey || key.ctrlKey)) {
      const compose = findCompose(target);
      // 找不到发送按钮就无法代为重新发送，这种情况不拦，避免把邮件卡住。
      if (compose?.sendButton) guard(event, compose);
    }
  };

  /** 正文或主题里发生的编辑，归到对应的那封草稿。 */
  const editorFromEvent = (event: Event): HTMLElement | null => {
    for (const target of event.composedPath()) {
      if (!(target instanceof Element)) continue;
      const editor = target.closest<HTMLElement>(EDITOR_SELECTOR);
      if (editor) return editor;
      if (target.matches('input[name="subjectbox"]')) return findCompose(target)?.editor ?? null;
      return null;
    }
    return null;
  };

  const onEdit = (event: Event) => {
    const editor = editorFromEvent(event);
    if (!editor) return;
    if (event.type === "input") removePanel(editor);
    scheduleHint(editor);
  };

  const observer = new MutationObserver(() => {
    for (const editor of Array.from(panels.keys())) {
      if (!editor.isConnected) removePanel(editor);
    }
    for (const editor of Array.from(hints.keys())) {
      if (!editor.isConnected) removeHint(editor);
    }
    // Gmail 页面变化很频繁，合并成一次延后检查。
    if (attachmentCounts.size > 0 && attachmentCheck === undefined) {
      attachmentCheck = view?.setTimeout(checkAttachmentChanges, 300);
    }
  });

  const listeners: Array<[string, (event: Event) => void]> = [
    ["mousedown", onMouseDown],
    ["mouseup", onMouseUp],
    ["click", onClick],
    ["keydown", onKeyDown],
    ["input", onEdit],
    ["paste", onEdit],
    ["focusin", onEdit],
  ];
  for (const [type, listener] of listeners) eventRoot.addEventListener(type, listener, true);
  observer.observe(doc.documentElement, { childList: true, subtree: true });

  return () => {
    for (const [type, listener] of listeners) eventRoot.removeEventListener(type, listener, true);
    observer.disconnect();
    for (const editor of Array.from(panels.keys())) removePanel(editor);
    for (const editor of Array.from(hints.keys())) removeHint(editor);
    for (const timer of timers.values()) view?.clearTimeout(timer);
    timers.clear();
    if (attachmentCheck !== undefined) view?.clearTimeout(attachmentCheck);
  };
}
