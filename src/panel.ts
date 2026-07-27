import type { PasteAnalysis, RiskFinding, Severity } from "./analyzer";

export interface PanelController {
  update(analysis: PasteAnalysis): void;
  destroy(): void;
}

const SEVERITY_LABEL: Record<Severity, string> = {
  high: "高",
  medium: "中",
  low: "低",
};

function recommendationText(analysis: PasteAnalysis): string {
  if (analysis.recommendation === "fix") return "建议修复";
  if (analysis.recommendation === "review") return "建议发送前检查";
  return "未发现明显风险";
}

function createFinding(doc: Document, item: RiskFinding): HTMLLIElement {
  const row = doc.createElement("li");
  row.className = `finding severity-${item.severity}`;

  const badge = doc.createElement("span");
  badge.className = "severity";
  badge.textContent = SEVERITY_LABEL[item.severity];

  const copy = doc.createElement("span");
  const title = doc.createElement("strong");
  title.textContent = item.title;
  const description = doc.createElement("span");
  description.className = "description";
  description.textContent = item.description;
  copy.append(title, description);
  row.append(badge, copy);
  return row;
}

export function createPanel(
  editor: HTMLElement,
  analysis: PasteAnalysis,
  onDismiss: () => void,
): PanelController {
  const doc = editor.ownerDocument;
  const host = doc.createElement("div");
  host.dataset.sendguardPanel = "true";
  const shadow = host.attachShadow({ mode: "open" });
  const style = doc.createElement("style");
  style.textContent = `
    :host { all: initial; }
    .card {
      box-sizing: border-box; width: min(340px, calc(100vw - 24px)); max-height: min(420px, calc(100vh - 24px));
      overflow: auto; padding: 12px; border: 1px solid #dadce0; border-left: 4px solid #1a73e8;
      border-radius: 10px; background: #fff; color: #202124; box-shadow: 0 4px 16px rgba(60,64,67,.24);
      font: 13px/1.45 Arial, sans-serif;
    }
    .card.fix { border-left-color: #d93025; }
    .card.review { border-left-color: #f9ab00; }
    .card.none { border-left-color: #188038; }
    .header { display: flex; align-items: flex-start; gap: 8px; }
    .summary { flex: 1; min-width: 0; }
    .kind { color: #5f6368; font-size: 12px; }
    .recommendation { display: block; margin-top: 2px; font-size: 14px; }
    .close { border: 0; border-radius: 50%; background: transparent; color: #5f6368; cursor: pointer;
      width: 28px; height: 28px; font-size: 20px; line-height: 24px; }
    .close:hover, .close:focus-visible { background: #f1f3f4; outline: 2px solid #1a73e8; }
    details { margin-top: 8px; border-top: 1px solid #eee; padding-top: 8px; }
    summary { cursor: pointer; color: #3c4043; font-weight: 600; }
    ul { list-style: none; margin: 8px 0 0; padding: 0; }
    .finding { display: grid; grid-template-columns: 24px 1fr; gap: 8px; margin: 10px 0; }
    .severity { display: inline-flex; justify-content: center; align-items: center; width: 22px; height: 22px;
      border-radius: 50%; color: #fff; font-size: 11px; font-weight: bold; background: #5f6368; }
    .severity-high .severity { background: #d93025; }
    .severity-medium .severity { background: #e37400; }
    .severity-low .severity { background: #1a73e8; }
    strong, .description { display: block; }
    .description { margin-top: 2px; color: #5f6368; font-size: 12px; }
  `;

  const card = doc.createElement("section");
  card.className = "card";
  card.setAttribute("role", "status");
  card.setAttribute("aria-live", "polite");
  const header = doc.createElement("div");
  header.className = "header";
  const summary = doc.createElement("div");
  summary.className = "summary";
  const kind = doc.createElement("span");
  kind.className = "kind";
  const recommendation = doc.createElement("strong");
  recommendation.className = "recommendation";
  summary.append(kind, recommendation);
  const close = doc.createElement("button");
  close.className = "close";
  close.type = "button";
  close.setAttribute("aria-label", "关闭 SendGuard 提示");
  close.textContent = "×";
  header.append(summary, close);
  const details = doc.createElement("details");
  const detailsSummary = doc.createElement("summary");
  const list = doc.createElement("ul");
  details.append(detailsSummary, list);
  card.append(header, details);
  shadow.append(style, card);

  let destroyed = false;
  const position = () => {
    if (destroyed) return;
    const rect = editor.getBoundingClientRect();
    const top = Math.min(Math.max(rect.top + 8, 12), doc.defaultView!.innerHeight - 80);
    const left = Math.min(
      Math.max(rect.right - 348, 12),
      Math.max(12, doc.defaultView!.innerWidth - 352),
    );
    Object.assign(host.style, {
      position: "fixed",
      zIndex: "2147483647",
      top: `${top}px`,
      left: `${left}px`,
    });
  };

  const update = (next: PasteAnalysis) => {
    card.className = `card ${next.recommendation}`;
    kind.textContent = next.isRichText ? "已识别富文本" : "纯文本";
    recommendation.textContent = recommendationText(next);
    details.hidden = next.findings.length === 0;
    detailsSummary.textContent = `${next.findings.length} 项兼容风险`;
    list.replaceChildren(...next.findings.map((item) => createFinding(doc, item)));
    details.open = next.recommendation === "fix";
    position();
  };

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    doc.defaultView?.removeEventListener("resize", position);
    doc.removeEventListener("scroll", position, true);
    host.remove();
  };

  close.addEventListener("click", onDismiss);
  shadow.addEventListener("keydown", (event: Event) => {
    const keyboardEvent = event as KeyboardEvent;
    if (keyboardEvent.key === "Escape") onDismiss();
  });
  doc.defaultView?.addEventListener("resize", position);
  doc.addEventListener("scroll", position, true);
  doc.body.append(host);
  update(analysis);
  return { update, destroy };
}
