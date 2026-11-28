import { checkDraft, type Finding } from "./checker";
import { createPanel, type PanelController } from "./panel";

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
    return { editor, subject: findSubject(node), sendButton };
  }
  return null;
}

/**
 * Gmail 里主题输入框和“正文 + 发送按钮”不在同一个最小容器里，需要再往上找；
 * 一旦上层容器里出现第二个编辑器，说明已经越过这封草稿，停止。
 */
function findSubject(composeRoot: Element): string {
  for (let node: Element | null = composeRoot; node; node = node.parentElement) {
    if (node.querySelectorAll(EDITOR_SELECTOR).length > 1) break;
    const input = node.querySelector<HTMLInputElement>('input[name="subjectbox"]');
    if (input) return input.value;
  }
  return "";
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

export function installSendGuard(doc: Document = document): () => void {
  const view = doc.defaultView;
  // 挂在 window 的捕获阶段，保证先于 Gmail 自己的处理拿到事件。
  const eventRoot: EventTarget = view ?? doc;
  const panels = new Map<HTMLElement, PanelController>();
  const bypass = new WeakSet<HTMLElement>();
  /** 一次鼠标点击由 mousedown、mouseup、click 组成，只在 mousedown 时检查一次。 */
  let gesture: "none" | "allowed" | "blocked" = "none";

  const removePanel = (editor: HTMLElement) => {
    panels.get(editor)?.destroy();
    panels.delete(editor);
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
    const controller = createPanel(editor, findings, {
      onReview: () => {
        removePanel(editor);
        editor.focus();
      },
      onSendAnyway: () => {
        removePanel(editor);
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
    });
    if (findings.length === 0) {
      removePanel(compose.editor);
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

  const onInput = (event: Event) => {
    for (const target of event.composedPath()) {
      if (!(target instanceof Element)) continue;
      const editor = target.closest<HTMLElement>(EDITOR_SELECTOR);
      if (editor) removePanel(editor);
      return;
    }
  };

  const observer = new MutationObserver(() => {
    for (const editor of Array.from(panels.keys())) {
      if (!editor.isConnected) removePanel(editor);
    }
  });

  eventRoot.addEventListener("mousedown", onMouseDown, true);
  eventRoot.addEventListener("mouseup", onMouseUp, true);
  eventRoot.addEventListener("click", onClick, true);
  eventRoot.addEventListener("keydown", onKeyDown, true);
  eventRoot.addEventListener("input", onInput, true);
  observer.observe(doc.documentElement, { childList: true, subtree: true });

  return () => {
    eventRoot.removeEventListener("mousedown", onMouseDown, true);
    eventRoot.removeEventListener("mouseup", onMouseUp, true);
    eventRoot.removeEventListener("click", onClick, true);
    eventRoot.removeEventListener("keydown", onKeyDown, true);
    eventRoot.removeEventListener("input", onInput, true);
    observer.disconnect();
    for (const editor of Array.from(panels.keys())) removePanel(editor);
  };
}
