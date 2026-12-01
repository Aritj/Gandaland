import { describe, expect, it } from 'vitest';
import { edgeIndicator } from './offscreen.js';

const screen = { left: 0, top: 0, right: 1000, bottom: 750 };
/** The screen minus a top bar and a bottom panel. */
const area = { left: 0, top: 50, right: 1000, bottom: 700 };
const at = (x: number, y: number) => edgeIndicator({ x, y }, screen, area, 20, 30);

describe('off-screen indicators', () => {
  it('are hidden while the unit is (even partly) on screen, HUD bars included', () => {
    expect(at(500, 400)).toBeNull();
    expect(at(-15, 400)).toBeNull(); // half in view
    expect(at(500, 20)).toBeNull(); // up by the top bar, but still visible
  });

  it('pin to the edge nearest the unit, clear of the HUD bars, and point at it', () => {
    const left = at(-300, 400);
    expect(left?.pos).toEqual({ x: 30, y: 400 });
    expect(left?.angle).toBeCloseTo(Math.PI);

    const below = at(600, 2000);
    expect(below?.pos).toEqual({ x: 600, y: 670 });
    expect(below?.angle).toBeCloseTo(Math.PI / 2);

    const above = at(600, -100);
    expect(above?.pos).toEqual({ x: 600, y: 80 }); // below the top bar
  });

  it('sit in the corner for a unit off a corner, pointing diagonally', () => {
    const corner = at(-200, -200);
    expect(corner?.pos).toEqual({ x: 30, y: 80 });
    expect(corner!.angle).toBeLessThan(-Math.PI / 2); // up and to the left
  });
});
