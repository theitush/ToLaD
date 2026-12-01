// WebGL2 layer of the fan: the lanes, flat trapezoids with anti-aliased edges (the columns' chords). Drawn on its
// own canvas under the Canvas 2D one, which keeps the text and the history marks.

import { DASH_ON, DASH_PERIOD, DASH_W } from './dashed';

// (The quads' slack past their filters' reach, CSS px: the rasterizer snaps their corners to its sub-pixel grid, and a
// pixel the snap left out at the very edge of a coverage would be lost.)
const QUAD_SLACK = /* glsl */ `0.5`;

// One rect's vertex (RECT_VS's; SEG_VS draws a rect among the chords as its layer 0, with the same arithmetic).
const RECT_AT = /* glsl */ `
const float QUAD_SLACK = ${QUAD_SLACK};
void rectAt(vec4 rr, vec4 rc, vec4 rs) {
  // A trapezoid: [x0, x1] at y0, shifted by (dl, dr) at y1 (a rectangle when 0).
  // Its bounding box, grown so the anti-aliased edges have room: by RECT_FS's filter's reach (its hw, the same
  // arithmetic) and QUAD_SLACK, no more. A pixel further out has no coverage (c = 0) and blends nothing, so the picture
  // is the same, and the GPU shades only pixels that can show (ToLaD#614: 2.5 px more each side was most of a
  // hairline's fragments).
  float sk = max(abs(rs.x), abs(rs.y));
  float g = QUAD_SLACK + 0.5 * clamp(sk / max(1e-6, rr.w - rr.y), 1.0, max(3.0, sk));
  vec2 lo = vec2(min(rr.x, rr.x + rs.x) - g, rr.y);
  vec2 hi = vec2(max(rr.z, rr.z + rs.y) + g, rr.w);
  vec2 p = mix(lo, hi, corner);
  vRect = rr;
  vColor = rc;
  vSkew = rs.xy;
  vClip = rs.zw;
  vDash = vec3(0.0);
  gl_Position = vec4(p.x / uView.x * 2.0 - 1.0, 1.0 - p.y / uView.y * 2.0, 0.0, 1.0);
}`;

const RECT_VS = /* glsl */ `#version 300 es
layout(location = 0) in vec2 corner;
layout(location = 1) in vec4 aRect;
layout(location = 2) in vec4 aColor;
layout(location = 3) in vec4 aSkew;
uniform vec2 uView;
flat out vec4 vRect;
flat out vec4 vColor;
flat out vec2 vSkew;
flat out vec2 vClip;
flat out vec3 vDash;
${RECT_AT}
void main() {
  rectAt(aRect, aColor, aSkew);
}`;

const RECT_FS = /* glsl */ `#version 300 es
precision highp float;
// The pixel's centre in CSS px (ToLaD#614): from gl_FragCoord, where the rasterizer puts it, the vertex shaders' mapping
// undone, not an interpolated position. (Interpolated, it strays with the quad's vertices as the GPU snaps them, up to a
// tenth of a px on SwiftShader: a quad's size would change its edges' shading.)
uniform vec2 uView;
uniform vec2 uDev;
vec2 vP;
flat in vec4 vRect;
flat in vec4 vColor;
flat in vec2 vSkew;
flat in vec2 vClip;
flat in vec3 vDash;
out vec4 o;
const float DASH_ON = ${DASH_ON.toFixed(3)};
const float DASH_P = ${DASH_PERIOD.toFixed(3)};
void main() {
  vP = uView * vec2(gl_FragCoord.x / uDev.x, 1.0 - gl_FragCoord.y / uDev.y);
  // The edges at this row (linear between y0 and y1), and the pixel's horizontal coverage by
  // [xl, xr]: crisp edges, hairlines stay visible. A slanted edge is filtered over its
  // horizontal run across the pixel (at least the pixel).
  float H = max(1e-6, vRect.w - vRect.y);
  float t = clamp((vP.y - vRect.y) / H, 0.0, 1.0);
  float xl = vRect.x + vSkew.x * t;
  float xr = vRect.z + vSkew.y * t;
  // (Clipped to [cl, cr] along the row, if given: a lane's least width across a steep lean stops
  // where its chord does, not a row's width past it.)
  if (vClip.y > vClip.x) {
    xl = max(xl, vClip.x);
    xr = min(xr, vClip.y);
  }
  // A lane leaning s px per px covers s px of a row per px down: filtered over that run, a thin
  // lean is a continuous faint line, not a row of dashes. (A sliver of a trapezoid, far under a
  // pixel tall, filtered over at most its own run, 3 px at least, so it does not smear.)
  float sk = max(abs(vSkew.x), abs(vSkew.y));
  float hw = 0.5 * clamp(sk / H, 1.0, max(3.0, sk));
  float c = clamp(min(vP.x + hw, xr) - max(vP.x - hw, xl), 0.0, 2.0 * hw) / (2.0 * hw);
  float a = vColor.a * c;
  // A dashed line (ToLaD#565, vDash.z > 0): the pixel's run along it, s = A + (x, y).(B, C) from where the dashes start
  // ((B, C) the line's direction), as [m - h, m + h] from where a dash starts, covered by this dash and the next. Along the
  // line, not by the row: a lean (a fork's peel, nearly across the rows) is dashed as a straight run is.
  if (vDash.z > 0.0) {
    float m = mod(vDash.x + vP.x * vDash.y + vP.y * vDash.z, DASH_P);
    float h = 0.5 * (abs(vDash.y) + vDash.z);
    float on = clamp(min(m + h, DASH_ON) - max(m - h, 0.0), 0.0, 2.0 * h) + clamp(min(m + h, DASH_P + DASH_ON) - max(m - h, DASH_P), 0.0, 2.0 * h);
    a *= on / (2.0 * h);
  }
  o = vec4(vColor.rgb * a, a);
}`;

