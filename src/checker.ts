export type FindingKind = "placeholder" | "markdown" | "ai-residue";

export interface Finding {
  kind: FindingKind;
  code: string;
  title: string;
  /** 命中的原文片段，供用户在正文里定位。 */
  excerpt: string;
  where: "subject" | "body";
}

export interface DraftInput {
  subject: string;
  /** 用户本次撰写的正文文字，不含引用的历史邮件和签名。 */
  body: string;
}

const EXCERPT_LIMIT = 60;

/** 出现在括号里时，基本可以确定是没替换的占位内容。 */
const PLACEHOLDER_WORDS =
  /(?:\b(?:your|insert|enter|recipient|client|customer|company|name|date|time|title|position|role|topic|link|url|number|amount|address|phone|email|signature|placeholder)\b|姓名|名字|称呼|公司|日期|时间|职位|岗位|链接|金额|地址|电话|邮箱|收件人|客户|对方|你的|您的|填写|插入|待填|待补充|占位)/i;

interface LineRule {
  kind: FindingKind;
  code: string;
  title: string;
  /** 返回命中的片段；没命中返回 null。 */
  match(line: string): string | null;
}

function firstMatch(line: string, pattern: RegExp): string | null {
  return pattern.exec(line)?.[0] ?? null;
}

function bracketPlaceholder(line: string, pattern: RegExp): string | null {
  for (const match of line.matchAll(pattern)) {
    const inner = match[1] ?? "";
    const next = line[(match.index ?? 0) + match[0].length];
    // [文字](链接) 是 Markdown 链接，交给 Markdown 规则。
    if (next === "(") continue;
    if (PLACEHOLDER_WORDS.test(inner) || /^[A-Z][A-Z_ ]{2,}$/.test(inner.trim())) return match[0];
  }
  return null;
}

const PLACEHOLDER_RULES: LineRule[] = [
  {
    kind: "placeholder",
    code: "curly-placeholder",
    title: "有没替换的占位符",
    match: (line) => firstMatch(line, /\{\{\s*[^{}\n]{1,40}?\s*\}\}/),
  },
  {
    kind: "placeholder",
    code: "bracket-placeholder",
    title: "有没替换的占位符",
    match: (line) =>
      bracketPlaceholder(line, /\[([^[\]\n]{1,40})\]/g) ??
      bracketPlaceholder(line, /【([^【】\n]{1,20})】/g) ??
      firstMatch(line, /<[A-Z][A-Z_ ]{2,30}>/),
  },
  {
    kind: "placeholder",
    code: "fill-in-note",
    title: "有没填写的提示语",
    match: (line) =>
      firstMatch(line, /[（(](?:此处|这里|请)(?:填写|插入|补充|输入)[^）)\n]{0,20}[）)]/) ??
      firstMatch(line, /\((?:insert|add|enter|fill in)\b[^)\n]{0,40}\)/i),
  },
  {
    kind: "placeholder",
    code: "stand-in-text",
    title: "有占位用的文字",
    match: (line) =>
      firstMatch(line, /(?<![A-Za-z0-9])[Xx]{2,}(?![A-Za-z0-9])/) ??
      firstMatch(line, /某某/) ??
      firstMatch(line, /_{4,}/),
  },
];

