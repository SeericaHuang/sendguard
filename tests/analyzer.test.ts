import { analyzePaste } from "../src/analyzer";

describe("analyzePaste", () => {
  it("识别纯文本", () => {
    expect(analyzePaste({ html: "", text: "hello" })).toEqual({
      isRichText: false,
      htmlLength: 0,
      findings: [],
      recommendation: "none",
    });
  });

  it("允许常见的安全富文本", () => {
    const result = analyzePaste({
      html: "<p>Hello <strong>world</strong>，<a href='https://example.com'>link</a></p><ul><li>one</li></ul>",
      text: "Hello world",
    });
    expect(result.isRichText).toBe(true);
    expect(result.findings).toEqual([]);
    expect(result.recommendation).toBe("none");
  });

  it("发现代码块和标题间距风险", () => {
    const result = analyzePaste({ html: "<h2>标题</h2><pre><code>long line</code></pre>", text: "" });
    expect(result.findings.map(({ code }) => code)).toEqual(
      expect.arrayContaining(["code-block", "heading-spacing"]),
    );
    expect(result.recommendation).toBe("review");
  });

  it("发现固定宽度与复杂表格", () => {
    const cells = Array.from({ length: 12 }, (_, index) => `<td>${index}</td>`).join("");
    const result = analyzePaste({
      html: `<table width="800"><tr>${cells}</tr></table>`,
      text: "",
    });
    expect(result.findings.map(({ code }) => code)).toEqual(
      expect.arrayContaining(["fixed-width", "complex-table"]),
    );
  });

  it("把 Grid 和内嵌图片列为高风险", () => {
    const result = analyzePaste({
      html: '<div style="display:grid"><img src="data:image/png;base64,abc"></div>',
      text: "",
    });
    expect(result.findings.map(({ code }) => code)).toEqual(
      expect.arrayContaining(["fragile-css", "embedded-image"]),
    );
    expect(result.recommendation).toBe("fix");
  });

  it("发现危险标签且每类问题只报告一次", () => {
    const result = analyzePaste({
      html: "<form><input><input></form><script>bad()</script>",
      text: "",
    });
    expect(result.findings.filter(({ code }) => code === "unsafe-elements")).toHaveLength(1);
    expect(result.recommendation).toBe("fix");
  });

  it("发现网页选择器依赖、嵌套列表和引用", () => {
    const result = analyzePaste({
      html: '<div class="answer"><blockquote><ul><li>A<ol><li>B</li></ol></li></ul></blockquote></div>',
      text: "",
    });
    expect(result.findings.map(({ code }) => code)).toEqual(
      expect.arrayContaining(["selector-dependent", "nested-list", "blockquote"]),
    );
  });

  it("发现远程图片、连续空白和大量样式 span", () => {
    const spans = Array.from({ length: 8 }, () => '<span style="color:red">x</span>').join("");
    const result = analyzePaste({
      html: `<p>A&nbsp;&nbsp;B</p><img src="https://example.com/a.png">${spans}`,
      text: "",
    });
    expect(result.findings.map(({ code }) => code)).toEqual(
      expect.arrayContaining(["remote-image", "repeated-whitespace", "many-styled-spans"]),
    );
  });
});
