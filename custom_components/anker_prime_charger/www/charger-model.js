/**
 * A 3D model of the charger, drawn as SVG from any angle (the 3D card).
 *
 * The model, in millimetres (the real charger: 212 wide, 64 high, 140
 * deep): x to the right, y up, z toward the viewer; the front (the screen
 * and the USB-C ports) faces +z, the right side (the knob and the USB-A
 * ports) +x. The body is a rounded rectangle (the front's outline)
 * stretched back over the depth.
 *
 * Drawing: the model is turned (yaw around y, then pitch around x) and seen
 * from CAMERA_DISTANCE, a gentle perspective. Outlines are projected point by
 * point; small details on a surface (a port, the knob, the screen's text) are
 * drawn in the surface's own 2D coordinates with the transform of the
 * perspective at their place (accurate at their size). Surfaces facing away
 * from the camera are skipped; the rest are drawn back to front, each shaded
 * by how much it faces the light.
 *
 * What belongs to a port (its opening, its power, its cable) carries the
 * port's id (data-port="c1"); with `tappable`, each port also gets an
 * invisible, focusable area around it and its power (class "hit"), larger
 * than the port so that it is easy to tap. The `hovered` port's area is
 * tinted and its cable outlined: what a tap would open.
 *
 * `controls` add tap areas the same way (data-control="knob"): around the
 * knob, and around two arrows drawn on the glass, near its left and right
 * ends ("left", "right"). The hovered knob glows; a control in `busy` (its
 * command on its way) pulses.
 *
 * The tints (class "highlight") are drawn with their surface, not with the
 * tap areas: a cable in front of one hides it, as it hides the port.
 *
 * Each drawn part has a key ("front", "side-3", "cable-c1"), so Lit moves its
 * elements instead of drawing them anew when the parts are drawn in another
 * order as the charger turns. The tap areas are drawn last, outside of the
 * parts (invisible: their order doesn't show), so they are never moved: a
 * focused one stays focused (a moved element loses the focus).
 */
import { css, repeat, svg } from "./lib/lit-all.js";
import { SCREEN } from "./charger-screensaver.js";

// The body
const W = 212;
const H = 64;
const D = 140;
const RADIUS = 10; // of the front's corners
const CORNER_STEPS = 5;

// The front: glass, screen text, USB-C ports (2D: u right, v down, mm)
const GLASS = { inset: 6, radius: 6 };
const USB_C = { ids: ["c1", "c2", "c3", "c4"], gap: 35, v: H - 12, width: 20, height: 5.5 };
// The power page: the total output; each USB-C port's power, just above it
// (whatever the screen shows; the USB-A ports': SIDE_POWER)
const POWER_PAGE = { total: H * 0.36, port: H - 21 };
// A port's page (the 3D card's arrows), the glass to itself (no USB-C port's
// power above its port): the port's name, large, on the left; its power, and
// its voltage and current in a smaller line under it, on the right; all
// vertically centred on the glass above the USB-C ports (its 6-46)
const PORT_PAGE = { name: 54, values: 128, middle: 26 };
PORT_PAGE.power = PORT_PAGE.middle - 6;
PORT_PAGE.detail = PORT_PAGE.middle + 11;
// The display under the glass (2.4:1, as its 480 x 200 pixels), above the
// ports: where the clock screensaver is drawn
const DISPLAY = { width: 84, height: 35, v: 9 };
DISPLAY.u = (W - DISPLAY.width) / 2;
// The right side (2D: u from the front edge to the back, v down)
const KNOB = { u: 25, v: H * 0.55, radius: 11, height: 6 };
const USB_A = { ids: ["a1", "a2"], u: [67, 104], v: H * 0.55, width: 22, height: 9 };
// Each USB-A port's power, on the side just above it
const SIDE_POWER = { v: USB_A.v - 13 };
// The arrows on the glass, near its left and right ends (their centres)
const ARROWS = {
  left: { u: GLASS.inset + 10, pointing: -1 },
  right: { u: W - GLASS.inset - 10, pointing: 1 },
  // the glass's middle (it spans 5-59)
  v: H / 2,
  size: 4.5,
};
// The tap areas: from above a port's power to below the port (2D, mm)
const HIT = {
  front: { width: USB_C.gap - 3, top: POWER_PAGE.port - 6, bottom: H - 3 },
  side: { width: 34, top: SIDE_POWER.v - 6, bottom: USB_A.v + USB_A.height / 2 + 4 },
  // the arrows': beside the USB-C ports' (C1's starts at 37), the glass's
  // height but for a 2 mm margin (it spans 5-59)
  arrow: { width: 18, top: GLASS.inset + 1, bottom: H - GLASS.inset - 1 },
  knob: { radius: KNOB.radius + 4 },
};
// Plugs (like Apple's braided cables): a soft white housing with rounded
// edges, out of a thin metal collar; its size around the port, length,
// narrowing (USB-C a little; USB-A not: a box); then the braided cord
const PLUG = {
  margin: 2,
  collar: 1.5,
  length: { usb_c: 26, usb_a: 28 },
  // corners, as a share of the housing's smaller half-size: USB-C rounded,
  // USB-A almost square
  roundness: { usb_c: 0.75, usb_a: 0.25 },
  taper: { usb_c: 0.94, usb_a: 1 },
  steps: 4,
};
const CORD = { width: 6.5, reach: 85 };