// The lanes' chords (ToLaD#502): a column's stretch between two sample rows sent once, as its two rows on screen, and
// spread here into the trapezoids view.ts drawLanes drew from it on the CPU, in its order: its gray lane, its green
// lane's two glows and the green lane (its layers 0 to 3; a layer with nothing to draw has no alpha). The arithmetic is
// drawLanes' piece() and trap(), step for step (expandChords is the same in JS, for the tests).
// (One quad a chord, ToLaD#614: its four trapezoids stacked over each other in SEG_FS, each as RECT_FS has it and
// composited in their order there, not four quads blended one by one. The GPU shades each pixel under a chord once, not
// up to four times: a hairline's glows reach 4 px past it, so where thousands of hairlines stand side by side (the birds,
// the mammals at their levels) the stacked quads were most of the frame's work. The colour the four make is theirs, but
// for the rounding of each blend to 8 bits on the way, which they no longer take: a few steps in 255 where many stack.)
const SEG_VS = /* glsl */ `#version 300 es
layout(location = 0) in vec2 corner;
layout(location = 1) in vec4 aQ;
layout(location = 2) in vec4 aP;
layout(location = 3) in vec4 aW;
layout(location = 4) in vec4 aE;
uniform vec2 uView;
uniform float uL;
uniform vec3 uGray;
uniform vec3 uGrayD;
uniform vec3 uGreen;
uniform vec3 uGreenD;
uniform vec4 uK;
// (The estimate kinds' colours, ToLaD#615: a marked stretch's living lanes in its kind's, uKind[1..4]; [0] unused.)
uniform vec3 uKind[5];
// (Per layer: its left and right edges at y0 and their shifts by y1; its clip [cl, cr]; its alpha (0: none); the colour of
// layer 0 and of layers 1 to 3; the rows y0, y1; layer 0's dashes.)
flat out vec4 vE0;
flat out vec4 vE1;
flat out vec4 vE2;
flat out vec4 vE3;
flat out vec4 vC01;
flat out vec4 vC23;
flat out vec4 vA;
flat out vec3 vCol0;
flat out vec3 vCol1;
flat out vec2 vY;
flat out vec3 vDash;
float laneDim(float px) {
  float t = clamp((px - 2.0) / 8.0, 0.0, 1.0);
  return uK.x + (uK.y - uK.x) * (1.0 - t * t * (3.0 - 2.0 * t));
}
vec3 mixc(vec3 A, vec3 B, float t) {
  return floor((A * (1.0 - t) + B * t) * 255.0 + 0.5) / 255.0;
}
// (The quad's reach in x: every layer drawn, grown by its filter's reach (RECT_FS's hw) and QUAD_SLACK (rectAt), no
// more: a pixel further out has no coverage in any layer.)
const float QUAD_SLACK = ${QUAD_SLACK};
float qLo = 1e30;
float qHi = -1e30;
void reach(vec4 E, float H) {
  float sk = max(abs(E.z), abs(E.w));
  float g = QUAD_SLACK + 0.5 * clamp(sk / max(1e-6, H), 1.0, max(3.0, sk));
  qLo = min(qLo, min(E.x, E.x + E.z) - g);
  qHi = max(qHi, max(E.y, E.y + E.w) + g);
}
// One layer of the chord (its role: 0 the gray lane, 1 and 2 the glows, 3 the green lane), as trap() keeps it: false if it
// draws nothing. E its edges (l0, r0, l1 - l0, r1 - r0), C its clip, a its alpha, c its colour.
bool layer(int role, out vec4 E, out vec2 C, out float a, out vec3 c) {
  // The chord: per row (q its top, p its bottom) its lane's left, right and green edges (px, as the CPU made them: no
  // edge a sum of two rounded values, however wide the lane), and widths; its height, and its centre line's run over it
  // (its lean, exact however short the chord); gray or not, its dim.
  float xq = aQ.x, rq = aQ.y, eq = aQ.z, y0 = aQ.w;
  float xp = aP.x, rp = aP.y, ep = aP.z, dy = aP.w;
  float wq = aW.x, gq = aW.y, wp = aW.z, gp = aW.w;
  float wm = (wq + wp) / 2.0;
  float gm = (gq + gp) / 2.0;
  // (aE.y: gray (0 or 1) + 2 x its kind's index (0: unmarked, to 4) + 16 x the kind's share (0 to 255), all whole: exact in
  // float32. SegBatch.push.)
  float tq = floor(aE.y / 16.0 + 0.01);
  float gk = aE.y - 16.0 * tq;
  bool grayOn = mod(gk, 2.0) > 0.5;
  int kind = int(floor(gk / 2.0 + 0.01));
  float dim = aE.z;
  float d = aE.x / dy;
  float sq = sqrt(1.0 + d * d);
  float xa = min(xq, xp);
  float l0 = 0.0, r0 = 0.0, l1 = 0.0, r1 = 0.0, cl = 0.0, cr = 0.0;
  a = 0.0;
  c = vec3(0.0);
  // A dashed line (SegBatch.dash, ToLaD#565: aE.w its dash's phase at y0, plus 1): one trapezoid DASH_W across its centre
  // line (q's left edge, p's), in a fork line's colour (view.ts drawCorners), green if it holds any living descendants.
  bool dashed = aE.w > 0.5;
  if (dashed) {
    if (role == 3) {
      float hw = ${(DASH_W / 2).toFixed(4)} * sq;
      l0 = xq - hw;
      r0 = xq + hw;
      l1 = xp - hw;
      r1 = xp + hw;
      c = gq > 0.0 ? mixc(uGreen, uGreenD, laneDim(1.0) * 0.9) : mixc(uGray, uGrayD, laneDim(1.0) * 0.82);
      a = 1.0;
      cl = min(l0, l1) - 0.5;
      cr = max(r0, r1) + 0.5;
    }
  } else if (role == 0) {
    if (grayOn) {
      l0 = xq;
      r0 = wq >= 0.6 * sq ? rq : xq + 0.6 * sq;
      l1 = xp;
      r1 = wp >= 0.6 * sq ? rp : xp + 0.6 * sq;
      c = mixc(uGray, uGrayD, laneDim(wm - gm) * 0.82);
      a = 1.0;
      cl = xa - 0.5;
      cr = max(wq >= 0.6 ? rq : xq + 0.6, wp >= 0.6 ? rp : xp + 0.6) + 0.5;
    }
  } else if (gq > 0.0 || gp > 0.0) {
    float g1q = gq >= sq ? eq : xq + sq;
    float g1p = gp >= sq ? ep : xp + sq;
    float xb = max(gq >= 1.0 ? eq : xq + 1.0, gp >= 1.0 ? ep : xp + 1.0);
    c = mixc(uGreen, uGreenD, laneDim(gm) * 0.9);
    if (kind > 0 && tq > 0.0) {
      vec3 K = uKind[kind];
      c = mixc(c, mixc(K, K * 0.22, laneDim(gm) * 0.9), tq / 255.0);
    }
    if (role == 3) {
      l0 = xq;
      r0 = g1q;
      l1 = xp;
      r1 = g1p;
      a = 1.0;
      cl = xa - 0.5;
      cr = xb + 0.5;
    } else {
      float glow = (1.0 - dim) * min(1.0, gm / uK.z) * max(0.0, 1.0 - (sq - 1.0) / uK.w);
      if (glow > 0.01) {
        float e = role == 1 ? 4.0 * sq : 1.5 * sq;
        l0 = xq - e;
        r0 = g1q + e;
        l1 = xp - e;
        r1 = g1p + e;
        a = (role == 1 ? 0.06 : 0.14) * glow;
        cl = xa - e;
        cr = xb + e;
      }
    }
  }
  // trap(): wholly off screen, dropped; an edge wholly off screen pinned just outside it. Then RectBatch.push's test.
  float R = uL + 8.0;
  bool keep = a > 0.0 && !((r0 < -8.0 && r1 < -8.0) || (l0 > R && l1 > R));
  cl = max(-8.0, cl);
  cr = min(R, cr);
  if (l0 < -8.0 && l1 < -8.0) {
    l0 = -8.0;
    l1 = -8.0;
  }
  if (r0 > R && r1 > R) {
    r0 = R;
    r1 = R;
  }
  keep = keep && max(r0, r1) > min(l0, l1) && dy > 0.0;
  E = vec4(l0, r0, l1 - l0, r1 - r0);
  C = vec2(cl, cr);
  if (!keep) a = 0.0;
  return keep;
}
void main() {
  vE0 = vec4(0.0);
  vE1 = vec4(0.0);
  vE2 = vec4(0.0);
  vE3 = vec4(0.0);
  vC01 = vec4(0.0);
  vC23 = vec4(0.0);
  vA = vec4(0.0);
  vCol0 = vec3(0.0);
  vCol1 = vec3(0.0);
  vDash = vec3(0.0);
  vec2 y;
  // A rect among the chords (FanGL.end: the batch's rects and chords in their order, one draw, ToLaD#502; aE.w < 0): RectBatch's
  // twelve floats in aQ, aP, aW, drawn as RECT_VS draws it, as layer 0.
  if (aE.w < -0.5) {
    y = aQ.yw;
    vE0 = vec4(aQ.x, aQ.z, aW.x, aW.y);
    vC01.xy = aW.zw;
    vA.x = aP.a;
    vCol0 = aP.rgb;
    reach(vE0, y.y - y.x);
  } else {
    y = vec2(aQ.w, aQ.w + aP.w);
    float H = aP.w;
    vec4 E;
    vec2 C;
    float a;
    vec3 c;
    if (aE.w > 0.5) {
      // (A dashed line: its one trapezoid as layer 0, its dashes there. Its run along the line from y0's phase:
      // s(p) = phase + (p - (xq, y0)).(d, 1) / sq, the line's direction (d, 1) / sq.)
      if (layer(3, E, C, a, c)) {
        vE0 = E;
        vC01.xy = C;
        vA.x = a;
        vCol0 = c;
        reach(E, H);
        float d = aE.x / H;
        float sq = sqrt(1.0 + d * d);
        vDash = vec3(aE.w - 1.0 - (aQ.x * d + y.x) / sq, d / sq, 1.0 / sq);
      }
    } else {
      if (layer(0, E, C, a, c)) {
        vE0 = E;
        vC01.xy = C;
        vA.x = a;
        vCol0 = c;
        reach(E, H);
      }
      if (layer(1, E, C, a, c)) {
        vE1 = E;
        vC01.zw = C;
        vA.y = a;
        vCol1 = c;
        reach(E, H);
      }
      if (layer(2, E, C, a, c)) {
        vE2 = E;
        vC23.xy = C;
        vA.z = a;
        vCol1 = c;
        reach(E, H);
      }
      if (layer(3, E, C, a, c)) {
        vE3 = E;
        vC23.zw = C;
        vA.w = a;
        vCol1 = c;
        reach(E, H);
      }
    }
  }
  vY = y;
  if (!(qHi > qLo) || !(y.y > y.x)) {
    gl_Position = vec4(2.0, 2.0, 0.0, 1.0);
    return;
  }
  vec2 p = mix(vec2(qLo, y.x), vec2(qHi, y.y), corner);
  gl_Position = vec4(p.x / uView.x * 2.0 - 1.0, 1.0 - p.y / uView.y * 2.0, 0.0, 1.0);
}`;

