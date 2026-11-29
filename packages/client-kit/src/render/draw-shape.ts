import type { Graphics } from 'pixi.js';
import type { Shape } from '@gandaland/engine';

/** Add a map shape's path to a Graphics object (call .fill()/.stroke() afterwards). */
export function drawShape(g: Graphics, shape: Shape): Graphics {
  switch (shape.type) {
    case 'circle':
      return g.circle(shape.center.x, shape.center.y, shape.radius);
    case 'rect':
      return g.rect(
        shape.center.x - shape.width / 2,
        shape.center.y - shape.height / 2,
        shape.width,
        shape.height,
      );
    case 'polygon':
      return g.poly(shape.points.flatMap((p) => [p.x, p.y]));
  }
}