// The view (SVG units: mm at the model's centre), the camera's distance from
// the centre (smaller: stronger perspective), the light (view space: top left)
const VIEW_BOX = { width: 360, height: 220 };

/** The view box at `zoom` (1: the whole charger; larger: nearer), centred. */
function viewBox(zoom) {
  const width = VIEW_BOX.width / zoom;
  const height = VIEW_BOX.height / zoom;
  return `${-width / 2} ${-height / 2} ${width} ${height}`;
}
const CAMERA_DISTANCE = 650;
const LIGHT = normalize([-0.45, 0.75, 0.55]);

// Colours (r, g, b)
const COLOURS = {
  body: [196, 201, 206],
  glass: "#0b0e12",
  plug: [244, 245, 246],
  collar: [176, 182, 188],
  cord: [236, 238, 240],
  knob: [208, 212, 216],
};

function normalize([x, y, z]) {
  const length = Math.hypot(x, y, z);
  return [x / length, y / length, z / length];
}
const plus = ([x, y, z], [dx, dy, dz], k = 1) => [x + dx * k, y + dy * k, z + dz * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const average = (list) =>
  list.reduce((sum, p) => plus(sum, p, 1 / list.length), [0, 0, 0]);

/** The view: turns model points and vectors, gives their place on screen. */
function viewer(yaw, pitch) {
  const a = (yaw * Math.PI) / 180;
  const b = (pitch * Math.PI) / 180;
  const [ca, sa, cb, sb] = [Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b)];
  /** A model vector in view space: x right, y up, z toward the viewer. */
  const turn = ([x, y, z]) => {
    const x1 = x * ca + z * sa;
    const z1 = -x * sa + z * ca;
    return [x1, y * cb - z1 * sb, y * sb + z1 * cb];
  };
  /** On screen (x right, y down) and how near (larger: nearer). */
  const project = (point) => {
    const [x, y, z] = turn(point);
    const scale = CAMERA_DISTANCE / (CAMERA_DISTANCE - z);
    return [x * scale, -y * scale, z];
  };
  return {
    project,
    /** "x,y" of model points, for an SVG polygon or path. */
    screen: (list) => list.map((p) => project(p).slice(0, 2).join(",")).join(" "),
    /** Whether a surface at `point` facing `normal` is seen by the camera. */
    facing: (normal, point) => {
      const toCamera = plus([0, 0, CAMERA_DISTANCE], turn(point), -1);
      return dot(turn(normal), toCamera) > 1e-6;
    },
    /** A colour lit by the light, by the direction its surface faces. */
    shade: (rgb, normal) => {
      const k = 0.62 + 0.45 * Math.max(0, dot(turn(normal), LIGHT));
      return `rgb(${rgb.map((c) => Math.min(255, Math.round(c * k))).join(",")})`;
    },
  };
}

/**
 * A flat surface: its corner (`origin`), its 2D axes in the model (`u`, `v`,
 * unit vectors) and the direction it faces (`normal`).
 */
function surface(origin, u, v, normal) {
  return { origin, u, v, normal };
}

/** A point of a surface (2D u, v; `out` above it), in the model. */
const at = (s, u, v, out = 0) => plus(plus(plus(s.origin, s.u, u), s.v, v), s.normal, out);

/**
 * The SVG transform drawing a surface's 2D coordinates as seen around (u, v)
 * (`out` above the surface): the perspective there, for a small detail.
 */
function placement(view, s, u, v, out = 0) {
  const [e, f] = view.project(at(s, u, v, out));
  const [ux, uy] = view.project(at(s, u + 1, v, out));
  const [vx, vy] = view.project(at(s, u, v + 1, out));
  const [a, b, c, d] = [ux - e, uy - f, vx - e, vy - f];
  return `matrix(${a} ${b} ${c} ${d} ${e - a * u - c * v} ${f - b * u - d * v})`;
}

/**
 * The points around a rounded rectangle, `steps` per corner: `corners` are
 * the corners' centres and the direction (degrees) each arc starts at, `r`
 * their radius, `turn` +1 or -1 (the way the arcs go). Each point with the
 * direction it faces ([cos, sin] of its angle).
 */