// A chord's layers (SEG_VS) composited over each other in their order, each with RECT_FS's coverage, its dashes on layer 0.
const SEG_FS = /* glsl */ `#version 300 es
precision highp float;
// The pixel's centre in CSS px (ToLaD#614): from gl_FragCoord, where the rasterizer puts it, the vertex shaders' mapping
// undone, not an interpolated position. (Interpolated, it strays with the quad's vertices as the GPU snaps them, up to a
// tenth of a px on SwiftShader: a quad's size would change its edges' shading.)
uniform vec2 uView;
uniform vec2 uDev;
vec2 vP;
flat in vec4 vE0;
flat in vec4 vE1;
flat in vec4 vE2;
flat in vec4 vE3;
flat in vec4 vC01;
flat in vec4 vC23;
flat in vec4 vA;
flat in vec3 vCol0;
flat in vec3 vCol1;
flat in vec2 vY;
flat in vec3 vDash;
out vec4 o;
const float DASH_ON = ${DASH_ON.toFixed(3)};
const float DASH_P = ${DASH_PERIOD.toFixed(3)};
// (RECT_FS's coverage of this pixel by a layer with edges E and clip C, step for step.)
float cover(vec4 E, vec2 C) {
  float H = max(1e-6, vY.y - vY.x);
  float t = clamp((vP.y - vY.x) / H, 0.0, 1.0);
  float xl = E.x + E.z * t;
  float xr = E.y + E.w * t;
  if (C.y > C.x) {
    xl = max(xl, C.x);
    xr = min(xr, C.y);
  }
  float sk = max(abs(E.z), abs(E.w));
  float hw = 0.5 * clamp(sk / H, 1.0, max(3.0, sk));
  return clamp(min(vP.x + hw, xr) - max(vP.x - hw, xl), 0.0, 2.0 * hw) / (2.0 * hw);
}
void main() {
  vP = uView * vec2(gl_FragCoord.x / uDev.x, 1.0 - gl_FragCoord.y / uDev.y);
  vec4 q = vec4(0.0);
  if (vA.x > 0.0) {
    float a = vA.x * cover(vE0, vC01.xy);
    if (vDash.z > 0.0) {
      float m = mod(vDash.x + vP.x * vDash.y + vP.y * vDash.z, DASH_P);
      float h = 0.5 * (abs(vDash.y) + vDash.z);
      float on = clamp(min(m + h, DASH_ON) - max(m - h, 0.0), 0.0, 2.0 * h) + clamp(min(m + h, DASH_P + DASH_ON) - max(m - h, DASH_P), 0.0, 2.0 * h);
      a *= on / (2.0 * h);
    }
    q = vec4(vCol0 * a, a);
  }
  // (Each layer over those before it, as the blend (ONE, ONE_MINUS_SRC_ALPHA) would lay it.)
  if (vA.y > 0.0) {
    float a = vA.y * cover(vE1, vC01.zw);
    q = vec4(vCol1 * a, a) + q * (1.0 - a);
  }
  if (vA.z > 0.0) {
    float a = vA.z * cover(vE2, vC23.xy);
    q = vec4(vCol1 * a, a) + q * (1.0 - a);
  }
  if (vA.w > 0.0) {
    float a = vA.w * cover(vE3, vC23.zw);
    q = vec4(vCol1 * a, a) + q * (1.0 - a);
  }
  o = q;
}`;

