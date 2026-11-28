import type { Finding } from "./checker";
import { messagesFor, type Messages } from "./i18n";

export interface PanelController {
  destroy(): void;
}

export interface HintController {
  update(findings: Finding[]): void;
  /** 发送确认框出现时暂时让位。 */
  setSuppressed(suppressed: boolean): void;
  destroy(): void;
}

interface PanelOptions {
  /** 用户选择回去修改。 */
  onReview: () => void;
  /** 用户确认照常发送。 */
  onSendAnyway: () => void;
}

const BASE_STYLE = `
  :host { all: initial; }
  .card {
    box-sizing: border-box; width: 100%; max-height: min(240px, calc(100vh - 24px));
    overflow: auto; padding: 10px 12px; border: 1px solid #dadce0; border-left: 4px solid #f9ab00;
    border-radius: 10px; background: #fff; color: #202124; box-shadow: 0 4px 16px rgba(60,64,67,.24);
    font: 12px/1.4 Arial, sans-serif;
  }
  .kicker { color: #5f6368; font-size: 11px; }
  .headline { display: block; margin-top: 1px; font-size: 13px; }
  ul { list-style: none; margin: 6px 0 0; padding: 4px 0 0; border-top: 1px solid #eee; }
  .finding { display: grid; grid-template-columns: auto 1fr; gap: 6px; margin: 5px 0; align-items: start; }
  .kind { padding: 1px 6px; border-radius: 4px; background: #5f6368; color: #fff; font-size: 11px;
    font-weight: bold; white-space: nowrap; }
  .kind-placeholder .kind { background: #d93025; }
  .kind-markdown .kind { background: #e37400; }
  .kind-ai-residue .kind { background: #1a73e8; }
  .kind-attachment .kind { background: #9334e6; }
  strong, .excerpt { display: block; }
  .excerpt { margin-top: 2px; padding: 2px 6px; border-radius: 4px; background: #f1f3f4; color: #3c4043;
    font: 12px/1.4 ui-monospace, Menlo, Consolas, monospace; overflow-wrap: anywhere; }
  .actions { display: flex; gap: 8px; margin-top: 8px; }
  .action { border: 1px solid #dadce0; border-radius: 6px; background: #fff; color: #1a73e8;
    cursor: pointer; padding: 4px 10px; font: 600 12px/1.3 Arial, sans-serif; }
  .action.primary { border-color: #1a73e8; background: #1a73e8; color: #fff; }
  .action:hover, .action:focus-visible { outline: 2px solid #1a73e8; outline-offset: 1px; }
`;

const HINT_STYLE = `
  .hint { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; }
  .pill { display: inline-flex; align-items: center; gap: 6px; box-sizing: border-box; max-width: 100%;
    padding: 4px 10px; border: 1px solid #f9ab00; border-radius: 999px; background: #fef7e0; color: #7a4f01;
    cursor: pointer; font: 600 12px/1.3 Arial, sans-serif; box-shadow: 0 1px 3px rgba(60,64,67,.2); }
  .pill:hover, .pill:focus-visible { outline: 2px solid #f9ab00; outline-offset: 1px; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: #f9ab00; flex: none; }
  .hint .card { display: none; }
  .hint.open .card { display: block; }
`;

function createFinding(doc: Document, item: Finding, text: Messages): HTMLLIElement {
  const row = doc.createElement("li");
  row.className = `finding kind-${item.kind}`;

  const badge = doc.createElement("span");
  badge.className = "kind";
  badge.textContent = text.kind[item.kind];

  const copy = doc.createElement("span");
  const title = doc.createElement("strong");
  const name = text.title[item.code] ?? item.code;
  title.textContent = item.where === "subject" ? `${text.subjectPrefix}${name}` : name;
  const excerpt = doc.createElement("span");
  excerpt.className = "excerpt";
  excerpt.textContent = item.excerpt;
  copy.append(title, excerpt);
  row.append(badge, copy);
  return row;
}

type Align = "left" | "right";

/**
 * 把浮层固定在正文区域内、发送按钮那一行的正上方。
 * 发送按钮总在写信窗口底部可见，比正文的高度更可靠；写信窗口最小化时隐藏浮层。
 */
function attachPosition(
  host: HTMLElement,
  editor: HTMLElement,
  anchor: () => HTMLElement | null,
  align: Align,
  maxWidth: number,
): () => void {
  const doc = editor.ownerDocument;
  const view = doc.defaultView!;
  let detached = false;

  const position = () => {
    if (detached) return;
    const rect = editor.getBoundingClientRect();
    const anchorRect = anchor()?.getBoundingClientRect();
    const visible = rect.width > 0 && (!anchorRect || anchorRect.width > 0);
    if (!visible) {
      host.style.display = "none";
      return;
    }
    const width = Math.max(200, Math.min(maxWidth, rect.width - 16));
    const preferredLeft = align === "left" ? rect.left + 8 : rect.right - width - 8;
    const left = Math.min(Math.max(preferredLeft, 8), Math.max(8, view.innerWidth - width - 8));
    const floor = anchorRect ? anchorRect.top : Math.min(rect.bottom, view.innerHeight);
    const bottom = Math.min(Math.max(view.innerHeight - floor + 8, 8), view.innerHeight - 60);
    Object.assign(host.style, {
      display: "block",
      position: "fixed",
      zIndex: "2147483647",
      width: `${width}px`,
      left: `${left}px`,
      bottom: `${bottom}px`,
    });
  };

  const resizeObserver =
    typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => position());
  resizeObserver?.observe(editor);
  view.addEventListener("resize", position);
  doc.addEventListener("scroll", position, true);
  position();

  return () => {
    detached = true;
    resizeObserver?.disconnect();
    view.removeEventListener("resize", position);
    doc.removeEventListener("scroll", position, true);
  };
}