function roundedCorners(corners, r, steps, turn = 1) {
  const points = [];
  for (const [cx, cy, start] of corners) {
    for (let i = 0; i <= steps; i++) {
      const angle = ((start + (turn * 90 * i) / steps) * Math.PI) / 180;
      const [dx, dy] = [Math.cos(angle), Math.sin(angle)];
      points.push({ x: cx + r * dx, y: cy + r * dy, dx, dy });
    }
  }
  return points;
}

/** A rounded rectangle's outline (2D points, y down), corners of `r`. */
function roundedRect(x, y, width, height, r) {
  const corners = [
    [x + width - r, y + r, -90],
    [x + width - r, y + height - r, 0],
    [x + r, y + height - r, 90],
    [x + r, y + r, 180],
  ];
  return roundedCorners(corners, r, CORNER_STEPS).map((p) => [p.x, p.y]);
}

const FRONT = surface([-W / 2, H / 2, D / 2], [1, 0, 0], [0, -1, 0], [0, 0, 1]);
const BACK = surface([W / 2, H / 2, -D / 2], [-1, 0, 0], [0, -1, 0], [0, 0, -1]);
const RIGHT = surface([W / 2, H / 2, D / 2], [0, 0, -1], [0, -1, 0], [1, 0, 0]);
const FACE_OUTLINE = roundedRect(0, 0, W, H, RADIUS);

/** The front's outline in the x-y plane (clockwise from the top right), with
 * the direction each point faces. */
function outline() {
  // each corner's centre, and the direction its arc starts at (degrees)
  const corners = [
    [W / 2 - RADIUS, H / 2 - RADIUS, 90], // top right: from up to right
    [W / 2 - RADIUS, -H / 2 + RADIUS, 0], // bottom right: right to down
    [-W / 2 + RADIUS, -H / 2 + RADIUS, -90], // bottom left: down to left
    [-W / 2 + RADIUS, H / 2 - RADIUS, -180], // top left: left to up
  ];
  return roundedCorners(corners, RADIUS, CORNER_STEPS, -1).map((p) => ({
    point: [p.x, p.y],
    normal: [p.dx, p.dy, 0],
  }));
}
const OUTLINE = outline();

/** The body's sides: strips around the outline, from the front to the back. */
function bodySides(view) {
  return OUTLINE.map(({ point, normal }, i) => {
    const next = OUTLINE[(i + 1) % OUTLINE.length];
    const facing = normalize(plus(normal, next.normal));
    const corners = [
      [...point, D / 2],
      [...next.point, D / 2],
      [...next.point, -D / 2],
      [...point, -D / 2],
    ];
    const middle = average(corners);
    if (!view.facing(facing, middle)) return null;
    const colour = view.shade(COLOURS.body, facing);
    return {
      key: `side-${i}`,
      depth: view.project(middle)[2],
      draw: svg`<polygon points=${view.screen(corners)} fill=${colour} stroke=${colour}
        stroke-width="0.6" stroke-linejoin="round" />`,
    };
  }).filter(Boolean);
}

/** A flat face of the body (its outline, then `details`), if seen. */
function face(view, key, s, details) {
  const middle = at(s, W / 2, H / 2);
  if (!view.facing(s.normal, middle)) return null;
  const outline = FACE_OUTLINE.map(([u, v]) => at(s, u, v));
  return {
    key,
    depth: view.project(middle)[2],
    draw: svg`<polygon points=${view.screen(outline)} fill=${view.shade(COLOURS.body, s.normal)} />
      ${details}`,
  };
}

/** A port's opening on a surface, centred at (u, v). */
function port(view, s, id, u, v, width, height, radius, active) {
  // on the side's metal (not the front's glass): a dark rim
  const classes = ["port", active ? "active" : "", s === RIGHT ? "side" : ""];
  return svg`<rect
    class=${classes.join(" ")}
    data-port=${id}
    transform=${placement(view, s, u, v)}
    x=${u - width / 2} y=${v - height / 2} width=${width} height=${height} rx=${radius}
  />`;
}

/** A port's tap area on a surface, around (u, v) from `top` to `bottom`. */
function hitArea(view, s, id, u, { width, top, bottom }, label) {
  const v = (top + bottom) / 2;
  return svg`<rect
    class="hit"
    data-port=${id}
    tabindex="0"
    role="button"
    aria-label=${label(id.toUpperCase())}
    transform=${placement(view, s, u, v)}
    x=${u - width / 2} y=${top} width=${width} height=${bottom - top} rx="3"
  />`;
}