function compile(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram()!;
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vs],
    [gl.FRAGMENT_SHADER, fs],
  ] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`shader: ${gl.getShaderInfoLog(s)}`);
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`link: ${gl.getProgramInfoLog(p)}`);
  return p;
}

/** Growable typed arrays for one frame's instances. */
export class RectBatch {
  f = new Float32Array(12 * 256);
  n = 0;
  /**
   * A rectangle [x0, x1] × [y0, y1] (CSS px) in colour (r, g, b 0–1, alpha);
   * with (dl, dr), a trapezoid: its left and right edges shifted by dl and dr
   * at y1 (straight between); with cl < cr, clipped to [cl, cr] in x.
   */
  push(x0: number, y0: number, x1: number, y1: number, r: number, g: number, b: number, a: number, dl = 0, dr = 0, cl = 0, cr = 0): void {
    if (!(Math.max(x1, x1 + dr) > Math.min(x0, x0 + dl)) || !(y1 > y0) || a <= 0) return;
    if ((this.n + 1) * 12 > this.f.length) {
      const nf = new Float32Array(this.f.length * 2);
      nf.set(this.f);
      this.f = nf;
    }
    const o = this.n * 12;
    this.f[o] = x0;
    this.f[o + 1] = y0;
    this.f[o + 2] = x1;
    this.f[o + 3] = y1;
    this.f[o + 4] = r;
    this.f[o + 5] = g;
    this.f[o + 6] = b;
    this.f[o + 7] = a;
    this.f[o + 8] = dl;
    this.f[o + 9] = dr;
    this.f[o + 10] = cl;
    this.f[o + 11] = cr;
    this.n++;
  }
}

