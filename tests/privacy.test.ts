import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("privacy boundaries", () => {
  it("清单不申请权限、后台或外部页面访问", () => {
    const manifest = JSON.parse(readFileSync(resolve("manifest.json"), "utf8")) as Record<string, unknown>;
    expect(manifest.permissions).toBeUndefined();
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.background).toBeUndefined();
    expect(manifest.content_scripts).toEqual([
      expect.objectContaining({ matches: ["https://mail.google.com/*"] }),
    ]);
  });

  it("运行时代码不包含联网和持久化调用", () => {
    const sourceFiles = ["src/content.ts", "src/gmail.ts", "src/checker.ts", "src/panel.ts", "src/i18n.ts"];
    const source = sourceFiles.map((file) => readFileSync(resolve(file), "utf8")).join("\n");
    expect(source).not.toMatch(/\bfetch\s*\(/);
    expect(source).not.toMatch(/\bXMLHttpRequest\b/);
    expect(source).not.toMatch(/\bchrome\.storage\b/);
    expect(source).not.toMatch(/\blocalStorage\b|\bsessionStorage\b/);
    expect(source).not.toMatch(/\bconsole\.(?:log|info|debug)\b/);
  });
});