/** A control's tap area: around the knob's top, or around an arrow. */
function controlArea(view, control) {
  if (control.id === "knob") {
    return svg`<circle
      class="hit"
      data-control="knob"
      tabindex="0"
      role="button"
      aria-label=${control.label}
      transform=${placement(view, RIGHT, KNOB.u, KNOB.v, KNOB.height)}
      cx=${KNOB.u} cy=${KNOB.v} r=${HIT.knob.radius}
    />`;
  }
  const { u } = ARROWS[control.id];
  const { width, top, bottom } = HIT.arrow;
  return svg`<rect
    class="hit"
    data-control=${control.id}
    tabindex="0"
    role="button"
    aria-label=${control.label}
    aria-disabled=${control.disabled ? "true" : "false"}
    transform=${placement(view, FRONT, u, (top + bottom) / 2)}
    x=${u - width / 2} y=${top} width=${width} height=${bottom - top} rx="4"
  />`;
}

/** How a tap area shows: "hover" (under the mouse, or the port whose page
 * the screen shows: `shown`), "busy" (its command on its way), both, or ""
 * (not at all). */
function marking(id, hovered, busy, shown) {
  return [id === hovered || id === shown ? "hover" : "", busy.has(id) ? "busy" : ""].filter(Boolean).join(" ");
}

/** A tap area's tint on its surface, around (u, v) from `top` to `bottom`. */
function highlight(view, s, u, { width, top, bottom }, classes) {
  const v = (top + bottom) / 2;
  return svg`<rect
    class="highlight ${classes}"
    transform=${placement(view, s, u, v)}
    x=${u - width / 2} y=${top} width=${width} height=${bottom - top} rx="4"
  />`;
}

/** The front's tints: the USB-C ports' (on a port's page, `shown`, lower:
 * no power above the port, the page's text there) and the arrows'. */
function frontHighlights(view, hovered, busy, shown) {
  const tints = [];
  const box = shown ? { ...HIT.front, top: PORT_PAGE.detail + 6 } : HIT.front;
  USB_C.ids.forEach((id, i) => {
    const classes = marking(id, hovered, busy, shown);
    if (classes) tints.push(highlight(view, FRONT, W / 2 + (i - 1.5) * USB_C.gap, box, classes));
  });
  for (const id of ["left", "right"]) {
    const classes = marking(id, hovered, busy);
    if (classes) tints.push(highlight(view, FRONT, ARROWS[id].u, HIT.arrow, classes));
  }
  return tints;
}

/** The display's content (480 x 200), drawn in its place on the front. */
function display(view, content) {
  const k = DISPLAY.width / SCREEN.width;
  const centre = placement(view, FRONT, DISPLAY.u + DISPLAY.width / 2, DISPLAY.v + DISPLAY.height / 2);
  return svg`<g transform=${centre}>
    <g transform="translate(${DISPLAY.u} ${DISPLAY.v}) scale(${k})">${content}</g>
  </g>`;
}

/** Text on the front, centred at (u, v) (`port`: the port it belongs to). */
function frontText(view, cls, u, v, value, port = "") {
  return svg`<text class=${cls} data-port=${port} transform=${placement(view, FRONT, u, v)}
    x=${u} y=${v}>${value}</text>`;
}

/** What the screen shows (see chargerModel's `screen`), drawn on the glass,
 * dimmed by its brightness (20-100 %; less than the charger dims, so that it
 * stays readable). A note isn't dimmed; a long one is written smaller. */
function screenContent(view, screen, brightness) {
  if (screen.mode === "off") return "";
  if (screen.mode === "note") {
    return frontText(view, screen.small ? "screen small" : "screen", W / 2, POWER_PAGE.total, screen.text);
  }
  let content;
  if (screen.mode === "clock") content = display(view, screen.content);
  else if (screen.mode === "port") {
    content = svg`${frontText(view, "screen name", PORT_PAGE.name, PORT_PAGE.middle, screen.name)}
      ${frontText(view, "screen", PORT_PAGE.values, PORT_PAGE.power, screen.power)}
      ${frontText(view, "screen small", PORT_PAGE.values, PORT_PAGE.detail, screen.detail)}`;
  } else content = frontText(view, "screen", W / 2, POWER_PAGE.total, screen.total);
  if (brightness === null || brightness === undefined) return content;
  const level = Math.max(0, Math.min(1, (brightness - 20) / 80));
  return svg`<g opacity=${(0.5 + 0.5 * level).toFixed(2)}>${content}</g>`;
}

