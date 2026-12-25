import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: () => Promise.resolve() }));
import { Markdown } from "../components/Markdown";

const html = (t: string) => renderToString(<Markdown text={t} />);

describe("Markdown", () => {
  it("renders bold, italic, code", () => {
    const h = html("**kalın** ve *italik* `kod`");
    expect(h).toContain("<strong>kalın</strong>");
    expect(h).toContain("<em>italik</em>");
    expect(h).toContain("kod</code>");
  });
  it("terminates on nested inline formatting (regression: shared lastIndex loop)", () => {
    expect(html("**kalın *italik* kalın**")).toContain("<strong>");
  });
  it("renders lists with their own numbers", () => {
    const h = html("- a\n- b\n1. x\n2. y");
    expect(h).toContain("1.");
    expect(h).toContain("2.");
    expect(h).not.toContain("4.");
  });
  it("renders tables and fenced code", () => {
    const h = html("| A | B |\n|---|---|\n| 1 | 2 |\n\n```js\nlet x = 1;\n```");
    expect(h).toContain("<table>");
    expect(h).toContain("let x = 1;");
  });
  it("never emits raw HTML from the text", () => {
    expect(html("<img src=x onerror=alert(1)>")).not.toContain("<img");
  });
  it("keeps Turkish characters", () => {
    expect(html("çalışıyor ğüşiöı")).toContain("çalışıyor ğüşiöı");
  });
  it("survives odd input", () => {
    expect(() => html("- \n1. \n> \n#\n|a|\n```\nunclosed")).not.toThrow();
  });
});
