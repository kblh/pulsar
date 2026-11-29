import { iconButton } from './icons.js';

/** The icon of each section (a titled `.group`) in a module's detail; an unknown title gets the list icon. */
export const SECTION_ICONS = {
  play: 'touch', oscillators: 'osc', envelope: 'envelope', scale: 'scale', sends: 'sends', timing: 'clock', rhythm: 'rhythm',
  randomize: 'dice', pitch: 'scale', evolution: 'evolve', pattern: 'rhythm', 'steps and rotation': 'rhythm', sounds: 'sound',
  rhythms: 'rhythm', 'pattern view': 'list',
};
export const sectionIcon = (title) => SECTION_ICONS[title] ?? 'list';

/**
 * A bar of section icons for a module's detail on a small screen: a tap scrolls that section to just under the sticky header,
 * and the icon of the section being read is marked (`aria-current`). `scroller` is the element that scrolls (the open card),
 * `head` its sticky header, `groups` the section nodes (each with an `h3` title). CSS decides when the bar shows.
 */
export function createSectionNav({ scroller, head, groups }) {
  const node = document.createElement('nav');
  node.className = 'section-nav';
  node.setAttribute('aria-label', 'sections');
  const items = groups.map((g) => {
    const title = g.querySelector('.group-title')?.textContent ?? '';
    const b = iconButton(sectionIcon(title), { label: title, className: 'section-btn' });
    b.addEventListener('click', () => {
      const top = scroller.scrollTop + g.getBoundingClientRect().top - head.getBoundingClientRect().bottom;
      scroller.scrollTo({ top, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    });
    node.append(b);
    return { g, b };
  });
  node.hidden = items.length < 2;

  let current = -1;
  function update() {
    const line = head.getBoundingClientRect().bottom + 16;
    let at = 0;
    items.forEach((it, i) => { if (it.g.getBoundingClientRect().top <= line) at = i; });
    if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) at = items.length - 1; // the last one may be too short to reach the line
    if (at === current) return;
    current = at;
    items.forEach((it, i) => (i === at ? it.b.setAttribute('aria-current', 'true') : it.b.removeAttribute('aria-current')));
  }
  scroller.addEventListener('scroll', update, { passive: true });
  update();
  return { node, update };
}