/** The arrows on the glass, for the controls "left" and "right". */
function arrows(view, controls) {
  return controls
    .filter((control) => ARROWS[control.id])
    .map((control) => {
      const { u, pointing } = ARROWS[control.id];
      const v = ARROWS.v;
      const k = ARROWS.size;
      const back = u - (pointing * k) / 2;
      const tip = u + (pointing * k) / 2;
      return svg`<polyline class="arrow ${control.disabled ? "disabled" : ""}" data-control=${control.id}
        transform=${placement(view, FRONT, u, v)} points="${back},${v - k} ${tip},${v} ${back},${v + k}" />`;
    });
}

/** Each USB-C port's power, just above it (over the screen). */
function usbCPower(view, portPower) {
  return USB_C.ids.map((id, i) =>
    portPower?.[id]
      ? frontText(view, "port-power", W / 2 + (i - 1.5) * USB_C.gap, POWER_PAGE.port, portPower[id], id)
      : "",
  );
}

function frontFace(view, inUse, screen, portPower, controls, brightness, hovered, busy, shown) {
  const glass = roundedRect(
    GLASS.inset,
    GLASS.inset - 1,
    W - 2 * GLASS.inset,
    H - 2 * GLASS.inset + 2,
    GLASS.radius,
  ).map(([u, v]) => at(FRONT, u, v));
  const ports = USB_C.ids.map((id, i) =>
    port(view, FRONT, id, W / 2 + (i - 1.5) * USB_C.gap, USB_C.v, USB_C.width, USB_C.height, USB_C.height / 2, inUse.has(id)),
  );
  return face(view, "front", FRONT, svg`
    <polygon class="glass" points=${view.screen(glass)} fill=${COLOURS.glass} />
    ${screenContent(view, screen, brightness)}
    ${arrows(view, controls)}
    ${screen.mode === "port" ? "" : usbCPower(view, portPower)}
    ${ports}
    ${frontHighlights(view, hovered, busy, shown)}
  `);
}

/** The right side's details (its surface is one of the body's strips). */
function rightDetails(view, inUse, portPower, hovered, busy, shown) {
  const middle = at(RIGHT, D / 2, H / 2);
  if (!view.facing(RIGHT.normal, middle)) return null;
  // the knob: discs stacked out from the side (its edge), then its top (and
  // its tint, under the mouse or while its command is on its way)
  const knob = [];
  const edge = view.shade(COLOURS.knob.map((c) => c * 0.7), RIGHT.normal);
  for (let out = 0; out < KNOB.height; out += 0.5) {
    knob.push(svg`<circle transform=${placement(view, RIGHT, KNOB.u, KNOB.v, out)}
      cx=${KNOB.u} cy=${KNOB.v} r=${KNOB.radius} fill=${edge} />`);
  }
  const top = placement(view, RIGHT, KNOB.u, KNOB.v, KNOB.height);
  knob.push(svg`<circle transform=${top} cx=${KNOB.u} cy=${KNOB.v} r=${KNOB.radius}
      fill=${view.shade(COLOURS.knob, RIGHT.normal)} />
    <circle transform=${top} cx=${KNOB.u} cy=${KNOB.v} r=${KNOB.radius - 1.2}
      fill="url(#knob-top)" />
    <circle class="knob-tint" transform=${top} cx=${KNOB.u} cy=${KNOB.v} r=${KNOB.radius} />`);
  const ports = USB_A.ids.map((id, i) =>
    port(view, RIGHT, id, USB_A.u[i], USB_A.v, USB_A.width, USB_A.height, 0.8, inUse.has(id)),
  );
  const power = USB_A.ids.map((id, i) => {
    const value = portPower?.[id];
    if (!value) return "";
    const u = USB_A.u[i];
    return svg`<text class="side-power" data-port=${id} transform=${placement(view, RIGHT, u, SIDE_POWER.v)}
      x=${u} y=${SIDE_POWER.v}>${value}</text>`;
  });
  const tints = USB_A.ids.map((id, i) => {
    const classes = marking(id, hovered, busy, shown);
    return classes ? highlight(view, RIGHT, USB_A.u[i], HIT.side, classes) : "";
  });
  return {
    key: "right",
    // just in front of the side, so drawn over it
    depth: view.project(middle)[2] + 0.01,
    draw: svg`${ports}${power}${tints}<g class="knob ${marking("knob", hovered, busy)}">${knob}</g>`,
  };
}

/**
 * A rounded rectangle around (0, 0), ± w and ± h, corners of `r`: points
 * going around, each with the direction it faces (2D: du, dv).
 */
function roundedProfile(w, h, r) {
  const corners = [
    [w - r, -h + r, -90],
    [w - r, h - r, 0],
    [-w + r, h - r, 90],
    [-w + r, -h + r, 180],
  ];
  return roundedCorners(corners, r, PLUG.steps).map((p) => ({ u: p.x, v: p.y, du: p.dx, dv: p.dy }));
}

