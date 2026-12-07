import { useEffect, useRef, RefObject } from 'react';

/**
 * Attaches shared 2-finger touchscreen pinch-to-zoom and middle-click drag-to-pan
 * interactions to a scrollable viewport container.
 */
export function useViewportGestures(
  containerRef: RefObject<HTMLDivElement | null>,
  scale: number,
  onScaleChange?: (scale: number) => void
): void {
  const scaleRef = useRef(scale);
  scaleRef.current = scale;

  const touchStartDistRef = useRef<number | null>(null);
  const touchInitialScaleRef = useRef(scale);

  // Preserves focal center when scale changes from pinch or wheel zoom
  const prevScaleRef = useRef(scale);
  useEffect(() => {
    const el = containerRef.current;
    if (el && prevScaleRef.current > 0 && prevScaleRef.current !== scale) {
      const ratio = scale / prevScaleRef.current;
      const centerY = el.scrollTop + el.clientHeight / 2;
      el.scrollTop = Math.max(0, centerY * ratio - el.clientHeight / 2);

      if (el.scrollWidth > el.clientWidth) {
        const centerX = el.scrollLeft + el.clientWidth / 2;
        el.scrollLeft = Math.max(0, centerX * ratio - el.clientWidth / 2);
      }
    }
    prevScaleRef.current = scale;
  }, [containerRef, scale]);

  // Touchscreen 2-finger pinch-to-zoom
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !onScaleChange) return;

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const [t1, t2] = [e.touches[0], e.touches[1]];
        touchStartDistRef.current = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
        touchInitialScaleRef.current = scaleRef.current;
      } else {
        touchStartDistRef.current = null;
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && touchStartDistRef.current !== null && touchStartDistRef.current > 0) {
        e.preventDefault();
        const [t1, t2] = [e.touches[0], e.touches[1]];
        const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
        const ratio = dist / touchStartDistRef.current;
        const newScale = Math.min(5.0, Math.max(0.2, Math.round(touchInitialScaleRef.current * ratio * 100) / 100));
        onScaleChange(newScale);
      }
    };

    const handleTouchEnd = () => {
      touchStartDistRef.current = null;
    };

    el.addEventListener('touchstart', handleTouchStart, { passive: true });
    el.addEventListener('touchmove', handleTouchMove, { passive: false });
    el.addEventListener('touchend', handleTouchEnd);
    el.addEventListener('touchcancel', handleTouchEnd);

    return () => {
      el.removeEventListener('touchstart', handleTouchStart);
      el.removeEventListener('touchmove', handleTouchMove);
      el.removeEventListener('touchend', handleTouchEnd);
      el.removeEventListener('touchcancel', handleTouchEnd);
    };
  }, [containerRef, onScaleChange]);

  // Middle-click drag-to-pan (hand tool)
  const isPanningRef = useRef(false);
  const panStartRef = useRef({ x: 0, y: 0, scrollLeft: 0, scrollTop: 0 });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const handleMouseDown = (e: MouseEvent) => {
      if (e.button === 1) {
        e.preventDefault();
        isPanningRef.current = true;
        panStartRef.current = {
          x: e.clientX,
          y: e.clientY,
          scrollLeft: el.scrollLeft,
          scrollTop: el.scrollTop,
        };
        el.style.cursor = 'grabbing';
      }
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (!isPanningRef.current) return;
      e.preventDefault();
      const dx = e.clientX - panStartRef.current.x;
      const dy = e.clientY - panStartRef.current.y;
      el.scrollLeft = panStartRef.current.scrollLeft - dx;
      el.scrollTop = panStartRef.current.scrollTop - dy;
    };

    const handleMouseUp = (e: MouseEvent) => {
      if (e.button === 1 && isPanningRef.current) {
        isPanningRef.current = false;
        el.style.cursor = '';
      }
    };

    el.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);

    return () => {
      el.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [containerRef]);
}
