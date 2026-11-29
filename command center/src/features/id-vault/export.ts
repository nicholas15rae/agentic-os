/**
 * Section 29: a watermarked copy of an ID to share ("For [purpose] only, [date]"), as PDF or PNG.
 * Made on screen from the image already in memory; saved by Rust (`vault_ids_export_save`) only
 * after the confirmation card, and logged with its purpose.
 */

/** The watermark's two lines (pure). */
export function watermarkLines(purpose: string, date: string): [string, string] {
  const p = purpose.trim().replace(/\s+/g, " ").slice(0, 80);
  return [`For ${p} only`, date];
}

export interface PdfImagePage {
  jpeg: Uint8Array;
  w: number;
  h: number;
}

/** A minimal PDF: one page per JPEG, each scaled to fit a Letter page with a margin (pure). */
export function imagePdf(pages: readonly PdfImagePage[], title = "Copy"): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let len = 0;
  const push = (b: Uint8Array | string) => {
    const u = typeof b === "string" ? enc.encode(b) : b;
    parts.push(u);
    len += u.length;
  };
  const obj = (n: number, body: (Uint8Array | string)[]) => {
    offsets[n] = len;
    push(`${n} 0 obj\n`);
    body.forEach(push);
    push("\nendobj\n");
  };
  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  const W = 612;
  const H = 792;
  const M = 36;
  const n = pages.length;
  // 1 catalog, 2 pages, 3 info; then per page: page, image, content.
  const kids = pages.map((_, i) => `${4 + i * 3} 0 R`).join(" ");
  obj(1, ["<< /Type /Catalog /Pages 2 0 R >>"]);
  obj(2, [`<< /Type /Pages /Count ${n} /Kids [${kids}] >>`]);
  obj(3, [`<< /Title (${title.replace(/[()\\]/g, "")}) /Producer (Gabagoul) >>`]);
  pages.forEach((p, i) => {
    const page = 4 + i * 3;
    const img = page + 1;
    const content = page + 2;
    const s = Math.min((W - 2 * M) / p.w, (H - 2 * M) / p.h);
    const dw = p.w * s;
    const dh = p.h * s;
    const x = (W - dw) / 2;
    const y = (H - dh) / 2;
    const draw = `q ${dw.toFixed(2)} 0 0 ${dh.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm /Im${i} Do Q`;
    obj(page, [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im${i} ${img} 0 R >> >> /Contents ${content} 0 R >>`]);
    obj(img, [`<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`, p.jpeg, "\nendstream"]);
    obj(content, [`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`]);
  });
  const total = 4 + n * 3;
  const xref = len;
  push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let i = 1; i < total; i++) push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${total} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Draw `src` with the watermark across it (canvas). Returns a PNG blob and JPEG bytes. */
export async function watermark(src: Blob, purpose: string, date: string): Promise<{ png: Blob; jpeg: Uint8Array; w: number; h: number }> {
  const bmp = await createImageBitmap(src);
  const c = document.createElement("canvas");
  c.width = bmp.width;
  c.height = bmp.height;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, 0, 0);
  const [l1, l2] = watermarkLines(purpose, date);
  const size = Math.max(16, Math.round(Math.min(c.width, c.height) / 12));
  g.save();
  g.translate(c.width / 2, c.height / 2);
  g.rotate(-Math.atan2(c.height, c.width));
  g.font = `bold ${size}px sans-serif`;
  g.textAlign = "center";
  g.fillStyle = "rgba(200, 0, 0, 0.35)";
  for (let k = -2; k <= 2; k++) {
    g.fillText(l1, 0, k * size * 2.2);
    g.fillText(l2, 0, k * size * 2.2 + size * 1.1);
  }
  g.restore();
  // A solid band so the purpose can't be cropped out of one corner.
  g.fillStyle = "rgba(0,0,0,0.65)";
  g.fillRect(0, c.height - size * 1.6, c.width, size * 1.6);
  g.fillStyle = "#fff";
  g.font = `bold ${Math.round(size * 0.7)}px sans-serif`;
  g.textAlign = "center";
  g.fillText(`${l1}, ${l2}`, c.width / 2, c.height - size * 0.5);
  const png = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), "image/png"));
  const jpegBlob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), "image/jpeg", 0.9));
  return { png, jpeg: new Uint8Array(await jpegBlob.arrayBuffer()), w: c.width, h: c.height };
}