/**
 * A rounded block out of surface `s` at (u, v): `profile` from `from` to
 * `to` above the surface, narrowing to `taper` at its end. Its faces seen
 * from the viewer, shaded from `colour` (a strip per profile step, so its
 * rounded edges shade smoothly), and its end.
 */
function roundedBlock(view, s, u, v, profile, from, to, taper, colour) {
  const ring = (out, k) => profile.map((p) => at(s, u + p.u * k, v + p.v * k, out));
  const base = ring(from, 1);
  const end = ring(to, taper);
  const faces = [];
  profile.forEach((p, i) => {
    const j = (i + 1) % profile.length;
    const q = profile[j];
    const normal = normalize(plus(plus([0, 0, 0], s.u, p.du + q.du), s.v, p.dv + q.dv));
    const quad = [base[i], base[j], end[j], end[i]];
    if (!view.facing(normal, average(quad))) return;
    const shade = view.shade(colour, normal);
    faces.push(svg`<polygon points=${view.screen(quad)} fill=${shade} stroke=${shade}
      stroke-width="0.5" stroke-linejoin="round" />`);
  });
  if (view.facing(s.normal, at(s, u, v, to))) {
    const shade = view.shade(colour, s.normal);
    faces.push(svg`<polygon points=${view.screen(end)} fill=${shade} stroke=${shade}
      stroke-width="0.5" stroke-linejoin="round" />`);
  }
  return faces;
}

/**
 * A plug of `kind` ("usb_c", "usb_a") in a port of surface `s` at (u, v),
 * `width` x `height` on the surface: the metal collar, then the white
 * housing. Its faces (those seen, nearest last) and where its end is.
 */
function plugAt(view, s, kind, u, v, width, height) {
  const w = width / 2 + PLUG.margin;
  const h = height / 2 + PLUG.margin;
  const length = PLUG.length[kind];
  const radius = Math.max(1.2, Math.min(w, h) * PLUG.roundness[kind]);
  const housing = roundedProfile(w, h, radius);
  const collar = roundedProfile(w - 1, h - 1, Math.max(0.5, radius - 1));
  const faces = [
    ...roundedBlock(view, s, u, v, collar, 0, PLUG.collar, 1, COLOURS.collar),
    ...roundedBlock(view, s, u, v, housing, PLUG.collar, length, PLUG.taper[kind], COLOURS.plug),
  ];
  return { faces, end: at(s, u, v, length), centre: at(s, u, v, length / 2) };
}

/**
 * A braided cord from a plug's end: straight out, then down to the desk,
 * onward. Drawn as a round tube, shaded like the plugs: its shadowed edges
 * (the cord's colour, darker), the cord, two rows of faint short dashes that
 * cross like a braid, then a soft light along its top.
 */
function cord(view, start, out, spread) {
  const desk = -H / 2 + CORD.width / 2;
  const p1 = plus(start, out, 25);
  const p3 = plus(plus([start[0], desk, start[2]], out, CORD.reach), spread);
  const p2 = plus(p3, out, -35);
  const points = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const m = 1 - t;
    points.push(
      [0, 1, 2].map(
        (k) =>
          m * m * m * start[k] + 3 * m * m * t * p1[k] + 3 * m * t * t * p2[k] + t * t * t * p3[k],
      ),
    );
  }
  const line = view.screen(points);
  const colour = view.shade(COLOURS.cord, [0, 1, 0]);
  const edge = view.shade(
    COLOURS.cord.map((c) => c * 0.78),
    [0, 1, 0],
  );
  return svg`<polyline class="cord-edge" points=${line} stroke=${edge} />
    <polyline class="cord" points=${line} stroke=${colour} />
    <polyline class="braid" points=${line} />
    <polyline class="braid second" points=${line} />
    <polyline class="cord-light" points=${line} />`;
}

// Draw order of the cables: the body sits between them
const AFTER_BODY = 1e6;

/**
 * A cable in a port: plug and cord. When the port's side faces the viewer,
 * the cable is in front of the whole body: drawn after it (by depth: the
 * body's faces are large, their middle can be nearer than a plug at their
 * edge). Otherwise it is behind: drawn before the body, which hides all of
 * it but what sticks out.
 *
 * The cord starts where the plug ends: when the viewer is further out than
 * the plug's end, the cord is in front of the plug (drawn after it);
 * otherwise (seen from the side, at a grazing angle, or from behind) the
 * plug is in front of the cord.
 */