/** The lanes' colours and constants SEG_VS reads (view.ts sets them: one source). */
export interface ChordStyle {
  gray: readonly number[];
  grayDark: readonly number[];
  green: readonly number[];
  greenDark: readonly number[];
  /** laneDim's wide and narrow dims, GLOW_W, GLOW_LEAN. */
  k: readonly [number, number, number, number];
  /** The estimate kinds' colours (ToLaD#615), 0–1 rgb, by index 1 to 4 (SegBatch.push's `kind`); index 0 unused. */
  kinds: readonly (readonly number[])[];
}

/** Floats a chord takes (SEG_VS's four attributes). */
export const SEG_F = 16;

/** Growable typed arrays for one frame's chords (SEG_VS): per chord its rows' edges and widths, its height and lean, its kind. */
export class SegBatch {
  f = new Float32Array(SEG_F * 256);
  n = 0;
  /**
   * Rows q (top, y0) and p (bottom, y1): left edge, width and green width (px); gray: its gray lane drawn; dim: its styled
   * stretch's (under 1); kind: a marked stretch's kind (ToLaD#615, ChordStyle.kinds' index, 0 none) and how far its living
   * lanes take that colour (0–1). (Packed whole into one float: gray + 2 kind + 16 round(255 share).)
   */
  push(xq: number, wq: number, gq: number, y0: number, xp: number, wp: number, gp: number, y1: number, gray: boolean, dim: number, kind = 0, share = 0): void {
    if ((this.n + 1) * SEG_F > this.f.length) {
      const nf = new Float32Array(this.f.length * 2);
      nf.set(this.f);
      this.f = nf;
    }
    const f = this.f;
    const o = this.n * SEG_F;
    f[o] = xq;
    f[o + 1] = xq + wq;
    f[o + 2] = xq + gq;
    f[o + 3] = y0;
    f[o + 4] = xp;
    f[o + 5] = xp + wp;
    f[o + 6] = xp + gp;
    f[o + 7] = y1 - y0;
    f[o + 8] = wq;
    f[o + 9] = gq;
    f[o + 10] = wp;
    f[o + 11] = gp;
    f[o + 12] = xp + wp / 2 - xq - wq / 2;
    const q = kind > 0 ? Math.round(Math.min(1, Math.max(0, share)) * 255) : 0;
    f[o + 13] = (gray ? 1 : 0) + (q > 0 ? 2 * kind + 16 * q : 0);
    f[o + 14] = dim;
    f[o + 15] = 0;
    this.n++;
  }

  /**
   * A dashed line's chord (ToLaD#565): its centre at rows q (top, y0) and p (bottom, y1), green (`live`) or gray, its
   * dash's phase at y0 (px along it from where a dash starts, 0 to DASH_PERIOD). SEG_VS draws it DASH_W across.
   */
  dash(cq: number, y0: number, cp: number, y1: number, live: boolean, phase: number): void {
    if ((this.n + 1) * SEG_F > this.f.length) {
      const nf = new Float32Array(this.f.length * 2);
      nf.set(this.f);
      this.f = nf;
    }
    const f = this.f;
    const o = this.n * SEG_F;
    const g = live ? 1 : 0;
    f[o] = cq;
    f[o + 1] = cq;
    f[o + 2] = cq;
    f[o + 3] = y0;
    f[o + 4] = cp;
    f[o + 5] = cp;
    f[o + 6] = cp;
    f[o + 7] = y1 - y0;
    f[o + 8] = 0;
    f[o + 9] = g;
    f[o + 10] = 0;
    f[o + 11] = g;
    f[o + 12] = cp - cq;
    f[o + 13] = 1;
    f[o + 14] = 0;
    f[o + 15] = 1 + phase;
    this.n++;
  }