const MARKDOWN_RULES: LineRule[] = [
  {
    kind: "markdown",
    code: "md-heading",
    title: "有没渲染的 Markdown 标题符号",
    match: (line) => firstMatch(line, /^\s{0,3}#{1,6}\s+\S.*/),
  },
  {
    kind: "markdown",
    code: "md-bold",
    title: "有没渲染的 Markdown 加粗符号",
    match: (line) => firstMatch(line, /\*\*[^*\s][^*\n]*\*\*/),
  },
  {
    kind: "markdown",
    code: "md-fence",
    title: "有没渲染的 Markdown 代码围栏",
    match: (line) => firstMatch(line, /^\s*```.*/),
  },
  {
    kind: "markdown",
    code: "md-table",
    title: "有没渲染的 Markdown 表格",
    match: (line) => firstMatch(line, /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/),
  },
  {
    kind: "markdown",
    code: "md-link",
    title: "有没渲染的 Markdown 链接",
    match: (line) => firstMatch(line, /\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)/),
  },
];

/** 只在正文开头几行找：AI 交付内容前的开场白。 */
const AI_HEAD_PATTERNS = [
  /\bhere(?:'s|’s| is)\s+(?:a|an|the|your)\b[^.\n]{0,40}\b(?:draft|email|e-mail|version|reply|response|message)\b/i,
  /^(?:sure|certainly|of course|absolutely)[,!.]\s*here\b/i,
  /以下是[^。\n]{0,20}(?:邮件|回复|草稿|版本|初稿)/,
  /这是(?:一份|一封|为您|为你)[^。\n]{0,15}(?:邮件|回复|草稿|初稿)/,
];

/** 只在正文结尾几行找：AI 交付内容后的追问。 */
const AI_TAIL_PATTERNS = [
  /\blet me know if you(?:'d|’d| would) like\s+(?:me to|any (?:changes|adjustments|edits)|a (?:shorter|longer|more|different))/i,
  /\bwould you like me to\s+(?:adjust|make|shorten|rewrite|change|tailor|translate|revise)/i,
  /\bfeel free to\s+(?:adjust|modify|customize|customise|tweak|edit)\b/i,
  /(?:需要|要不要|是否需要)我(?:再|帮你|帮您|为你|为您)?[^。\n]{0,12}(?:调整|修改|润色|精简|改写|翻译|语气)/,
  /可以根据[^。\n]{0,10}(?:实际情况|需要|具体情况)[^。\n]{0,6}(?:调整|修改)/,
];

/** 出现在任何位置都算。 */
const AI_ANYWHERE_PATTERNS = [
  /\bas an AI(?: language model| assistant)?\b/i,
  /作为(?:一个|一名)?\s*(?:AI|人工智能)(?:助手|语言模型|模型)?/,
];

const AI_EDGE_LINES = 3;

function clip(text: string): string {
  const trimmed = text.trim().replace(/\s+/g, " ");
  return trimmed.length > EXCERPT_LIMIT ? `${trimmed.slice(0, EXCERPT_LIMIT)}…` : trimmed;
}

function runLineRules(
  lines: string[],
  rules: LineRule[],
  where: Finding["where"],
  findings: Finding[],
): void {
  for (const rule of rules) {
    for (const line of lines) {
      const hit = rule.match(line);
      if (hit === null) continue;
      findings.push({ kind: rule.kind, code: rule.code, title: rule.title, excerpt: clip(hit), where });
      break;
    }
  }
}

function findAiResidue(lines: string[], findings: Finding[]): void {
  const nonEmpty = lines.filter((line) => line.trim().length > 0);
  const push = (code: string, title: string, line: string) =>
    findings.push({ kind: "ai-residue", code, title, excerpt: clip(line), where: "body" });

  const head = nonEmpty.slice(0, AI_EDGE_LINES);
  const headHit = head.find((line) => AI_HEAD_PATTERNS.some((pattern) => pattern.test(line.trim())));
  if (headHit) push("ai-opening", "开头像是 AI 的开场白", headHit);

  const tail = nonEmpty.slice(-AI_EDGE_LINES);
  const tailHit = tail.find((line) => AI_TAIL_PATTERNS.some((pattern) => pattern.test(line)));
  if (tailHit) push("ai-closing", "结尾像是 AI 的追问", tailHit);

  const selfHit = nonEmpty.find((line) => AI_ANYWHERE_PATTERNS.some((pattern) => pattern.test(line)));
  if (selfHit) push("ai-self-reference", "正文里有 AI 的自称", selfHit);
}

/**
 * 检查一封待发送的邮件里常见的疏忽：没替换的占位符、没渲染的 Markdown 符号、AI 对话的头尾残留。
 * 每类规则最多报一条，并带上第一处命中的原文。
 */
export function checkDraft({ subject, body }: DraftInput): Finding[] {
  const findings: Finding[] = [];
  const subjectLines = subject.trim() ? [subject] : [];
  const bodyLines = body.split(/\r?\n/);

  runLineRules(subjectLines, PLACEHOLDER_RULES, "subject", findings);
  runLineRules(bodyLines, PLACEHOLDER_RULES, "body", findings);
  runLineRules(bodyLines, MARKDOWN_RULES, "body", findings);
  findAiResidue(bodyLines, findings);

  // 同一个片段被两条占位符规则同时命中时只留一条。
  const seen = new Set<string>();
  return findings.filter((item) => {
    const key = `${item.where}|${item.kind}|${item.excerpt}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
