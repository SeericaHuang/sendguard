import { extractDraftText, findCompose, installSendGuard, isSendButton } from "../src/gmail";

interface FakeCompose {
  root: HTMLElement;
  editor: HTMLElement;
  subject: HTMLInputElement;
  send: HTMLElement;
  /** Gmail 自己的发送处理被触发的次数。 */
  sent: () => number;
}

function createCompose(bodyHtml: string, subjectText = ""): FakeCompose {
  const root = document.createElement("div");
  root.setAttribute("role", "dialog");
  const subject = document.createElement("input");
  subject.name = "subjectbox";
  subject.value = subjectText;
  const editor = document.createElement("div");
  editor.setAttribute("contenteditable", "true");
  editor.setAttribute("role", "textbox");
  editor.innerHTML = bodyHtml;
  const toolbar = document.createElement("div");
  const send = document.createElement("div");
  send.setAttribute("role", "button");
  send.setAttribute("data-tooltip", "发送 (⌘Enter)");
  send.textContent = "发送";
  const format = document.createElement("div");
  format.setAttribute("role", "button");
  format.setAttribute("data-tooltip", "格式选项");
  toolbar.append(send, format);
  // 和真实 Gmail 一样：主题在另一个分支里，不在“正文 + 发送按钮”的最小容器内。
  const header = document.createElement("div");
  header.append(subject);
  const main = document.createElement("div");
  main.append(editor, toolbar);
  root.append(header, main);
  document.body.append(root);

  let count = 0;
  // 模拟 Gmail：按钮在 mouseup 时触发发送，快捷键在编辑器的 keydown 上触发。
  send.addEventListener("mouseup", () => (count += 1));
  editor.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) count += 1;
  });
  return { root, editor, subject, send, sent: () => count };
}

function mouseClick(target: Element): void {
  for (const type of ["mousedown", "mouseup", "click"]) {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, button: 0 }));
  }
}

function panel(): ShadowRoot | null {
  return document.querySelector<HTMLElement>("[data-sendguard-panel]")?.shadowRoot ?? null;
}

describe("Gmail send guard", () => {
  let uninstall: (() => void) | undefined;

  beforeEach(() => {
    uninstall = installSendGuard(document);
  });

  afterEach(() => {
    uninstall?.();
    uninstall = undefined;
    document.body.replaceChildren();
  });

  it("干净的邮件照常发送，不出现任何提示", () => {
    const compose = createCompose("<div>Hi Tom,</div><div>报告已完成。</div>", "周报");
    mouseClick(compose.send);
    expect(compose.sent()).toBe(1);
    expect(panel()).toBeNull();
  });

  it("有占位符时拦下发送并列出命中的原文", () => {
    const compose = createCompose("<div>Hi [Name],</div><div>**重点**如下</div>");
    mouseClick(compose.send);
    expect(compose.sent()).toBe(0);
    const text = panel()?.textContent ?? "";
    expect(text).toContain("发送前发现 2 处可能的疏忽");
    expect(text).toContain("[Name]");
    expect(text).toContain("**重点**");
  });

  it("选择仍然发送后只发送一次，并关闭提示", () => {
    const compose = createCompose("<div>Hi [Name],</div>");
    mouseClick(compose.send);
    expect(compose.sent()).toBe(0);
    panel()?.querySelector<HTMLButtonElement>(".send-anyway")?.click();
    expect(compose.sent()).toBe(1);
    expect(panel()).toBeNull();
  });

  it("选择返回修改后不发送，改好再点可以正常发出", () => {
    const compose = createCompose("<div>Hi [Name],</div>");
    mouseClick(compose.send);
    panel()?.querySelector<HTMLButtonElement>(".review")?.click();
    expect(compose.sent()).toBe(0);
    expect(panel()).toBeNull();

    compose.editor.innerHTML = "<div>Hi Tom,</div>";
    mouseClick(compose.send);
    expect(compose.sent()).toBe(1);
  });

  it("快捷键发送同样会被拦下", () => {
    const compose = createCompose("<div>以下是为您起草的邮件：</div><div>王总您好</div>");
    compose.editor.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true, cancelable: true, composed: true }),
    );
    expect(compose.sent()).toBe(0);
    expect(panel()?.textContent).toContain("开头像是 AI 的开场白");
  });

  it("检查主题里的占位符", () => {
    const compose = createCompose("<div>正文</div>", "关于 [Company Name] 的合作");
    mouseClick(compose.send);
    expect(compose.sent()).toBe(0);
    expect(panel()?.textContent).toContain("主题：");
  });

  it("不检查引用的历史邮件和签名", () => {
    const compose = createCompose(
      '<div>收到，谢谢。</div><div class="gmail_quote">Hi [Name], **old**</div><div class="gmail_signature">XX 公司</div>',
    );
    mouseClick(compose.send);
    expect(compose.sent()).toBe(1);
    expect(panel()).toBeNull();
  });

  it("不拦截写信窗口里的其他按钮", () => {
    const compose = createCompose("<div>Hi [Name],</div>");
    const format = compose.root.querySelector<HTMLElement>('[data-tooltip="格式选项"]')!;
    let clicked = 0;
    format.addEventListener("mouseup", () => (clicked += 1));
    mouseClick(format);
    expect(clicked).toBe(1);
    expect(panel()).toBeNull();
  });

  it("多个草稿各自检查自己的正文", () => {
    const dirty = createCompose("<div>Hi [Name],</div>");
    const clean = createCompose("<div>Hi Tom,</div>");
    mouseClick(clean.send);
    expect(clean.sent()).toBe(1);
    mouseClick(dirty.send);
    expect(dirty.sent()).toBe(0);
    expect(document.querySelectorAll("[data-sendguard-panel]")).toHaveLength(1);
  });

  it("继续编辑或草稿关闭后清理提示", async () => {
    const compose = createCompose("<div>Hi [Name],</div>");
    mouseClick(compose.send);
    expect(panel()).not.toBeNull();
    compose.editor.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    expect(panel()).toBeNull();

    mouseClick(compose.send);
    expect(panel()).not.toBeNull();
    compose.root.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(panel()).toBeNull();
  });
});

describe("Gmail helpers", () => {
  afterEach(() => document.body.replaceChildren());

  it("按提示里的快捷键或样式类识别发送按钮", () => {
    const byTooltip = document.createElement("div");
    byTooltip.setAttribute("role", "button");
    byTooltip.setAttribute("aria-label", "Send ‪(Ctrl-Enter)‬");
    const byClass = document.createElement("div");
    byClass.setAttribute("role", "button");
    byClass.className = "T-I aoO";
    const other = document.createElement("div");
    other.setAttribute("role", "button");
    other.setAttribute("data-tooltip", "Discard draft");
    expect(isSendButton(byTooltip)).toBe(true);
    expect(isSendButton(byClass)).toBe(true);
    expect(isSendButton(other)).toBe(false);
  });

  it("从编辑器出发能找到同一封草稿的主题和发送按钮", () => {
    const compose = createCompose("<div>正文</div>", "主题 A");
    const found = findCompose(compose.editor);
    expect(found?.editor).toBe(compose.editor);
    expect(found?.subject).toBe("主题 A");
    expect(found?.sendButton).toBe(compose.send);
  });

  it("提取正文时按块换行", () => {
    const compose = createCompose("<div>第一行</div><div>## 标题<br>**粗体**</div><ul><li>一</li><li>二</li></ul>");
    expect(extractDraftText(compose.editor).split("\n").filter(Boolean)).toEqual([
      "第一行",
      "## 标题",
      "**粗体**",
      "一",
      "二",
    ]);
  });
});