  /** Dashed chord j (dash()) green: the line it draws holds a living one's too (view.ts drawDashes, dashed.ts DashRows). */
  liven(j: number): void {
    const o = j * SEG_F;
    this.f[o + 9] = this.f[o + 11] = 1;
  }
}

/**
 * One frame's instances: the rects under the text (the lanes' chords among them, sent as chords: lanes()) and over
 * them. The chords keep their place among the rects: `cuts` holds, per run of chords, [under.n, segs.n] where it starts.
 */
export class Batches {
  /** The lanes; over them, lines that must stay on top (grid, "now"). */
  readonly under = new RectBatch();
  readonly over = new RectBatch();
  readonly segs = new SegBatch();
  readonly cuts: number[] = [];

  begin(): void {
    this.under.n = 0;
    this.over.n = 0;
    this.segs.n = 0;
    this.cuts.length = 0;
  }

  /** The chords' batch, for chords drawn after the rects pushed so far (a new run if rects came since the last chord). */
  lanes(): SegBatch {
    const C = this.cuts;
    if (!C.length || C[C.length - 2] !== this.under.n) C.push(this.under.n, this.segs.n);
    return this.segs;
  }
  /**
   * The rects under and the chords as one batch, in the order drawn (ToLaD#502: FanGL draws it at once, SEG_VS; expandChords
   * spreads it): a chord as it is, a rect as its twelve floats and then 0, 0, 0, -1 (aE.w < 0: a rect). Into `all`; how many.
   */
  all = new Float32Array(SEG_F * 256);
  merged(): number {
    const C = this.cuts;
    const U = this.under.f;
    const n = this.under.n + this.segs.n;
    if (n * SEG_F > this.all.length) this.all = new Float32Array(Math.max(n * SEG_F, 2 * this.all.length));
    const A = this.all;
    let m = 0;
    const rects = (a: number, b: number) => {
      for (let i = a; i < b; i++, m++) {
        const o = SEG_F * m;
        for (let q = 0; q < 12; q++) A[o + q] = U[12 * i + q];
        A[o + 12] = 0;
        A[o + 13] = 0;
        A[o + 14] = 0;
        A[o + 15] = -1;
      }
    };
    let u = 0;
    for (let k = 0; k < C.length; k += 2) {
      rects(u, C[k]);
      u = Math.max(u, C[k]);
      const e = k + 2 < C.length ? C[k + 3] : this.segs.n;
      A.set(this.segs.f.subarray(SEG_F * C[k + 1], SEG_F * e), SEG_F * m);
      m += e - C[k + 1];
    }
    rects(u, this.under.n);
    return m;
  }
}

/**
 * SEG_VS in JS (ToLaD#502): the batches' rects with every chord spread into its trapezoids, in the order drawn, into
 * `out`: what the GPU draws, for the tests. Its arithmetic is the shader's (float32 inputs, double steps).
 */
