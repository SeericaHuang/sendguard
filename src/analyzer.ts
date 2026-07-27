export type Severity = "high" | "medium" | "low";

export interface RiskFinding {
  code: string;
  severity: Severity;
  title: string;
  description: string;
}

export interface PasteAnalysis {
  isRichText: boolean;
  htmlLength: number;
  findings: RiskFinding[];
  recommendation: "fix" | "review" | "none";
}

interface PasteInput {
  html: string;
  text: string;
}

const UNSAFE_ELEMENTS = [
  "script",
  "style",
  "form",
  "input",
  "button",
  "select",
  "textarea",
  "video",
  "audio",
  "iframe",
  "object",
  "embed",
  "canvas",
  "svg",
];

function finding(
  code: string,
  severity: Severity,
  title: string,
  description: string,
): RiskFinding {
  return { code, severity, title, description };
}

function hasRepeatedWhitespace(doc: Document): boolean {
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  while (node) {
    if (/ {3,}|\u00a0(?:\s|\u00a0){1,}/.test(node.textContent ?? "")) {
      return true;
    }
    node = walker.nextNode();
  }
  return false;
}

function inlineStyles(doc: Document): CSSStyleDeclaration[] {
  return Array.from(doc.querySelectorAll<HTMLElement>("[style]"), (element) => element.style);
}

function hasFixedWidth(doc: Document, styles: CSSStyleDeclaration[]): boolean {
  const fixedCssWidth = styles.some((style) => {
    const width = style.getPropertyValue("width");
    const minWidth = style.getPropertyValue("min-width");
    return /(?:^|\s)\d+(?:\.\d+)?px(?:\s|$)/i.test(width) || minWidth.trim().length > 0;
  });
  const fixedTableWidth = Array.from(doc.querySelectorAll("table, td, th")).some((element) =>
    /^\d+(?:px)?$/i.test(element.getAttribute("width")?.trim() ?? ""),
  );
  return fixedCssWidth || fixedTableWidth;
}

export function analyzePaste({ html, text: _text }: PasteInput): PasteAnalysis {
  const normalizedHtml = html.trim();
  if (!normalizedHtml) {
    return {
      isRichText: false,
      htmlLength: 0,
      findings: [],
      recommendation: "none",
    };
  }

  const doc = new DOMParser().parseFromString(normalizedHtml, "text/html");
  const findings: RiskFinding[] = [];
  const add = (item: RiskFinding) => {
    if (!findings.some(({ code }) => code === item.code)) findings.push(item);
  };

  if (doc.querySelector(UNSAFE_ELEMENTS.join(","))) {
    add(
      finding(
        "unsafe-elements",
        "high",
        "包含邮件不安全元素",
        "交互组件、媒体或样式标签可能被 Gmail 或收件客户端直接移除。",
      ),
    );
  }

  const images = Array.from(doc.querySelectorAll<HTMLImageElement>("img[src]"));
  if (images.some(({ src }) => /^(?:data|blob):/i.test(src))) {
    add(
      finding(
        "embedded-image",
        "high",
        "图片无法可靠送达",
        "data: 或 blob: 图片通常不会随邮件可靠发送，收件人可能看到空白图片。",
      ),
    );
  }
  if (images.some(({ src }) => /^https?:/i.test(src))) {
    add(
      finding(
        "remote-image",
        "medium",
        "包含远程图片",
        "收件客户端可能默认拦截远程图片，导致内容缺失或需要收件人手动加载。",
      ),
    );
  }

  const styles = inlineStyles(doc);
  const styleTexts = styles.map((style) => style.cssText).join("\n");
  if (
    styles.some((style) => {
      const position = style.getPropertyValue("position").trim().toLowerCase();
      const display = style.getPropertyValue("display").trim().toLowerCase();
      return (position !== "" && position !== "static") || /^(?:inline-)?(?:flex|grid)$/.test(display);
    }) ||
    /(?:var\(|--[\w-]+\s*:|(?:linear|radial|conic)-gradient\s*\()/i.test(styleTexts)
  ) {
    add(
      finding(
        "fragile-css",
        "high",
        "使用了高风险 CSS",
        "定位、Flex/Grid、CSS 变量或渐变可能被邮件客户端删除或以不同方式渲染。",
      ),
    );
  }

  if (doc.querySelector("pre, code")) {
    add(
      finding(
        "code-block",
        "medium",
        "代码块可能溢出",
        "长代码行在窄屏或移动端可能横向溢出，背景和等宽字体也可能变化。",
      ),
    );
  }
  if (hasFixedWidth(doc, styles)) {
    add(
      finding(
        "fixed-width",
        "medium",
        "包含固定宽度",
        "固定像素宽度或最小宽度可能导致移动端邮件横向滚动。",
      ),
    );
  }

  const tables = Array.from(doc.querySelectorAll("table"));
  const hasComplexTable =
    doc.querySelector("table table") !== null ||
    tables.some((table) => table.querySelectorAll("td, th").length >= 12);
  if (hasComplexTable) {
    add(
      finding(
        "complex-table",
        "medium",
        "表格结构较复杂",
        "嵌套或大型表格在不同邮件客户端中可能出现列宽和边框差异。",
      ),
    );
  }

  const reliesOnSelectors =
    doc.querySelector("[class], [id]") !== null && doc.querySelector("[style]") === null;
  if (reliesOnSelectors) {
    add(
      finding(
        "selector-dependent",
        "medium",
        "格式依赖网页样式",
        "内容含 class 或 id，但没有内联样式；离开原网页后外观可能丢失。",
      ),
    );
  }

  if (doc.querySelector("h1, h2, h3, h4, h5, h6")) {
    add(
      finding(
        "heading-spacing",
        "low",
        "标题间距可能变化",
        "标题字号、上下间距在 Gmail 和收件客户端中可能被重新设置。",
      ),
    );
  }
  if (doc.querySelector("li ul, li ol")) {
    add(
      finding(
        "nested-list",
        "low",
        "嵌套列表缩进可能变化",
        "多级列表的项目符号和缩进在不同客户端中可能不一致。",
      ),
    );
  }
  if (doc.querySelector("blockquote")) {
    add(
      finding(
        "blockquote",
        "low",
        "引用样式可能变化",
        "引用线、缩进和文字颜色可能被 Gmail 或收件客户端调整。",
      ),
    );
  }
  if (hasRepeatedWhitespace(doc)) {
    add(
      finding(
        "repeated-whitespace",
        "low",
        "空白对齐不稳定",
        "连续空格和不换行空格可能被合并，不能可靠保持视觉对齐。",
      ),
    );
  }
  if (doc.querySelectorAll("span[style]").length >= 8) {
    add(
      finding(
        "many-styled-spans",
        "low",
        "包含大量局部样式",
        "字体、字号或颜色可能被客户端简化，造成局部外观不一致。",
      ),
    );
  }

  const recommendation = findings.some(({ severity }) => severity === "high")
    ? "fix"
    : findings.length > 0
      ? "review"
      : "none";

  return {
    isRichText: true,
    htmlLength: normalizedHtml.length,
    findings,
    recommendation,
  };
}
