import { extractDraftText, findCompose, HINT_DELAY_MS, installSendGuard, isSendButton } from "../src/gmail";

// 这个文件里的断言按中文界面写；英文界面在 i18n.test.ts 里单独覆盖。
beforeEach(() => {
  document.documentElement.lang = "zh-CN";
});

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

  it("说了附件却没放时拦下发送，放了附件就直接发出", () => {
    const missing = createCompose("<div>Please find attached the report.</div>");
    mouseClick(missing.send);
    expect(missing.sent()).toBe(0);
    expect(panel()?.textContent).toContain("提到了附件或截图");
    panel()?.querySelector<HTMLButtonElement>(".review")?.click();

    const chip = document.createElement("div");
    chip.className = "dL";
    missing.root.append(chip);
    mouseClick(missing.send);
    expect(missing.sent()).toBe(1);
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

function hintHost(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-sendguard-hint]");
}

function edit(target: Element, type: "input" | "paste" = "input"): void {
  target.dispatchEvent(new Event(type, { bubbles: true, composed: true }));
}

describe("写信过程中的提示", () => {
  let uninstall: (() => void) | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    uninstall = installSendGuard(document);
  });

  afterEach(() => {
    uninstall?.();
    uninstall = undefined;
    document.body.replaceChildren();
    vi.useRealTimers();
  });

  it("停止输入片刻后出现小标签，不需要点发送", () => {
    const compose = createCompose("<div>Hi [Name],</div>");
    edit(compose.editor);
    expect(hintHost()).toBeNull();
    vi.advanceTimersByTime(HINT_DELAY_MS);
    expect(hintHost()?.shadowRoot?.querySelector(".pill")?.textContent).toContain("1 处可能的疏忽");
    expect(compose.sent()).toBe(0);
  });

  it("连续输入时只在停下来后检查一次", () => {
    const compose = createCompose("<div>Hi [Name],</div>");
    edit(compose.editor);
    vi.advanceTimersByTime(HINT_DELAY_MS - 100);
    edit(compose.editor);
    vi.advanceTimersByTime(HINT_DELAY_MS - 100);
    expect(hintHost()).toBeNull();
    vi.advanceTimersByTime(100);
    expect(hintHost()).not.toBeNull();
  });

  it("粘贴和修改主题同样会触发检查", () => {
    const pasted = createCompose("<div>## 标题</div>");
    edit(pasted.editor, "paste");
    vi.advanceTimersByTime(HINT_DELAY_MS);
    expect(hintHost()).not.toBeNull();
    document.body.replaceChildren();

    const subject = createCompose("<div>正文</div>", "关于 [Company Name]");
    edit(subject.subject);
    vi.advanceTimersByTime(HINT_DELAY_MS);
    expect(hintHost()?.shadowRoot?.textContent).toContain("主题：");
  });

  it("改好之后小标签自动消失", () => {
    const compose = createCompose("<div>Hi [Name],</div>");
    edit(compose.editor);
    vi.advanceTimersByTime(HINT_DELAY_MS);
    expect(hintHost()).not.toBeNull();
    compose.editor.innerHTML = "<div>Hi Tom,</div>";
    edit(compose.editor);
    vi.advanceTimersByTime(HINT_DELAY_MS);
    expect(hintHost()).toBeNull();
  });

  it("点开小标签展开明细，再点收起", () => {
    const compose = createCompose("<div>Hi [Name],</div><div>**重点**</div>");
    edit(compose.editor);
    vi.advanceTimersByTime(HINT_DELAY_MS);
    const shadow = hintHost()!.shadowRoot!;
    const pill = shadow.querySelector<HTMLButtonElement>(".pill")!;
    expect(shadow.querySelector(".hint")?.classList.contains("open")).toBe(false);
    pill.click();
    expect(shadow.querySelector(".hint")?.classList.contains("open")).toBe(true);
    expect(shadow.textContent).toContain("[Name]");
    expect(shadow.textContent).toContain("**重点**");
    pill.click();
    expect(shadow.querySelector(".hint")?.classList.contains("open")).toBe(false);
  });

  it("发送确认框出现时小标签让位，返回修改后恢复", () => {
    const compose = createCompose("<div>Hi [Name],</div>");
    edit(compose.editor);
    vi.advanceTimersByTime(HINT_DELAY_MS);
    mouseClick(compose.send);
    expect(panel()).not.toBeNull();
    expect(hintHost()?.style.visibility).toBe("hidden");
    panel()?.querySelector<HTMLButtonElement>(".review")?.click();
    expect(hintHost()?.style.visibility).toBe("visible");
  });

  it("仍然发送后小标签一起清理", () => {
    const compose = createCompose("<div>Hi [Name],</div>");
    edit(compose.editor);
    vi.advanceTimersByTime(HINT_DELAY_MS);
    mouseClick(compose.send);
    panel()?.querySelector<HTMLButtonElement>(".send-anyway")?.click();
    expect(compose.sent()).toBe(1);
    expect(hintHost()).toBeNull();
  });

  it("说了附件却没放时提示，放上附件后自动消失", async () => {
    const compose = createCompose("<div>方案见附件，请查收。</div>");
    edit(compose.editor);
    vi.advanceTimersByTime(HINT_DELAY_MS);
    expect(hintHost()?.shadowRoot?.textContent).toContain("提到了附件或截图，但还没有添加");

    // 模拟 Gmail 上传完成后生成的隐藏字段和文件卡片。
    const attach = document.createElement("input");
    attach.type = "hidden";
    attach.name = "attach";
    const chip = document.createElement("div");
    chip.className = "dL";
    compose.root.append(attach, chip);
    await Promise.resolve();
    vi.advanceTimersByTime(300);
    expect(hintHost()).toBeNull();
  });

  it("正文里贴了截图也算放了附件", () => {
    const compose = createCompose('<div>Screenshots attached for reference:</div><div><img src="blob:x"></div>');
    edit(compose.editor);
    vi.advanceTimersByTime(HINT_DELAY_MS);
    expect(hintHost()).toBeNull();
  });

  it("干净的邮件不出现小标签", () => {
    const compose = createCompose("<div>Hi Tom, 报告已完成。</div>");
    edit(compose.editor);
    vi.advanceTimersByTime(HINT_DELAY_MS);
    expect(hintHost()).toBeNull();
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

  it("统计附件时不算引用和签名里的图片", () => {
    const compose = createCompose(
      '<div>正文</div><div class="gmail_quote"><img src="a.png"></div><div class="gmail_signature"><img src="logo.png"></div>',
    );
    expect(findCompose(compose.editor)?.attachments).toBe(0);
    compose.editor.insertAdjacentHTML("beforeend", '<a href="https://drive.google.com/file/d/1">方案</a>');
    expect(findCompose(compose.editor)?.attachments).toBe(1);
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
