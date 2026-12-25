# Adding a theme / Tema ekleme

1. **Register it** in `src/themes.ts` (`THEMES` list): `id`, `name`, `desc`, a 6‑colour preview `sw`, optional `font`.
2. **Style it** in `src/themes.css`. Every colour in the app comes from CSS variables, so start with a block:

```css
:root[data-theme="mytheme"] {
  --rail:#...; --bg:#...; --panel:#...; --panel2:#...; --line:#...; --text:#...; --muted:#...;
  --accent:#...; --accent2:#...; --onAccent:#...; /* text colour on accent buttons */
  --link:#...; --out:#...; /* your bubbles */ --in:#...; /* their bubbles */
  --hover:#...; --sel:#...; --chip:#...; --chipOn:#...; --chipOnText:#...; --menu:#...;
}
```
3. Optional flair, scoped with `[data-theme="mytheme"] .chatview { ... }`, `.bubble`, `.chat.active`, `.sidebar h2` …
4. Run `npm run tauri dev`, pick it in *Settings → Appearance*, and attach a screenshot (with **fake data**) to your PR.

Tips: keep text contrast readable (WCAG AA), respect `prefers-reduced-motion` for animations, bundle only open‑licensed fonts under `src/assets/fonts`.

Türkçe: Temayı `src/themes.ts`'e kaydet, `src/themes.css`'te yukarıdaki değişkenleri tanımla; PR'a sahte verili ekran görüntüsü ekle.