function cable(view, s, id, kind, u, v, width, height, spread, hovered, shown) {
  const plug = plugAt(view, s, kind, u, v, width, height);
  const seen = view.facing(s.normal, at(s, u, v));
  const beyond = view.facing(s.normal, plug.end);
  const faces = seen ? plug.faces : [...plug.faces].reverse();
  const line = cord(view, plug.end, s.normal, spread);
  const depth = view.project(plug.centre)[2];
  return {
    key: `cable-${id}`,
    depth: seen ? AFTER_BODY + depth : -AFTER_BODY + depth,
    draw: svg`<g class=${id === hovered || id === shown ? "hover" : ""} data-port=${id}>
      ${beyond ? svg`${faces}${line}` : svg`${line}${faces}`}
    </g>`,
  };
}

/**
 * The charger seen from (yaw, pitch), in degrees. `inUse`: the ids of the
 * ports with a device ("c1" ... "a2"); `screen`: what its screen shows,
 * {mode: "power", total: "12.6 W"} (the power page), {mode: "clock",
 * content} (charger-screensaver.js: an SVG drawing in the display's
 * 480 x 200 coordinates) or {mode: "off"}; `portPower`: each port's power
 * written above it ({c1: "7.2W", a1: "2.5W"}), whatever the screen shows
 * (none: not written); `zoom`: 1 shows the whole charger, larger is nearer;
 * `cables`: a cable in each port in use (else only the port is lit);
 * `tappable`: each port gets a tap area (see the top of this file);
 * `hovered`: the id of the port under the mouse, highlighted; `portLabel`:
 * a tap area's label, from its port's name ("C1"); `controls`: the knob's
 * and the arrows' tap areas, [{id: "knob" | "left" | "right", label,
 * disabled}]; `busy`: the ids of the controls whose command is on its way;
 * `brightness`: the screen's (20-100 %), dims what it shows. The screen can
 * also show a short note: {mode: "note", text, small} (small: written
 * smaller, for a name), or a port's page: {mode: "port", port: "c1", name:
 * "C1", power: "7.2 W", detail: "20.0 V · 0.36 A"} (the port and its cable
 * highlighted as under the mouse, the USB-C ports' power not written over
 * the screen).
 */
export function chargerModel({
  yaw,
  pitch,
  zoom = 1,
  inUse,
  screen,
  portPower,
  cables = true,
  tappable = false,
  hovered = undefined,
  portLabel = (port) => `${port}: power history`,
  controls = [],
  busy = new Set(),
  brightness = null,
}) {
  const view = viewer(yaw, pitch);
  // a port's page: its port (and cable) highlighted as under the mouse
  const shown = screen.mode === "port" ? screen.port : undefined;
  const items = [
    ...bodySides(view),
    frontFace(view, inUse, screen, portPower, controls, brightness, hovered, busy, shown),
    face(view, "back", BACK, ""),
    rightDetails(view, inUse, portPower, hovered, busy, shown),
  ];
  USB_C.ids.forEach((id, i) => {
    if (!cables || !inUse.has(id)) return;
    const u = W / 2 + (i - 1.5) * USB_C.gap;
    // the cords fan out a little, as when they lie on a desk
    const spread = [(i - 1.5) * 18, 0, 0];
    items.push(cable(view, FRONT, id, "usb_c", u, USB_C.v, USB_C.width, USB_C.height, spread, hovered, shown));
  });
  USB_A.ids.forEach((id, i) => {
    if (!cables || !inUse.has(id)) return;
    const spread = [0, 0, (0.5 - i) * 20];
    items.push(cable(view, RIGHT, id, "usb_a", USB_A.u[i], USB_A.v, USB_A.width, USB_A.height, spread, hovered, shown));
  });
  const drawn = items.filter(Boolean).sort((a, b) => a.depth - b.depth);
  // the tap areas of the ports and controls on the surfaces seen
  const hits = [];
  const frontSeen = view.facing(FRONT.normal, at(FRONT, W / 2, H / 2));
  const rightSeen = view.facing(RIGHT.normal, at(RIGHT, D / 2, H / 2));
  if (tappable && frontSeen) {
    USB_C.ids.forEach((id, i) =>
      hits.push({ id, draw: hitArea(view, FRONT, id, W / 2 + (i - 1.5) * USB_C.gap, HIT.front, portLabel) }),
    );
  }
  if (tappable && rightSeen) {
    USB_A.ids.forEach((id, i) =>
      hits.push({ id, draw: hitArea(view, RIGHT, id, USB_A.u[i], HIT.side, portLabel) }),
    );
  }
  for (const control of controls) {
    if (control.id === "knob" ? !rightSeen : !frontSeen) continue;
    hits.push({ id: control.id, draw: controlArea(view, control) });
  }
  const interactive = tappable || controls.length > 0;
  return svg`<svg class=${interactive ? "tappable" : ""} viewBox=${viewBox(zoom)}
    xmlns="http://www.w3.org/2000/svg" role=${interactive ? "group" : "img"}>
    <defs>
      <radialGradient id="knob-top" cx="0.4" cy="0.35" r="0.75">
        <stop offset="0" stop-color="#ffffff" stop-opacity="0.9" />
        <stop offset="1" stop-color="#ffffff" stop-opacity="0" />
      </radialGradient>
    </defs>
    ${repeat(drawn, (item) => item.key, (item) => item.draw)}
    ${repeat(hits, (hit) => hit.id, (hit) => hit.draw)}
  </svg>`;
}

