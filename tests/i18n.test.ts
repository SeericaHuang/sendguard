import { installSendGuard, HINT_DELAY_MS } from "../src/gmail";
import { detectLocale } from "../src/i18n";

function setNavigatorLanguage(value: string): void {
  Object.defineProperty(window.navigator, "language", { value, configurable: true });
}

describe("detectLocale", () => {
  afterEach(() => {
    document.documentElement.lang = "";
    setNavigatorLanguage("en-US");
  });

  it("优先看 Gmail 页面声明的语言", () => {
    setNavigatorLanguage("en-US");
    document.documentElement.lang = "zh-CN";
    expect(detectLocale(document)).toBe("zh");

    setNavigatorLanguage("zh-CN");
    document.documentElement.lang = "en";
    expect(detectLocale(document)).toBe("en");
  });

  it("繁体中文也显示中文，其他语言一律英文", () => {
    document.documentElement.lang = "zh-TW";
    expect(detectLocale(document)).toBe("zh");
    document.documentElement.lang = "ja";
    expect(detectLocale(document)).toBe("en");
  });

  it("页面没声明语言时看浏览器语言", () => {
    document.documentElement.lang = "";
    setNavigatorLanguage("zh-HK");
    expect(detectLocale(document)).toBe("zh");
    setNavigatorLanguage("fr-FR");
    expect(detectLocale(document)).toBe("en");
  });
});

describe("英文界面", () => {
  let uninstall: (() => void) | undefined;

  beforeEach(() => {
    document.documentElement.lang = "en";
    uninstall = installSendGuard(document);
  });

  afterEach(() => {
    uninstall?.();
    document.body.replaceChildren();
    document.documentElement.lang = "";
    vi.useRealTimers();
  });

  function createCompose(bodyHtml: string, subject = ""): { editor: HTMLElement; send: HTMLElement } {
    const root = document.createElement("div");
    root.setAttribute("role", "dialog");
    const subjectBox = document.createElement("input");
    subjectBox.name = "subjectbox";
    subjectBox.value = subject;
    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");
    editor.setAttribute("role", "textbox");
    editor.innerHTML = bodyHtml;
    const send = document.createElement("div");
    send.setAttribute("role", "button");
    send.setAttribute("data-tooltip", "Send ‪(⌘Enter)‬");
    root.append(subjectBox, editor, send);
    document.body.append(root);
    return { editor, send };
  }

  it("发送确认框显示英文", () => {
    const { send } = createCompose("<div>Hi [Name],</div>", "Re: [Company Name]");
    for (const type of ["mousedown", "mouseup", "click"]) {
      send.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, composed: true, button: 0 }));
    }
    const text = document.querySelector<HTMLElement>("[data-sendguard-panel]")?.shadowRoot?.textContent ?? "";
    expect(text).toContain("This email hasn't been sent yet");
    expect(text).toContain("Found 2 possible issues before sending");
    expect(text).toContain("Subject: Unfilled placeholder");
    expect(text).toContain("Go back and edit");
    expect(text).toContain("Send anyway");
    expect(text).not.toMatch(/[一-龥]/);
  });

  it("写信中的小标签显示英文，单复数正确", () => {
    vi.useFakeTimers();
    const { editor } = createCompose("<div>Please find attached the report.</div>");
    editor.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    vi.advanceTimersByTime(HINT_DELAY_MS);
    const shadow = document.querySelector<HTMLElement>("[data-sendguard-hint]")?.shadowRoot;
    expect(shadow?.querySelector(".pill")?.textContent).toBe("1 possible issue");
    expect(shadow?.textContent).toContain("Mentions an attachment or screenshot, but none is added");
    expect(shadow?.textContent).toContain("Attachment");
  });
});
