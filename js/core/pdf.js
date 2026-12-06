// Minimal PDF writer (no dependencies): one image per page, each a baseline JPEG embedded as-is (DCTDecode),
// fitted inside the page margins and centred. Enough for sharing board/report pages as one A4 document
// (WhatsApp sends documents without recompressing them). PDF 1.4, classic xref table, Info title in UTF-16.

/** A4 portrait in PDF points (1/72 inch). */
export const A4 = Object.freeze({ w: 595.28, h: 841.89 });
const MM = 72 / 25.4;

/**
 * Size and colour components of a JPEG from its SOF marker (null when not a JPEG or no frame header).
 * @param {Uint8Array} bytes
 * @returns {{width: number, height: number, components: number}|null}
 */
export function jpegInfo(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) return null;
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xFF) { i++; continue; }
    const marker = bytes[i + 1];
    if (marker === 0xFF) { i++; continue; } // fill byte
    if (marker === 0xD8 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD7)) { i += 2; continue; }
    if (marker === 0xD9 || marker === 0xDA) return null; // end of image / scan before any frame header
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    // SOF0–SOF15 except DHT (C4), JPG (C8) and DAC (CC)
    if (marker >= 0xC0 && marker <= 0xCF && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC) {
      if (i + 9 >= bytes.length) return null;
      return {
        height: (bytes[i + 5] << 8) | bytes[i + 6],
        width: (bytes[i + 7] << 8) | bytes[i + 8],
        components: bytes[i + 9],
      };
    }
    i += 2 + len;
  }
  return null;
}

const enc = new TextEncoder();
const num = (n) => (Math.round(n * 100) / 100).toString();

/** PDF text string for the Info dictionary: UTF-16BE with a BOM, written as hex. */
function textString(s) {
  let hex = 'FEFF';
  for (const ch of String(s)) {
    const cp = ch.codePointAt(0);
    const units = cp > 0xFFFF ? [0xD800 + ((cp - 0x10000) >> 10), 0xDC00 + ((cp - 0x10000) & 0x3FF)] : [cp];
    for (const u of units) hex += u.toString(16).toUpperCase().padStart(4, '0');
  }
  return `<${hex}>`;
}

/** Size + bytes of a page source, and its frame header (read from the first 64 KB; the whole file if needed). */
async function pageSource(src) {
  if (src instanceof Uint8Array) return { part: src, size: src.length, info: jpegInfo(src) };
  if (typeof Blob !== 'undefined' && src instanceof Blob) {
    let info = jpegInfo(new Uint8Array(await src.slice(0, 65536).arrayBuffer()));
    if (!info && src.size > 65536) info = jpegInfo(new Uint8Array(await src.arrayBuffer()));
    return { part: src, size: src.size, info };
  }
  return { part: null, size: 0, info: null };
}

/**
 * Build a PDF with one JPEG per page. Each image keeps its aspect ratio, is scaled to fit inside the page
 * minus `marginMm` on every side, and is centred. The file is a Blob made of parts: the JPEG Blobs are referenced,
 * not copied, so a 20-page document never needs a second copy of its images in memory (object offsets are
 * computed from the part sizes).
 * @param {Array<Blob|Uint8Array>} jpegs baseline JPEG files (e.g. canvas.toBlob(…, 'image/jpeg'))
 * @param {{page?: {w: number, h: number}, marginMm?: number, title?: string, date?: Date}} [opts]
 * @returns {Promise<Blob>} application/pdf
 * @throws {Error} when there is no page or a page is not a JPEG
 */
export async function buildPdf(jpegs, { page = A4, marginMm = 8, title = '', date = new Date() } = {}) {
  if (!Array.isArray(jpegs) || !jpegs.length) throw new Error('PDF: لا توجد صفحات');
  const sources = [];
  for (const j of jpegs) {
    const src = await pageSource(j);
    if (!src.info || !src.info.width || !src.info.height) throw new Error('PDF: الصفحة ليست صورة JPEG');
    sources.push(src);
  }

  const parts = [];
  const offsets = [];
  let length = 0;
  const push = (data) => {
    if (typeof data === 'string') {
      const bytes = enc.encode(data);
      parts.push(bytes); length += bytes.length;
    } else { parts.push(data.part ?? data); length += data.size ?? data.length; }
  };
  const object = (id, ...items) => {
    offsets[id] = length;
    push(`${id} 0 obj\n`);
    for (const p of items) push(p);
    push('\nendobj\n');
  };

  // Objects: 1 catalog, 2 page tree, 3 info, then per page k: page (4+3k), contents (5+3k), image (6+3k).
  const n = sources.length;
  const pageId = (k) => 4 + 3 * k;
  push('%PDF-1.4\n');
  push(new Uint8Array([0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A])); // binary marker comment (bytes ≥ 128)

  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Count ${n} /Kids [${sources.map((_, k) => `${pageId(k)} 0 R`).join(' ')}] >>`);
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const p2 = (v) => String(v).padStart(2, '0');
  const stamp = `D:${d.getUTCFullYear()}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}${p2(d.getUTCSeconds())}Z`;
  object(3, `<< /Title ${textString(title || '')} /Producer ${textString('رجال الفجر')} /CreationDate (${stamp}) >>`);

  const margin = Math.max(0, marginMm) * MM;
  const boxW = page.w - 2 * margin, boxH = page.h - 2 * margin;
  sources.forEach((src, k) => {
    const { width, height, components } = src.info;
    const s = Math.min(boxW / width, boxH / height);
    const w = width * s, h = height * s;
    const x = (page.w - w) / 2, y = (page.h - h) / 2;
    const content = `q\n${num(w)} 0 0 ${num(h)} ${num(x)} ${num(y)} cm\n/Im0 Do\nQ\n`;
    object(pageId(k), `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(page.w)} ${num(page.h)}] `
      + `/Resources << /XObject << /Im0 ${pageId(k) + 2} 0 R >> /ProcSet [/PDF /ImageC] >> /Contents ${pageId(k) + 1} 0 R >>`);
    object(pageId(k) + 1, `<< /Length ${enc.encode(content).length} >>\nstream\n`, content, '\nendstream');
    const cs = components === 1 ? '/DeviceGray' : components === 4 ? '/DeviceCMYK' : '/DeviceRGB';
    object(pageId(k) + 2, `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace ${cs} `
      + `/BitsPerComponent 8 /Filter /DCTDecode /Length ${src.size} >>\nstream\n`, src, '\nendstream');
  });

  const size = 4 + 3 * n;
  const xref = length;
  let table = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let id = 1; id < size; id++) table += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  push(table);
  push(`trailer\n<< /Size ${size} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