/** The model's look (colours not set by its lighting). */
export const modelStyles = css`
  svg {
    display: block;
    width: 100%;
    height: auto;
  }
  .screen {
    fill: var(--anker-port-active-color);
    font: 600 22px var(--ha-font-family-body, Roboto, sans-serif);
    text-anchor: middle;
    dominant-baseline: middle;
  }
  .screen.small {
    font-size: 10px;
  }
  .screen.name {
    font-size: 28px;
    font-weight: 700;
  }
  .port-power {
    fill: #e8edf2;
    /* readable over the clock's picture too */
    stroke: #0b0e12;
    stroke-width: 1.6px;
    stroke-linejoin: round;
    paint-order: stroke;
    font: 600 8.5px var(--ha-font-family-body, Roboto, sans-serif);
    text-anchor: middle;
    dominant-baseline: middle;
  }
  /* a tap area: invisible, outlined when focused from the keyboard */
  .hit {
    fill: transparent;
    stroke: none;
    outline: none;
  }
  .hit:focus-visible {
    stroke: var(--primary-color);
    stroke-width: 1px;
  }
  /* the port or arrow under the mouse (what a tap opens), on its surface */
  .highlight,
  .knob-tint {
    fill: transparent;
    pointer-events: none;
  }
  .highlight.hover {
    fill: color-mix(in srgb, var(--primary-color) 22%, transparent);
    stroke: var(--primary-color);
    stroke-width: 0.8px;
  }
  /* a cable or the knob under the mouse: glowing around its shape */
  g.hover,
  g.knob.busy {
    filter: drop-shadow(0 0 1.5px var(--primary-color)) drop-shadow(0 0 1.5px var(--primary-color));
  }
  .knob.hover .knob-tint {
    fill: color-mix(in srgb, var(--primary-color) 25%, transparent);
  }
  .tappable [data-port]:not([data-port=""]),
  .tappable [data-control] {
    cursor: pointer;
  }
  .tappable [data-control][aria-disabled="true"] {
    cursor: default;
  }
  /* a control whose command is on its way */
  .highlight.busy,
  .knob.busy .knob-tint {
    fill: color-mix(in srgb, var(--primary-color) 30%, transparent);
    animation: busy 0.9s ease-in-out infinite alternate;
  }
  @keyframes busy {
    from {
      opacity: 0.35;
    }
    to {
      opacity: 1;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .highlight.busy,
    .knob.busy .knob-tint {
      animation: none;
    }
  }
  /* the arrows on the glass */
  .arrow {
    fill: none;
    stroke: #e8edf2;
    stroke-width: 1.3px;
    stroke-linecap: round;
    stroke-linejoin: round;
    opacity: 0.75;
  }
  .arrow.disabled {
    opacity: 0.2;
  }
  .side-power {
    fill: #2f353c;
    font: 600 8.5px var(--ha-font-family-body, Roboto, sans-serif);
    text-anchor: middle;
    dominant-baseline: middle;
  }
  /* a port's opening, with a thin rim (metal on the glass, dark on the side's
     metal; on a lit port, its colour darker) */
  .port {
    fill: #30363d;
    stroke: #8b949d;
    stroke-width: 0.7px;
  }
  .port.side {
    stroke: #121519;
  }
  .port.active {
    fill: var(--anker-port-active-color);
    stroke: color-mix(in srgb, var(--anker-port-active-color) 55%, #0b0e12);
  }
  /* the braided cord, a round tube: its shadowed edges, the cord, two rows
     of faint dashes (staggered), a soft light along its top */
  .cord,
  .cord-edge,
  .cord-light,
  .braid {
    fill: none;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .cord-edge {
    stroke-width: 6.5;
  }
  .cord {
    stroke-width: 4.6;
  }
  .cord-light {
    stroke: #ffffff;
    stroke-width: 1.6;
    stroke-opacity: 0.6;
    transform: translate(-0.4px, -0.9px);
  }
  .braid {
    stroke: #8d959d;
    stroke-opacity: 0.14;
    stroke-width: 4;
    stroke-dasharray: 1 1;
    stroke-linecap: butt;
    transform: translate(0.5px, -0.5px);
  }
  .braid.second {
    stroke-dashoffset: 1;
    transform: translate(-0.5px, 0.5px);
  }
`;
