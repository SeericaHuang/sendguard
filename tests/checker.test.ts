import { checkDraft } from "../src/checker";

function codes(subject: string, body: string): string[] {
  return checkDraft({ subject, body }).map(({ code }) => code);
}

describe("checkDraft", () => {
  it("干净的邮件不报任何问题", () => {
    const body = [
      "Hi Tom,",
      "",
      "Here's how to do it (screenshots attached for reference):",
      "1. Log in to your Marketing Cloud account.",
      "2. Let me know if you'd like to meet on Friday.",
      "",
      "如有问题请随时告诉我，如需调整时间也请告知。",
      "Thanks,",
      "Erica",
    ].join("\n");
    expect(checkDraft({ subject: "[SendGuard 实测] 周报 [1]", body })).toEqual([]);
  });

  it("识别方括号、花括号和尖括号占位符", () => {
    expect(codes("", "Hi [Name],")).toContain("bracket-placeholder");
    expect(codes("", "Dear [Recipient's Name],")).toContain("bracket-placeholder");
    expect(codes("", "您好 {{first_name}}，")).toContain("curly-placeholder");
    expect(codes("", "Hello <FIRST_NAME>,")).toContain("bracket-placeholder");
    expect(codes("", "尊敬的【客户姓名】：")).toContain("bracket-placeholder");
    expect(codes("关于 [Company Name] 的合作", "正文")).toContain("bracket-placeholder");
  });

  it("不把正常的括号内容当占位符", () => {
    expect(codes("【重要】周五停机通知", "详见附件 [1] 和 [注]。")).toEqual([]);
    expect(codes("", "参考 [官方文档](https://example.com/docs)。")).not.toContain("bracket-placeholder");
  });

  it("识别没填写的提示语和占位文字", () => {
    expect(codes("", "会议时间：（此处填写时间）")).toContain("fill-in-note");
    expect(codes("", "Our price is (insert price here).")).toContain("fill-in-note");
    expect(codes("", "感谢 XX 公司的支持")).toContain("stand-in-text");
    expect(codes("", "联系人：某某")).toContain("stand-in-text");
    expect(codes("", "签字：______")).toContain("stand-in-text");
    expect(codes("", "We use XXL shirts and the Xbox.")).not.toContain("stand-in-text");
  });

  it("识别没渲染的 Markdown 符号", () => {
    const body = [
      "## 本周进展",
      "**核心功能**已完成。",
      "| 模块 | 负责人 |",
      "| --- | --- |",
      "```python",
      "print(1)",
      "```",
      "详见 [文档](https://example.com/a)。",
    ].join("\n");
    expect(codes("", body)).toEqual(
      expect.arrayContaining(["md-heading", "md-bold", "md-fence", "md-table", "md-link"]),
    );
  });

  it("不把普通的星号、井号和竖线当 Markdown", () => {
    const body = ["价格 5 * 3 = 15，评分 4.5*", "工单 #1234 已处理", "A | B 两个方案", "-----"].join("\n");
    expect(codes("", body)).toEqual([]);
  });

  it("识别 AI 的开场白、追问和自称", () => {
    const english = [
      "Sure, here's a draft email you can send:",
      "",
      "Hi Tom, the report is ready.",
      "",
      "Would you like me to make it shorter?",
    ].join("\n");
    expect(codes("", english)).toEqual(expect.arrayContaining(["ai-opening", "ai-closing"]));

    const chinese = ["好的，以下是为您起草的邮件：", "", "王总您好，报告已完成。", "", "需要我再调整一下语气吗？"].join(
      "\n",
    );
    expect(codes("", chinese)).toEqual(expect.arrayContaining(["ai-opening", "ai-closing"]));

    expect(codes("", "As an AI language model, I cannot access your calendar.")).toContain(
      "ai-self-reference",
    );
  });

  it("AI 开场白只看开头几行，追问只看结尾几行", () => {
    const body = [
      "Hi Tom,",
      "Line 2",
      "Line 3",
      "Line 4, by the way here's a draft of the email we discussed.",
      "Would you like me to change the plan?",
      "Line 6",
      "Line 7",
      "Thanks",
    ].join("\n");
    expect(codes("", body)).toEqual([]);
  });

  it("每条发现都带上命中的原文和位置", () => {
    const [finding] = checkDraft({ subject: "", body: "Hi [Name], welcome." });
    expect(finding).toMatchObject({ kind: "placeholder", excerpt: "[Name]", where: "body" });
  });

  describe("附件检查", () => {
    const missing = (body: string, subject = "", attachments = 0) =>
      checkDraft({ subject, body, attachments }).some(({ code }) => code === "missing-attachment");

    it("英文里说了附件或截图却没放", () => {
      expect(missing("Here's how to do it (screenshots attached for reference):")).toBe(true);
      expect(missing("Please find attached the report.")).toBe(true);
      expect(missing("I've attached the latest deck.")).toBe(true);
      expect(missing("Attached is the invoice for October.")).toBe(true);
      expect(missing("See attached for details.")).toBe(true);
      expect(missing("The contract is enclosed.")).toBe(true);
    });

    it("中文里说了附件或截图却没放", () => {
      expect(missing("方案见附件，请查收。")).toBe(true);
      expect(missing("附件是本周的周报。")).toBe(true);
      expect(missing("附上报价单，供参考。")).toBe(true);
      expect(missing("操作步骤截图如下：")).toBe(true);
      expect(missing("具体位置见下图。")).toBe(true);
      expect(missing("我附了几张截图。")).toBe(true);
    });

    it("主题里提到附件也算", () => {
      expect(missing("您好", "报价单见附件")).toBe(true);
    });

    it("已经放了附件或图片就不提示", () => {
      expect(missing("方案见附件，请查收。", "", 1)).toBe(false);
      expect(missing("Screenshots attached for reference.", "", 2)).toBe(false);
    });

    it("无法判断附件数量时跳过", () => {
      expect(
        checkDraft({ subject: "", body: "方案见附件。" }).some(({ code }) => code === "missing-attachment"),
      ).toBe(false);
    });

    it("泛泛提到或否定的说法不提示", () => {
      expect(missing("上次的附件你看了吗？")).toBe(false);
      expect(missing("附件太大发不出去，我改用网盘。")).toBe(false);
      expect(missing("这次没有附件，内容都在正文里。")).toBe(false);
      expect(missing("不用附截图了。")).toBe(false);
      expect(missing("No attachment needed for this one.")).toBe(false);
      expect(missing("The team is very attached to this idea.")).toBe(false);
      expect(missing("How do I add an attachment in Gmail?")).toBe(false);
    });

    it("命中时带上原文", () => {
      const finding = checkDraft({ subject: "", body: "Hi Tom,\nPlease find attached the report.", attachments: 0 }).find(
        ({ code }) => code === "missing-attachment",
      );
      expect(finding).toMatchObject({ kind: "attachment", where: "body", excerpt: "Please find attached the report." });
    });
  });
});
