import { iconButton } from './icons.js';

/** The icon of each section (a titled `.group`) in a module's detail; an unknown title gets the list icon. */
export const SECTION_ICONS = {
  play: 'touch', oscillators: 'osc', envelope: 'envelope', scale: 'scale', notes: 'scale', sends: 'sends', 'bus sends': 'sends', timing: 'clock', rhythm: 'rhythm',
  randomize: 'dice', pitch: 'scale', evolution: 'evolve', pattern: 'rhythm', 'steps and rotation': 'rhythm', sounds: 'sound',
  rhythms: 'rhythm', 'pattern view': 'list',
};
export const sectionIcon = (title) => SECTION_ICONS[title] ?? 'list';

/**
 * Tabs for a module's detail on a small screen: a row of section icons, and only the chosen section is shown (the others lose
 * `active-tab`; CSS hides them on a small screen, a wide one shows all). `head` is the sticky header the row joins,
 * `scroller` the open card (back to the top on a switch), `groups` the section nodes (each with an `h3` title).
 */
export function createSectionNav({ scroller, head, groups }) {
  const node = document.createElement('nav');
  node.className = 'section-nav';
  node.setAttribute('aria-label', 'sections');
  node.setAttribute('role', 'tablist');
  let current = 0;
  const buttons = groups.map((g, i) => {
    const title = g.querySelector('.group-title')?.textContent ?? '';
    const b = iconButton(sectionIcon(title), { label: title, className: 'section-btn' });
    b.setAttribute('role', 'tab');
    b.addEventListener('click', () => select(i));
    node.append(b);
    return b;
  });
  function select(at) {
    current = at;
    groups.forEach((g, i) => g.classList.toggle('active-tab', i === at));
    buttons.forEach((b, i) => {
      b.setAttribute('aria-selected', String(i === at));
      if (i === at) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    });
    scroller.scrollTop = 0;
    // a row wider than the screen scrolls by itself (never the card): bring the chosen tab to its middle
    const b = buttons[at];
    if (node.scrollWidth > node.clientWidth && b.getBoundingClientRect) {
      const row = node.getBoundingClientRect();
      const box = b.getBoundingClientRect();
      node.scrollLeft += box.left - row.left - (row.width - box.width) / 2;
    }
  }
  node.hidden = groups.length < 2;
  select(0);
  head.append(node);
  return { node, select, current: () => current };
}
