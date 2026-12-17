import { ACCENTS, DEFAULT_ACCENT } from './theme.js';

const accentOf = (id) => ACCENTS.find((a) => a.id === id) ?? ACCENTS.find((a) => a.id === DEFAULT_ACCENT);

/** The app icon (the pulsar logo) as SVG text, in tints of one accent. */
export function iconSvg(id) {
  const { hue, mono } = accentOf(id);
  const k = mono ? 0 : 1;
  const c = {
    bg: `hsl(${hue}, ${k * 33}%, 5%)`,
    dark: `hsl(${hue}, ${k * 50}%, 28%)`,
    mid: `hsl(${hue}, ${k * 45}%, 46%)`,
    light: `hsl(${hue}, ${k * 100}%, 68%)`,
    core: `hsl(${hue}, ${k * 80}%, 94%)`,
    jet: `hsl(${hue}, ${k * 60}%, 90%)`,
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<defs>
<linearGradient id="jet" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.jet}" stop-opacity="0"/><stop offset="1" stop-color="${c.jet}" stop-opacity=".45"/></linearGradient>
<g id="lobe">
<ellipse cx="190" cy="205" rx="92" ry="128" transform="rotate(32 190 205)" fill="${c.dark}"/>
<ellipse cx="200" cy="212" rx="66" ry="96" transform="rotate(32 200 212)" fill="${c.mid}"/>
<ellipse cx="212" cy="222" rx="40" ry="62" transform="rotate(32 212 222)" fill="${c.light}"/>
</g>
</defs>
<rect width="512" height="512" fill="${c.bg}"/>
<path d="M262 244 L330 70 L420 120 Z" fill="url(#jet)" opacity=".7"/>
<path d="M262 244 L330 70 L420 120 Z" fill="url(#jet)" opacity=".7" transform="rotate(180 256 256)"/>
<use href="#lobe"/>
<use href="#lobe" transform="rotate(180 256 256)"/>
<circle cx="256" cy="256" r="34" fill="${c.core}"/>
</svg>`;
}

function render(svg, size) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      canvas.getContext('2d').drawImage(img, 0, 0, size, size);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = reject;
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

function link(rel) {
  let l = document.querySelector(`link[rel="${rel}"]`);
  if (!l) {
    l = document.createElement('link');
    l.rel = rel;
    document.head.append(l);
  }
  return l;
}

let latest = 0;
/**
 * Paints the tab icon, the home-screen icon (iOS reads it when the app is added) and the manifest icons (read by the
 * browser when the app is installed) in the accent. An app that is already installed keeps the icon it was installed with.
 * Never rejects: without canvas support the static icons stay.
 */
export async function updateAppIcon(id) {
  const ticket = ++latest;
  try {
    const svg = iconSvg(id);
    const [small, apple, i192, i512] = await Promise.all([32, 180, 192, 512].map((s) => render(svg, s)));
    if (ticket !== latest) return; // a newer pick has taken over
    const icon = link('icon');
    icon.type = 'image/png';
    icon.href = small;
    link('apple-touch-icon').href = apple;
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    const manifest = {
      name: 'Pulsar',
      short_name: 'Pulsar',
      start_url: new URL('./index.html', location.href).href,
      scope: new URL('./', location.href).href,
      display: 'standalone',
      background_color: bg,
      theme_color: bg,
      icons: [{ src: i192, sizes: '192x192', type: 'image/png' }, { src: i512, sizes: '512x512', type: 'image/png' }],
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(manifest)], { type: 'application/manifest+json' }));
    const m = link('manifest');
    const old = m.href;
    m.href = url;
    if (old.startsWith('blob:')) URL.revokeObjectURL(old);
  } catch { /* the static icons stay */ }
}
