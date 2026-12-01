import type { Vec2 } from '@gandaland/engine';

/** A rectangle on the screen, in pixels. */
export interface ScreenArea {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface EdgeIndicator {
  /** Where to draw it: inside the placement area, `inset` from its edges. */
  pos: Vec2;
  /** Radians, from the indicator toward the thing it points at. */
  angle: number;
}

/**
 * Where to show an off-screen thing at screen position `p`: pinned to the nearest point of
 * `area` (the screen minus the HUD bars, in from its edges by `inset`), pointing at it. Null
 * while any of it is still on `screen` (`radius` is its size in pixels).
 */
export function edgeIndicator(
  p: Vec2,
  screen: ScreenArea,
  area: ScreenArea,
  radius: number,
  inset: number,
): EdgeIndicator | null {
  const onScreen =
    p.x + radius >= screen.left &&
    p.x - radius <= screen.right &&
    p.y + radius >= screen.top &&
    p.y - radius <= screen.bottom;
  if (onScreen) return null;
  const pos = {
    x: Math.min(Math.max(p.x, area.left + inset), area.right - inset),
    y: Math.min(Math.max(p.y, area.top + inset), area.bottom - inset),
  };
  return { pos, angle: Math.atan2(p.y - pos.y, p.x - pos.x) };
}
