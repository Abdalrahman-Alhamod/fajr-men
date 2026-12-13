// The demo mosque's own logo and its «صفحة المسجد» (mosque/, 1.10+) for the marketing shots and videos. Made up: no
// real mosque. Nothing leaves the machine.
//
// - DEMO_LOGO_JS: runs in the app page; draws a simple mosque emblem (green disc, gold ring, a white mosque and a
//   crescent) as a 256 px WebP and saves it as the mosque logo
//   (settings.mosqueLogo, a Blob, as Settings → «تغيير الشعار» does), so the cards (beside the photo, on the back) and the boards carry a mosque logo, not the app's.
// - MOSQUE_PAGE_JS(base): runs in the app page; returns { href }: the local address of the mosque page exactly as the
//   card back prints it (the app's own core/social.js mosquePageHref): the mosque name and links, with the app icon.

export const DEMO_LOGO_JS = `(async () => {
  const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
  const G = '#0F5A46', Y = '#C9A227', W = '#FFFFFF';
  const disc = (cx, cy, r, f) => { x.fillStyle = f; x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.fill(); };
  disc(128, 128, 127, Y); disc(128, 128, 116, G);
  x.fillStyle = W;
  x.fillRect(74, 148, 108, 50);                                                     // the prayer hall
  x.beginPath(); x.moveTo(80, 150); x.bezierCurveTo(80, 88, 176, 88, 176, 150); x.closePath(); x.fill(); // the dome
  x.fillRect(126, 80, 4, 20);                                                       // the finial
  for (const m of [50, 192]) {                                                      // two minarets
    x.fillRect(m, 104, 14, 94);
    x.beginPath(); x.moveTo(m - 3, 104); x.lineTo(m + 7, 80); x.lineTo(m + 17, 104); x.closePath(); x.fill();
  }
  x.fillRect(42, 196, 172, 7);                                                      // the ground
  x.fillStyle = G; x.beginPath(); x.moveTo(115, 198); x.lineTo(115, 178); x.arc(128, 178, 13, Math.PI, 0); x.lineTo(141, 198); x.closePath(); x.fill(); // the door
  disc(128, 64, 13, Y); disc(134, 60, 11.5, G);                                     // the crescent
  // WebP: small, as a mosque would pick in Settings → «تغيير الشعار».
  const blob = await new Promise((res) => c.toBlob(res, 'image/webp', 0.9));
  const repo = await import('/js/data/repo.js');
  await repo.saveSettings({ mosqueLogo: blob });
  return blob.size;
})()`;

export const MOSQUE_PAGE_JS = (base) => `(async () => {
  const [repo, social] = await Promise.all([import('/js/data/repo.js'), import('/js/core/social.js')]);
  const settings = await repo.getSettings();
  return { href: social.mosquePageHref(${JSON.stringify(base)}, settings.mosqueName, settings.socialLinks, settings.countryCode) };
})()`;