export function expandChords(b: Batches, L: number, st: ChordStyle, out: RectBatch): RectBatch {
  out.n = 0;
  const copy = (U: Float32Array, o: number) => {
    out.push(U[o], U[o + 1], U[o + 2], U[o + 3], U[o + 4], U[o + 5], U[o + 6], U[o + 7], U[o + 8], U[o + 9], U[o + 10], U[o + 11]);
  };
  const laneDim = (px: number) => {
    const t = Math.min(1, Math.max(0, (px - 2) / 8));
    return st.k[0] + (st.k[1] - st.k[0]) * (1 - t * t * (3 - 2 * t));
  };
  const mixc = (A: readonly number[], B: readonly number[], t: number) => A.map((a, k) => Math.floor((a * (1 - t) + B[k] * t) * 255 + 0.5) / 255);
  const R = L + 8;
  const trap = (l0: number, r0: number, l1: number, r1: number, y0: number, y1: number, c: number[], a: number, cl: number, cr: number) => {
    if (!(a > 0) || (r0 < -8 && r1 < -8) || (l0 > R && l1 > R)) return;
    cl = Math.max(-8, cl);
    cr = Math.min(R, cr);
    if (l0 < -8 && l1 < -8) l0 = l1 = -8;
    if (r0 > R && r1 > R) r0 = r1 = R;
    out.push(l0, y0, r0, y1, c[0], c[1], c[2], a, l1 - l0, r1 - r0, cl, cr);
  };
  const chord = (F: Float32Array, o: number) => {
    const [xq, rq, eq, y0, xp, rp, ep, dy, wq, gq, wp, gp, dc, gkq, dim, ph] = F.subarray(o, o + 16);
    // (SegBatch.push's packing undone, as SEG_VS does.)
    const tq = Math.floor(gkq / 16 + 0.01);
    const gk = gkq - 16 * tq;
    const gray = gk % 2;
    const kind = Math.floor(gk / 2 + 0.01);
    const y1 = y0 + dy;
    if (ph > 0.5) {
      // (A dashed line, SegBatch.dash: one trapezoid DASH_W across, its dashes the fragment's.)
      const sq = Math.sqrt(1 + (dc / dy) ** 2);
      const hw = Number((DASH_W / 2).toFixed(4)) * sq;
      const c = gq > 0 ? mixc(st.green, st.greenDark, laneDim(1) * 0.9) : mixc(st.gray, st.grayDark, laneDim(1) * 0.82);
      trap(xq - hw, xq + hw, xp - hw, xp + hw, y0, y1, c, 1, Math.min(xq - hw, xp - hw) - 0.5, Math.max(xq + hw, xp + hw) + 0.5);
      return;
    }
    const wm = (wq + wp) / 2;
    const gm = (gq + gp) / 2;
    const d = dc / dy;
    const sq = Math.sqrt(1 + d * d);
    const xa = Math.min(xq, xp);
    if (gray > 0.5) {
      const cr = Math.max(wq >= 0.6 ? rq : xq + 0.6, wp >= 0.6 ? rp : xp + 0.6) + 0.5;
      trap(xq, wq >= 0.6 * sq ? rq : xq + 0.6 * sq, xp, wp >= 0.6 * sq ? rp : xp + 0.6 * sq, y0, y1, mixc(st.gray, st.grayDark, laneDim(wm - gm) * 0.82), 1, xa - 0.5, cr);
    }
    if (!(gq > 0 || gp > 0)) return;
    const g1q = gq >= sq ? eq : xq + sq;
    const g1p = gp >= sq ? ep : xp + sq;
    const xb = Math.max(gq >= 1 ? eq : xq + 1, gp >= 1 ? ep : xp + 1);
    let c = mixc(st.green, st.greenDark, laneDim(gm) * 0.9);
    if (kind > 0 && tq > 0) {
      const K = st.kinds[kind];
      c = mixc(
        c,
        mixc(
          K,
          K.map((x) => x * 0.22),
          laneDim(gm) * 0.9,
        ),
        tq / 255,
      );
    }
    const glow = (1 - dim) * Math.min(1, gm / st.k[2]) * Math.max(0, 1 - (sq - 1) / st.k[3]);
    for (const [e, a] of [
      [4 * sq, 0.06],
      [1.5 * sq, 0.14],
    ])
      if (glow > 0.01) trap(xq - e, g1q + e, xp - e, g1p + e, y0, y1, c, a * glow, xa - e, xb + e);
    trap(xq, g1q, xp, g1p, y0, y1, c, 1, xa - 0.5, xb + 0.5);
  };
  // (The batch as FanGL draws it, one list of rects and chords in their order: Batches.merged.)
  const n = b.merged();
  const A = b.all;
  for (let j = 0; j < n; j++) {
    if (A[SEG_F * j + 15] < -0.5) copy(A, SEG_F * j);
    else chord(A, SEG_F * j);
  }
  return out;
}

export class FanGL extends Batches {
  readonly gl: WebGL2RenderingContext;
  private rectProg!: WebGLProgram;
  private rectVao!: WebGLVertexArrayObject;
  private rectBuf!: WebGLBuffer;
  private uView: WebGLUniformLocation | null = null;
  private uDev: WebGLUniformLocation | null = null;
  /** The drawing buffer's size in device px (end), for the fragment shaders' pixel centres. */
  private dev = [1, 1];
  private segProg!: WebGLProgram;
  private segVao!: WebGLVertexArrayObject;
  private segBuf!: WebGLBuffer;
  private segU: Record<string, WebGLUniformLocation | null> = {};
  /** The chords' colours (view.ts). */
  style: ChordStyle | null = null;
  /** Called when a lost context is back, its programs and buffers made again (ToLaD#478): the frame is to be drawn again. */
  onRestored: () => void = () => {};

  constructor(readonly canvas: HTMLCanvasElement) {
    super();
    const gl = canvas.getContext('webgl2', { antialias: false, premultipliedAlpha: true, alpha: true, preserveDrawingBuffer: false });
    if (!gl) throw new Error('No WebGL2');
    this.gl = gl;
    // (A browser drops a background tab's context, ToLaD#478: the default kept, it never comes back. Asked back, it does, empty.)
    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
    canvas.addEventListener('webglcontextrestored', () => {
      this.setup();
      this.onRestored();
    });
    this.setup();
  }

  /** The context lost (a background tab, ToLaD#478): nothing drawn until it is restored. */
  get lost(): boolean {
    return this.gl.isContextLost();
  }

