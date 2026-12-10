// The Cards screen size picker, driven like a user, for the e2e scripts (verify-ui over CDP, firefox-print over
// WebDriver BiDi). The driver gives:
//   evaluate(expr)        → the value of a page expression
//   click(selector)       → a click on the element
//   type(selector, text)  → the element's text replaced by `text`
//   ready()               → resolves once the card sheets are drawn (no .card-sheets[aria-busy="true"])
import { layoutOf } from '../../js/core/card-layouts.js';

/**
 * Pick a layout value through the size picker: «مقاسات أخرى» opened when needed, the size, then the orientation;
 * a custom size is typed as the holder's inside opening (printed + 2 mm) and committed with a change event.
 * Throws when the page does not end up on the value (`.cards-page[data-layout]`).
 * @param {{evaluate: (expr: string) => Promise<any>, click: (sel: string) => Promise<any>, type: (sel: string, text: string) => Promise<any>, ready: () => Promise<any>}} d
 * @param {string} layout
 */
export async function chooseLayout(d, layout) {
  const L = layoutOf(layout);
  const now = () => d.evaluate(`document.querySelector('#view .cards-page')?.dataset.layout`);
  // the options sit in «خيارات الطباعة», closed once cards were printed on this device: open it like a user would
  await d.evaluate(`(() => { const b = document.querySelector('#view details.cards-options-box'); if (b) b.open = true; return true; })()`);
  if (await now() !== L.key) {
    const more = '#view [data-sizes-more]';
    if (L.preset !== 'std' && await d.evaluate(`document.querySelector('${more}').getAttribute('aria-expanded') !== 'true'`)) await d.click(more);
    await d.click(`#view [data-size="${L.preset}"]`);
    if (L.preset === 'custom') {
      for (const [attr, mm] of [['data-custom-w', L.cardW + 2], ['data-custom-h', L.cardH + 2]]) {
        await d.type(`#view [${attr}]`, String(Math.round(mm * 10) / 10));
        await d.evaluate(`document.querySelector('#view [${attr}]').dispatchEvent(new Event('change', { bubbles: true })), true`);
      }
    } else if (L.preset !== 'stickers' && await d.evaluate(`document.querySelector('#view [data-orient="${L.orient}"]').getAttribute('aria-pressed') !== 'true'`)) {
      await d.ready();
      await d.click(`#view [data-orient="${L.orient}"]`);
    }
  }
  await d.ready();
  const got = await now();
  if (got !== L.key) throw new Error(`chooseLayout: wanted ${L.key}, the page shows ${got}`);
}
