import ts from "typescript"; import fs from "node:fs"; import path from "node:path";
const TR=/[çğıöşüÇĞİÖŞÜ]|\b(ve|bir|için|mesaj\w*|sohbet\w*|ayar\w*|gönder\w*|yeni|sil\w*|tümü|gruplar|favori\w*)\b/i;
const out=[];
(function walk(d){for(const f of fs.readdirSync(d)){const p=path.join(d,f);if(fs.statSync(p).isDirectory()){if(!["assets","locales"].includes(f))walk(p)}else if(/\.(ts|tsx)$/.test(f)&&!/(themes|i18n|vite-env|autopilot|xlate)\.ts$/.test(f)){
const text=fs.readFileSync(p,"utf8");const sf=ts.createSourceFile(p,text,ts.ScriptTarget.Latest,true,p.endsWith("x")?ts.ScriptKind.TSX:ts.ScriptKind.TS);
(function v(n){let s=null;
if(ts.isStringLiteral(n)||ts.isNoSubstitutionTemplateLiteral(n))s=n.text;else if(ts.isTemplateExpression(n))s=n.getText();else if(ts.isJsxText(n))s=n.getText();
if(s&&s.trim().length>1&&TR.test(s)){let a=n.parent,wrapped=false;while(a){if(ts.isCallExpression(a)&&a.expression.getText()==="t"){wrapped=true;break}a=a.parent}
const imp=n.parent&&(ts.isImportDeclaration(n.parent));if(!wrapped&&!imp&&!(ts.isLiteralTypeNode(n.parent)))out.push(`${p}:${sf.getLineAndCharacterOfPosition(n.getStart()).line+1}: ${s.trim().replace(/\s+/g," ").slice(0,90)}`)}
ts.forEachChild(n,v)})(sf)}}})("src");
console.log(out.join("\n"));console.log(out.length)
