/** SVG path data for 24x24 stroked icons. */
export const ICONS = {
  pen: ['M9 11l-5 5v4h4l5-5', 'M9 11l4 4 7.5-7.5a2.1 2.1 0 0 0 0-3l-1-1a2.1 2.1 0 0 0-3 0z', 'M13 20h8'],
  panel: ['M4 4h16v16H4z', 'M10 4v16', 'M6.5 8h1', 'M6.5 11h1'],
  copy: ['M9 9h11v11H9z', 'M5 15H4V4h11v1'],
  quote: ['M10 7H5v6h5V7zm0 6c0 2.5-1.5 4-4 4', 'M19 7h-5v6h5V7zm0 6c0 2.5-1.5 4-4 4'],
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13', 'M10 11v5', 'M14 11v5'],
  link: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v6H4V6h6'],
  search: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z', 'M16 16l5 5'],
  chevron: ['M9 5l7 7-7 7'],
  download: ['M12 4v11', 'M7 10l5 5 5-5', 'M4 20h16'],
  upload: ['M12 15V4', 'M7 9l5-5 5 5', 'M4 20h16'],
  tag: ['M4 4h8l8 8-8 8-8-8z', 'M8.5 8.5h.01'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  bulletList: ['M9 6h11', 'M9 12h11', 'M9 18h11', 'M4.5 6h.01', 'M4.5 12h.01', 'M4.5 18h.01'],
  orderedList: ['M10 6h10', 'M10 12h10', 'M10 18h10', 'M4 4h1v4', 'M4 8h2', 'M4 14h2l-2 3h2'],
  code: ['M8 7l-5 5 5 5', 'M16 7l5 5-5 5'],
} as const;

export type IconName = keyof typeof ICONS;

const SVG = 'http://www.w3.org/2000/svg';

/** Builds the icon node by node, which works even on pages that enforce Trusted Types. */
export function createIcon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  for (const d of ICONS[name]) {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}
