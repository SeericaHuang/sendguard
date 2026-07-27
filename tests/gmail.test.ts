import { installPasteGuard } from "../src/gmail";

function paste(target: Element, html: string, text = ""): ClipboardEvent {
  const event = new Event("paste", { bubbles: true, cancelable: true, composed: true }) as ClipboardEvent;
  Object.defineProperty(event, "clipboardData", {
    value: {
      getData: (type: string) => (type === "text/html" ? html : text),
    },
  });
  target.dispatchEvent(event);
  return event;
}

function createEditor(): HTMLElement {
  const editor = document.createElement("div");
  editor.setAttribute("contenteditable", "true");
  editor.setAttribute("role", "textbox");
  document.body.append(editor);
  return editor;
}

describe("Gmail paste integration", () => {
  let uninstall: (() => void) | undefined;

  afterEach(() => {
    uninstall?.();
    uninstall = undefined;
    document.body.replaceChildren();
    vi.useRealTimers();
  });

  it("只响应正文编辑器，且不阻止默认粘贴", () => {
    uninstall = installPasteGuard(document);
    const search = document.createElement("input");
    document.body.append(search);
    paste(search, "<pre>code</pre>");
    expect(document.querySelectorAll("[data-sendguard-panel]")).toHaveLength(0);

    const editor = createEditor();
    const event = paste(editor, "<pre>code</pre>");
    expect(event.defaultPrevented).toBe(false);
    expect(document.querySelectorAll("[data-sendguard-panel]")).toHaveLength(1);
  });

  it("在 Shadow DOM 展示富文本风险并可关闭", () => {
    uninstall = installPasteGuard(document);
    const editor = createEditor();
    paste(editor, '<div style="display:grid">content</div>');

    const host = document.querySelector<HTMLElement>("[data-sendguard-panel]")!;
    expect(host.shadowRoot?.textContent).toContain("已识别富文本");
    expect(host.shadowRoot?.textContent).toContain("建议修复");
    expect(host.shadowRoot?.textContent).toContain("使用了高风险 CSS");

    host.shadowRoot?.querySelector<HTMLButtonElement>(".close")?.click();
    expect(document.querySelector("[data-sendguard-panel]")).toBeNull();
  });

  it("为多个草稿隔离提示状态", () => {
    uninstall = installPasteGuard(document);
    const first = createEditor();
    const second = createEditor();
    paste(first, "<pre>one</pre>");
    paste(second, "<blockquote>two</blockquote>");
    expect(document.querySelectorAll("[data-sendguard-panel]")).toHaveLength(2);

    first.textContent = "";
    first.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    expect(document.querySelectorAll("[data-sendguard-panel]")).toHaveLength(1);
  });

  it("安全结果在三秒后自动关闭", () => {
    vi.useFakeTimers();
    uninstall = installPasteGuard(document);
    const editor = createEditor();
    paste(editor, "<p>safe</p>");
    expect(document.querySelector("[data-sendguard-panel]")).not.toBeNull();
    vi.advanceTimersByTime(3000);
    expect(document.querySelector("[data-sendguard-panel]")).toBeNull();
  });

  it("草稿从 DOM 移除后清理提示", async () => {
    uninstall = installPasteGuard(document);
    const editor = createEditor();
    paste(editor, "<pre>code</pre>");
    editor.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.querySelector("[data-sendguard-panel]")).toBeNull();
  });
});
