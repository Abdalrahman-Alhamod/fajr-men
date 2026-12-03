// QR codes for student cards, via the vendored `qrcode` global (type 0 = auto version, error correction M,
// UTF-8 bytes so Arabic names survive the round trip to the scanner).

const g = globalThis;
function ensureUtf8() {
  const lib = g.qrcode;
  if (!lib) throw new Error('مكتبة QR غير محمّلة');
  if (lib.stringToBytes !== lib.stringToBytesFuncs['UTF-8']) lib.stringToBytes = lib.stringToBytesFuncs['UTF-8'];
  return lib;
}
if (g.qrcode) ensureUtf8(); // once at module init (re-checked lazily in case the classic script loads later)

/**
 * QR module grid of `text` (auto version, error correction M, UTF-8), without the quiet zone.
 * @param {string} text
 * @returns {import('../types.js').QrMatrix}
 */
export function qrMatrix(text) {
  const qr = ensureUtf8()(0, 'M');
  qr.addData(String(text));
  qr.make();
  const size = qr.getModuleCount();
  return { size, dark: (r, c) => qr.isDark(r, c) };
}

/**
 * SVG markup of a QR code: black on white, 4-module quiet zone, width/height = modules × cellSize px; the
 * viewBox lets CSS scale it freely (crispEdges keeps modules sharp).
 * @param {string} text
 * @param {number} [cellSize]
 * @returns {string}
 */
export function qrSvg(text, cellSize = 6) {
  const { size, dark } = qrMatrix(text);
  const q = 4, n = size + 2 * q;
  let d = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!dark(r, c)) continue;
      let run = 1;
      while (c + run < size && dark(r, c + run)) run++;
      d += `M${c + q} ${r + q}h${run}v1h-${run}z`;
      c += run - 1;
    }
  }
  const px = n * cellSize;
  return `<svg xmlns="http://www.w3.org/2000/svg" class="qr-code" viewBox="0 0 ${n} ${n}" width="${px}" height="${px}" shape-rendering="crispEdges" role="img" aria-label="رمز QR"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
