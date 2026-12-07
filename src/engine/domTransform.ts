/**
 * Computes a CSS transform string (for transform-origin: top left) that scales
 * and rotates a fixed-size page element to fit its rotated wrapper bounds.
 */
export function getPageDomTransform(
  baseWidth: number,
  baseHeight: number,
  scale: number,
  rotation: number
): string {
  const norm = ((rotation % 360) + 360) % 360;
  switch (norm) {
    case 90:
      return `translate(${baseHeight * scale}px, 0px) rotate(90deg) scale(${scale})`;
    case 180:
      return `translate(${baseWidth * scale}px, ${baseHeight * scale}px) rotate(180deg) scale(${scale})`;
    case 270:
      return `translate(0px, ${baseWidth * scale}px) rotate(270deg) scale(${scale})`;
    default:
      return `scale(${scale})`;
  }
}
