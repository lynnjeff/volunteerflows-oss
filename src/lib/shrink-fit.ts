/**
 * Shrink `el`'s font in 0.5px steps from its CSS size down to `min` until
 * `measure` (default `el`) no longer overflows. Returns true if it fits.
 * Shared by Upcoming rows and the home ring card's family name.
 */
export function shrinkToFit(el: HTMLElement, measure: HTMLElement = el, min = 12): boolean {
  el.style.fontSize = "";
  let px = parseFloat(getComputedStyle(el).fontSize) || 13;
  const over = () => measure.scrollWidth > measure.clientWidth + 0.5 || el.scrollWidth > el.clientWidth + 0.5;
  while (over() && px > min) {
    px = Math.max(min, px - 0.5);
    el.style.fontSize = `${px}px`;
  }
  return !over();
}
