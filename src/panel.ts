import type { Finding, FindingKind } from "./checker";

export interface PanelController {
  destroy(): void;
}

interface PanelOptions {
  /** 用户选择回去修改。 */
  onReview: () => void;
  /** 用户确认照常发送。 */
  onSendAnyway: () => void;
}

const KIND_LABEL: Record<FindingKind, string> = {
  placeholder: "占位符",
  markdown: "Markdown",
  "ai-residue": "AI 残留",
};

function createFinding(doc: Document, item: Finding): HTMLLIElement {
  const row = doc.createElement("li");
  row.className = `finding kind-${item.kind}`;

  const badge = doc.createElement("span");
  badge.className = "kind";
  badge.textContent = KIND_LABEL[item.kind];

  const copy = doc.createElement("span");
  const title = doc.createElement("strong");
  title.textContent = item.where === "subject" ? `主题：${item.title}` : item.title;
  const excerpt = doc.createElement("span");
  excerpt.className = "excerpt";
  excerpt.textContent = item.excerpt;
  copy.append(title, excerpt);
  row.append(badge, copy);
  return row;
}

export function createPanel(
  editor: HTMLElement,
  findings: Finding[],
  options: PanelOptions,
): PanelController {
  const doc = editor.ownerDocument;
  const host = doc.createElement("div");
  host.dataset.sendguardPanel = "true";
  const shadow = host.attachShadow({ mode: "open" });
  const style = doc.createElement("style");
  style.textContent = `
    :host { all: initial; }
    .card {
      box-sizing: border-box; width: min(360px, calc(100vw - 24px)); max-height: min(440px, calc(100vh - 24px));
      overflow: auto; padding: 12px; border: 1px solid #dadce0; border-left: 4px solid #f9ab00;
      border-radius: 10px; background: #fff; color: #202124; box-shadow: 0 4px 16px rgba(60,64,67,.24);
      font: 13px/1.45 Arial, sans-serif;
    }
    .kicker { color: #5f6368; font-size: 12px; }
    .headline { display: block; margin-top: 2px; font-size: 14px; }
    ul { list-style: none; margin: 10px 0 0; padding: 8px 0 0; border-top: 1px solid #eee; }
    .finding { display: grid; grid-template-columns: auto 1fr; gap: 8px; margin: 8px 0; align-items: start; }
    .kind { padding: 1px 6px; border-radius: 4px; background: #5f6368; color: #fff; font-size: 11px;
      font-weight: bold; white-space: nowrap; }
    .kind-placeholder .kind { background: #d93025; }
    .kind-markdown .kind { background: #e37400; }
    .kind-ai-residue .kind { background: #1a73e8; }
    strong, .excerpt { display: block; }
    .excerpt { margin-top: 2px; padding: 2px 6px; border-radius: 4px; background: #f1f3f4; color: #3c4043;
      font: 12px/1.4 ui-monospace, Menlo, Consolas, monospace; overflow-wrap: anywhere; }
    .actions { display: flex; gap: 8px; margin-top: 12px; }
    .action { border: 1px solid #dadce0; border-radius: 6px; background: #fff; color: #1a73e8;
      cursor: pointer; padding: 6px 12px; font: 600 12px/1.3 Arial, sans-serif; }
    .action.primary { border-color: #1a73e8; background: #1a73e8; color: #fff; }
    .action:hover, .action:focus-visible { outline: 2px solid #1a73e8; outline-offset: 1px; }
  `;

  const card = doc.createElement("section");
  card.className = "card";
  card.setAttribute("role", "alertdialog");
  card.setAttribute("aria-label", "SendGuard 发送前检查");

  const kicker = doc.createElement("span");
  kicker.className = "kicker";
  kicker.textContent = "这封邮件还没有发出";
  const headline = doc.createElement("strong");
  headline.className = "headline";
  headline.textContent = `发送前发现 ${findings.length} 处可能的疏忽`;

  const list = doc.createElement("ul");
  list.append(...findings.map((item) => createFinding(doc, item)));

  const actions = doc.createElement("div");
  actions.className = "actions";
  const review = doc.createElement("button");
  review.className = "action primary review";
  review.type = "button";
  review.textContent = "返回修改";
  const sendAnyway = doc.createElement("button");
  sendAnyway.className = "action send-anyway";
  sendAnyway.type = "button";
  sendAnyway.textContent = "仍然发送";
  actions.append(review, sendAnyway);

  card.append(kicker, headline, list, actions);
  shadow.append(style, card);

  let destroyed = false;
  const position = () => {
    if (destroyed) return;
    const view = doc.defaultView!;
    const rect = editor.getBoundingClientRect();
    const top = Math.min(Math.max(rect.top + 8, 12), view.innerHeight - 80);
    const left = Math.min(Math.max(rect.right - 368, 12), Math.max(12, view.innerWidth - 372));
    Object.assign(host.style, {
      position: "fixed",
      zIndex: "2147483647",
      top: `${top}px`,
      left: `${left}px`,
    });
  };

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    doc.defaultView?.removeEventListener("resize", position);
    doc.removeEventListener("scroll", position, true);
    host.remove();
  };

  review.addEventListener("click", options.onReview);
  sendAnyway.addEventListener("click", options.onSendAnyway);
  shadow.addEventListener("keydown", (event: Event) => {
    if ((event as KeyboardEvent).key === "Escape") options.onReview();
  });
  doc.defaultView?.addEventListener("resize", position);
  doc.addEventListener("scroll", position, true);
  doc.body.append(host);
  position();
  review.focus();
  return { destroy };
}