function createHost(doc: Document, marker: "sendguardPanel" | "sendguardHint", css: string) {
  const host = doc.createElement("div");
  host.dataset[marker] = "true";
  const shadow = host.attachShadow({ mode: "open" });
  const style = doc.createElement("style");
  style.textContent = css;
  shadow.append(style);
  return { host, shadow };
}

/** 点击发送时出现的确认框：返回修改或仍然发送。 */
export function createPanel(
  editor: HTMLElement,
  findings: Finding[],
  options: PanelOptions & { anchor?: () => HTMLElement | null },
): PanelController {
  const doc = editor.ownerDocument;
  const text = messagesFor(doc);
  const { host, shadow } = createHost(doc, "sendguardPanel", BASE_STYLE);

  const card = doc.createElement("section");
  card.className = "card";
  card.setAttribute("role", "alertdialog");
  card.setAttribute("aria-label", text.panelLabel);

  const kicker = doc.createElement("span");
  kicker.className = "kicker";
  kicker.textContent = text.panelKicker;
  const headline = doc.createElement("strong");
  headline.className = "headline";
  headline.textContent = text.panelHeadline(findings.length);

  const list = doc.createElement("ul");
  list.append(...findings.map((item) => createFinding(doc, item, text)));

  const actions = doc.createElement("div");
  actions.className = "actions";
  const review = doc.createElement("button");
  review.className = "action primary review";
  review.type = "button";
  review.textContent = text.review;
  const sendAnyway = doc.createElement("button");
  sendAnyway.className = "action send-anyway";
  sendAnyway.type = "button";
  sendAnyway.textContent = text.sendAnyway;
  actions.append(review, sendAnyway);

  card.append(kicker, headline, list, actions);
  shadow.append(card);

  review.addEventListener("click", options.onReview);
  sendAnyway.addEventListener("click", options.onSendAnyway);
  shadow.addEventListener("keydown", (event: Event) => {
    if ((event as KeyboardEvent).key === "Escape") options.onReview();
  });

  doc.body.append(host);
  const detach = attachPosition(host, editor, options.anchor ?? (() => null), "left", 340);
  review.focus();

  let destroyed = false;
  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      detach();
      host.remove();
    },
  };
}

/**
 * 写信过程中的轻量提示：平时只是发送按钮上方的一枚小标签，点开才展开明细。
 * 放在左侧而不是右侧，避开 Grammarly 等插件常驻在右下角的按钮。
 * 不抢焦点、不拦截输入。
 */
export function createHint(editor: HTMLElement, anchor: () => HTMLElement | null): HintController {
  const doc = editor.ownerDocument;
  const text = messagesFor(doc);
  const { host, shadow } = createHost(doc, "sendguardHint", BASE_STYLE + HINT_STYLE);

  const wrapper = doc.createElement("div");
  wrapper.className = "hint";

  const card = doc.createElement("section");
  card.className = "card";
  card.setAttribute("aria-label", text.hintLabel);
  const headline = doc.createElement("strong");
  headline.className = "headline";
  const list = doc.createElement("ul");
  card.append(headline, list);

  const pill = doc.createElement("button");
  pill.className = "pill";
  pill.type = "button";
  pill.setAttribute("aria-expanded", "false");
  const dot = doc.createElement("span");
  dot.className = "dot";
  const label = doc.createElement("span");
  pill.append(dot, label);

  wrapper.append(card, pill);
  shadow.append(wrapper);

  const setOpen = (open: boolean) => {
    wrapper.classList.toggle("open", open);
    pill.setAttribute("aria-expanded", String(open));
  };
  // mousedown 时阻止默认行为，点标签不会让正文失去焦点和光标位置。
  pill.addEventListener("mousedown", (event) => event.preventDefault());
  pill.addEventListener("click", () => setOpen(!wrapper.classList.contains("open")));
  shadow.addEventListener("keydown", (event: Event) => {
    if ((event as KeyboardEvent).key === "Escape") setOpen(false);
  });

  doc.body.append(host);
  const detach = attachPosition(host, editor, anchor, "left", 320);

  let destroyed = false;
  return {
    update(findings) {
      label.textContent = text.hintPill(findings.length);
      headline.textContent = text.hintHeadline(findings.length);
      list.replaceChildren(...findings.map((item) => createFinding(doc, item, text)));
    },
    setSuppressed(next) {
      // 定位逻辑会写 display，这里用 visibility，避免 hidden 属性被内联样式盖掉。
      host.style.visibility = next ? "hidden" : "visible";
      if (next) setOpen(false);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      detach();
      host.remove();
    },
  };
}