  /** The program and buffers, made on a new context or a restored one (all of a lost context's are gone). */
  private setup(): void {
    const gl = this.gl;
    this.rectProg = compile(gl, RECT_VS, RECT_FS);
    this.uView = gl.getUniformLocation(this.rectProg, 'uView');
    this.uDev = gl.getUniformLocation(this.rectProg, 'uDev');
    const quad = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    this.rectVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.rectVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.rectBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.rectBuf);
    for (let k = 0; k < 3; k++) {
      gl.enableVertexAttribArray(1 + k);
      gl.vertexAttribPointer(1 + k, 4, gl.FLOAT, false, 48, k * 16);
      gl.vertexAttribDivisor(1 + k, 1);
    }
    // (The chords: the same quad, one instance a chord, ToLaD#614.)
    this.segProg = compile(gl, SEG_VS, SEG_FS);
    this.segU = {};
    for (const u of ['uView', 'uDev', 'uL', 'uGray', 'uGrayD', 'uGreen', 'uGreenD', 'uK', 'uKind']) this.segU[u] = gl.getUniformLocation(this.segProg, u);
    this.segVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.segVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.segBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.segBuf);
    for (let k = 0; k < 4; k++) {
      gl.enableVertexAttribArray(1 + k);
      gl.vertexAttribDivisor(1 + k, 1);
    }
    gl.bindVertexArray(null);
  }

  /** Items from..to - 1 of a batch already sent (its buffer bound, its VAO's): its `attrs` vec4s pointed at them, `per` instances each. */
  private range(from: number, to: number, attrs: number, per: number): void {
    if (!(to > from)) return;
    const gl = this.gl;
    const stride = 16 * attrs;
    for (let k = 0; k < attrs; k++) gl.vertexAttribPointer(1 + k, 4, gl.FLOAT, false, stride, from * stride + k * 16);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, (to - from) * per);
  }

  /** Rects from..to - 1 of b, b sent first if `send`. */
  private rects(b: RectBatch, w: number, h: number, from = 0, to = b.n, send = true): void {
    if (!(to > from)) return;
    const gl = this.gl;
    gl.useProgram(this.rectProg);
    gl.uniform2f(this.uView, w, h);
    gl.uniform2f(this.uDev, this.dev[0], this.dev[1]);
    gl.bindVertexArray(this.rectVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.rectBuf);
    if (send) gl.bufferData(gl.ARRAY_BUFFER, b.f.subarray(0, b.n * 12), gl.STREAM_DRAW);
    this.range(from, to, 3, 1);
  }

  /** Chords from..to - 1 (sent), each one quad, its trapezoids made by SEG_VS and composited by SEG_FS. */
  private chords(w: number, h: number, from: number, to: number): void {
    const st = this.style;
    if (!(to > from) || !st) return;
    const gl = this.gl;
    const U = this.segU;
    gl.useProgram(this.segProg);
    gl.uniform2f(U.uView, w, h);
    gl.uniform2f(U.uDev, this.dev[0], this.dev[1]);
    gl.uniform1f(U.uL, this.laneW);
    gl.uniform3fv(U.uGray, st.gray as number[]);
    gl.uniform3fv(U.uGrayD, st.grayDark as number[]);
    gl.uniform3fv(U.uGreen, st.green as number[]);
    gl.uniform3fv(U.uGreenD, st.greenDark as number[]);
    gl.uniform4fv(U.uK, st.k as unknown as number[]);
    if (this.kindsOf !== st.kinds) this.kinds01 = new Float32Array(st.kinds.flatMap((c) => [...c]));
    this.kindsOf = st.kinds;
    gl.uniform3fv(U.uKind, this.kinds01);
    gl.bindVertexArray(this.segVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.segBuf);
    this.range(from, to, SEG_F / 4, 1);
  }
  /** The kinds' colours as uKind takes them, made once a style. */
  private kindsOf: ChordStyle['kinds'] | null = null;
  private kinds01 = new Float32Array(15);
  /** The width the lanes are clipped to (view.ts drawLanes' L: its w), set each frame. */
  laneW = 0;

  /** Draw the frame: lanes, then overlay lines. w, h in CSS px. */
  end(w: number, h: number, dpr: number): void {
    const gl = this.gl;
    if (gl.isContextLost()) return;
    const W = Math.round(w * dpr);
    const H = Math.round(h * dpr);
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W;
      this.canvas.height = H;
    }
    gl.viewport(0, 0, W, H);
    this.dev[0] = W;
    this.dev[1] = H;
    // Transparent: the page's background (a lit gradient) shows through.
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    // (The rects under, the chords' runs among them where they were drawn, then the rects over. With chords, the rects
    // under go in among them, in that order, into one batch drawn by SEG_VS at once (ToLaD#502): a run a switch of
    // program and its draw, and a lizard's screen, its forks' dashed stems between their corners, held ~260 runs.)
    const C = this.cuts;
    if (C.length && this.style) {
      const n = this.merged();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.segBuf);
      gl.bufferData(gl.ARRAY_BUFFER, this.all.subarray(0, n * SEG_F), gl.STREAM_DRAW);
      this.chords(w, h, 0, n);
    } else {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.rectBuf);
      gl.bufferData(gl.ARRAY_BUFFER, this.under.f.subarray(0, this.under.n * 12), gl.STREAM_DRAW);
      if (this.segs.n) {
        gl.bindBuffer(gl.ARRAY_BUFFER, this.segBuf);
        gl.bufferData(gl.ARRAY_BUFFER, this.segs.f.subarray(0, this.segs.n * SEG_F), gl.STREAM_DRAW);
      }
      let u = 0;
      for (let k = 0; k < C.length; k += 2) {
        this.rects(this.under, w, h, u, C[k], false);
        u = Math.max(u, C[k]);
        this.chords(w, h, C[k + 1], k + 2 < C.length ? C[k + 3] : this.segs.n);
      }
      this.rects(this.under, w, h, u, this.under.n, false);
    }
    this.rects(this.over, w, h);
    gl.bindVertexArray(null);
  }

}

/** '#rrggbb' → [r, g, b] in 0–1. */
export function rgb01(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
