import { tx } from "./i18n";
/** Görseli (dosya URL'si) panoya PNG olarak kopyalar. */
export async function copyImage(url: string) {
  const blob = await (await fetch(url)).blob();
  const png: Blob = blob.type === "image/png" ? blob : await new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => { const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext("2d")!.drawImage(img, 0, 0); c.toBlob((b) => (b ? res(b) : rej(new Error(tx("dönüştürülemedi")))), "image/png"); };
    img.onerror = () => rej(new Error(tx("görsel okunamadı")));
    img.src = URL.createObjectURL(blob);
  });
  await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
}
