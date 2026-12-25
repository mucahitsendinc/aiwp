// Türkçe sabit metinleri t("...") ile sarar (AST tabanlı). Kullanım: node scripts/i18n-codemod.mjs [--apply]
import ts from "typescript";
import fs from "node:fs";
import path from "node:path";

const apply = process.argv.includes("--apply");
const ALL = process.argv.includes("--all");
const SRC = "src";
const ATTRS = new Set(["title", "placeholder", "aria-label", "alt", "label"]);
const CALLS = new Set(["flash", "fail", "confirm", "alert", "setErr", "setTest", "setSync", "setXlBusy", "setTestBusy"]);
const TR = /[çğıöşüÇĞİÖŞÜ]|\b(ve|bir|için|yok|ile|mesaj\w*|sohbet\w*|ayar\w*|kapat|gönder\w*|ara|yeni|sil\w*|kopyala\w*|yanıtla|tamam|hata|bağl\w*|grup\w*|kişi\w*|dosya|ses|fotoğraf|video|belge|evet|hayır|iptal|kaydet|aç\w*|düzenle|ekle\w*|göster\w*|çık\w*|oku\w*|sabitle|kurulu|kur|dene|bekle\w*|hatırlat\w*|favori\w*|etiket\w*|arşiv\w*|sessiz\w*|çıkart\w*|anket|durum|kanal\w*|zaman\w*)\b/i;
const files = [];
(function walk(d) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) { if (f !== "assets" && f !== "locales") walk(p); } else if (/\.(ts|tsx)$/.test(f) && !/(themes|i18n|vite-env)\.ts$/.test(f)) files.push(p); } })(SRC);

const keys = new Set();
for (const file of files) {
  const text = fs.readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const edits = [];
  const ok = (s) => s.trim().length > 1 && TR.test(s) && !/^https?:|^wa:\/\/|^ai:\/\/|^tts:\/\//.test(s.trim());
  const norm = (s) => s.replace(/\s+/g, " ").trim();
  const wrapStr = (node, s) => { if (!ok(s)) return; keys.add(norm(s)); edits.push([node.getStart(), node.getEnd(), `tx(${JSON.stringify(norm(s))})`, node]); };
  const BAD = (x) => /^\[.+\]$/.test(x.trim()) || /JSON|reply|favorite_|yaz\.$|,\.|button,|^a,/.test(x);
  const skipCtx = (n) => { const p = n.parent; if (!p) return true; if (BAD(n.getText().replace(/^["'`]|["'`]$/g, ""))) return true;
    if (ts.isBinaryExpression(p) && ["===", "!==", "==", "!="].includes(p.operatorToken.getText())) return true;
    if (ts.isJsxAttribute(p) && !ATTRS.has(p.name.getText())) return true;
    if (ts.isCaseClause(p) || ts.isElementAccessExpression(p) || ts.isImportDeclaration(p) || ts.isLiteralTypeNode(p) || ts.isPropertySignature(p)) return true;
    if (ts.isPropertyAssignment(p) && p.name === n) return true;
    if (ts.isCallExpression(p) && ts.isPropertyAccessExpression(p.expression) && ["includes", "startsWith", "endsWith", "indexOf", "test", "match", "replace", "split", "localeCompare", "getItem", "setItem"].includes(p.expression.name.text)) return true;
    return false; };
  const extra = (n) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      const s = n.text; if (!ok(s) || s.length > 110 || /^(Sen |ARAÇ|Araçlar)/.test(s.trim()) || skipCtx(n)) return;
      let a = n.parent; while (a) { if (ts.isCallExpression(a) && a.expression.getText() === "t") return; a = a.parent; }
      keys.add(norm(s)); edits.push([n.getStart(), n.getEnd(), `tx(${JSON.stringify(norm(s))})`]);
    } else if (ts.isTemplateExpression(n)) {
      let a = n.parent; while (a) { if (ts.isCallExpression(a) && a.expression.getText() === "t") return; a = a.parent; }
      const parts = [n.head.text]; const vars = [];
      n.templateSpans.forEach((sp, i) => { parts.push(`{${i}}`, sp.literal.text); vars.push(sp.expression.getText()); });
      const key = parts.join(""); if (!ok(key) || key.length > 110 || /^(Sen |ARAÇ|Araçlar)/.test(key.trim()) || key.includes("\n") || skipCtx(n)) return;
      keys.add(norm(key)); edits.push([n.getStart(), n.getEnd(), `tx(${JSON.stringify(norm(key))}, ${vars.join(", ")})`]);
    }
  };
  (function visit(n) {
    if (ts.isJsxText(n)) {
      const raw = n.getText();
      if (raw.trim() && ok(raw)) {
        const lead = raw.match(/^\s*/)[0], trail = raw.match(/\s*$/)[0];
        keys.add(norm(raw));
        edits.push([n.getStart(), n.getEnd(), `${lead.includes("\n") ? lead : lead}{tr(${JSON.stringify(norm(raw))})}${trail}`]);
      }
    } else if (ts.isJsxAttribute(n) && n.initializer && ts.isStringLiteral(n.initializer) && ATTRS.has(n.name.getText())) {
      const s = n.initializer.text;
      if (ok(s)) { keys.add(norm(s)); edits.push([n.initializer.getStart(), n.initializer.getEnd(), `{tr(${JSON.stringify(norm(s))})}`]); }
    } else if (ts.isPropertyAssignment(n) && ts.isIdentifier(n.name) && ["label", "detail", "title", "desc", "hint"].includes(n.name.text) && ts.isStringLiteral(n.initializer)) {
      wrapStr(n.initializer, n.initializer.text);
    } else if (ts.isStringLiteral(n) && n.parent && ts.isConditionalExpression(n.parent) && n.parent.condition !== n && (() => { let a = n.parent; while (a) { if (ts.isJsxExpression(a) || ts.isJsxAttribute(a)) return true; if (ts.isBlock(a) || ts.isSourceFile(a)) return false; a = a.parent; } return false; })()) {
      wrapStr(n, n.text);
    } else if (ts.isStringLiteral(n) && n.parent && ts.isBinaryExpression(n.parent) && ["&&", "||", "??"].includes(n.parent.operatorToken.getText()) && n.parent.right === n && (() => { let a = n.parent; while (a) { if (ts.isJsxExpression(a)) return true; if (ts.isBlock(a) || ts.isSourceFile(a)) return false; a = a.parent; } return false; })()) {
      wrapStr(n, n.text);
    } else if (ts.isCallExpression(n)) {
      const fn = ts.isIdentifier(n.expression) ? n.expression.text : (ts.isPropertyAccessExpression(n.expression) ? n.expression.name.text : "");
      if (CALLS.has(fn)) for (const a of n.arguments) if (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) wrapStr(a, a.text);
    }
    if (ALL) extra(n);
    ts.forEachChild(n, visit);
  })(sf);
  if (apply && edits.length) {
    edits.sort((a, b) => b[0] - a[0]);
    let out = text;
    for (const [s, e, r] of edits) out = out.slice(0, s) + r + out.slice(e);
    const rel = path.relative(path.dirname(file), path.join(SRC, "i18n")).replace(/\\/g, "/");
    out = out.replace(/^((?:import[^\n]*\n)+)/, `$1import { tx } from "${rel.startsWith(".") ? rel : "./" + rel}";\n`);
    fs.writeFileSync(file, out);
  }
}
fs.writeFileSync(apply ? "scripts/.keys.applied.json" : "scripts/.keys.json", JSON.stringify([...keys].sort(), null, 1));
console.log(keys.size, "anahtar");
