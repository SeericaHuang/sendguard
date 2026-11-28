import type { FindingKind } from "./checker";

export type Locale = "zh" | "en";

export interface Messages {
  kind: Record<FindingKind, string>;
  /** 按规则代码给出的问题名称。 */
  title: Record<string, string>;
  subjectPrefix: string;
  panelLabel: string;
  panelKicker: string;
  panelHeadline: (count: number) => string;
  review: string;
  sendAnyway: string;
  hintLabel: string;
  hintPill: (count: number) => string;
  hintHeadline: (count: number) => string;
}

const ZH: Messages = {
  kind: {
    placeholder: "占位符",
    markdown: "Markdown",
    "ai-residue": "AI 残留",
    attachment: "附件",
  },
  title: {
    "curly-placeholder": "有没替换的占位符",
    "bracket-placeholder": "有没替换的占位符",
    "fill-in-note": "有没填写的提示语",
    "stand-in-text": "有占位用的文字",
    "md-heading": "有没渲染的 Markdown 标题符号",
    "md-bold": "有没渲染的 Markdown 加粗符号",
    "md-fence": "有没渲染的 Markdown 代码围栏",
    "md-table": "有没渲染的 Markdown 表格",
    "md-link": "有没渲染的 Markdown 链接",
    "ai-opening": "开头像是 AI 的开场白",
    "ai-closing": "结尾像是 AI 的追问",
    "ai-self-reference": "正文里有 AI 的自称",
    "missing-attachment": "提到了附件或截图，但还没有添加",
  },
  subjectPrefix: "主题：",
  panelLabel: "SendGuard 发送前检查",
  panelKicker: "这封邮件还没有发出",
  panelHeadline: (count) => `发送前发现 ${count} 处可能的疏忽`,
  review: "返回修改",
  sendAnyway: "仍然发送",
  hintLabel: "SendGuard 检查结果",
  hintPill: (count) => `${count} 处可能的疏忽`,
  hintHeadline: (count) => `发送前建议检查这 ${count} 处`,
};

const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

const EN: Messages = {
  kind: {
    placeholder: "Placeholder",
    markdown: "Markdown",
    "ai-residue": "AI leftover",
    attachment: "Attachment",
  },
  title: {
    "curly-placeholder": "Unfilled placeholder",
    "bracket-placeholder": "Unfilled placeholder",
    "fill-in-note": "Fill-in note left in",
    "stand-in-text": "Stand-in text left in",
    "md-heading": "Unrendered Markdown heading",
    "md-bold": "Unrendered Markdown bold",
    "md-fence": "Unrendered Markdown code fence",
    "md-table": "Unrendered Markdown table",
    "md-link": "Unrendered Markdown link",
    "ai-opening": "Opening looks like an AI preamble",
    "ai-closing": "Ending looks like an AI follow-up question",
    "ai-self-reference": "Mentions being an AI",
    "missing-attachment": "Mentions an attachment or screenshot, but none is added",
  },
  subjectPrefix: "Subject: ",
  panelLabel: "SendGuard pre-send check",
  panelKicker: "This email hasn't been sent yet",
  panelHeadline: (count) => `Found ${count} possible ${plural(count, "issue", "issues")} before sending`,
  review: "Go back and edit",
  sendAnyway: "Send anyway",
  hintLabel: "SendGuard check results",
  hintPill: (count) => `${count} possible ${plural(count, "issue", "issues")}`,
  hintHeadline: (count) => `Check ${plural(count, "this", "these")} before sending`,
};

const MESSAGES: Record<Locale, Messages> = { zh: ZH, en: EN };

/**
 * 先看 Gmail 页面声明的界面语言，读不到再看浏览器语言。
 * 中文显示中文，其他语言一律显示英文。
 */
export function detectLocale(doc: Document): Locale {
  const candidates = [doc.documentElement.lang, doc.defaultView?.navigator.language];
  for (const candidate of candidates) {
    const value = candidate?.trim();
    if (value) return value.toLowerCase().startsWith("zh") ? "zh" : "en";
  }
  return "en";
}

export function messagesFor(doc: Document): Messages {
  return MESSAGES[detectLocale(doc)];
}
