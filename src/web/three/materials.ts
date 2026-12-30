import * as THREE from "three";
import type { Design, Look, Material } from "../../core/schema.ts";

export type Surface = Material | Look["floor"]["kind"] | "plain" | "grain" | "mosaic" | Tufts;
/** Layers of a deep rug, from low to high. Higher ones have wider gaps. */
type Tufts = "tufts-0" | "tufts-1" | "tufts-2" | "tufts-3" | "tufts-4";
/** Hands out a material for a surface and color, or one showing a stored picture. Tests use a plain stand-in. */
export type Palette = (surface: Surface, color: string, design?: Design) => THREE.Material;

type Paint = (g: CanvasRenderingContext2D, n: number, random: () => number) => void;

const gray = (v: number, a = 1) => `rgb(${v * 255} ${v * 255} ${v * 255} / ${a})`;

function streaks(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, random: () => number, count: number) {
  for (let k = 0; k < count; k++) {
    const at = y + random() * h;
    const bend = (random() - 0.5) * h * 0.12;
    g.strokeStyle = gray(random() < 0.7 ? 0.45 : 1, 0.05 + random() * 0.12);
    g.lineWidth = 0.5 + random() * 2;
    g.beginPath();
    g.moveTo(x, at);
    g.bezierCurveTo(x + w * 0.3, at + bend, x + w * 0.7, at - bend, x + w, at);
    g.stroke();
  }
}

function speckle(g: CanvasRenderingContext2D, n: number, random: () => number, low: number) {
  const image = g.createImageData(n, n);
  for (let i = 0; i < image.data.length; i += 4) {
    const v = 255 * (low + random() * (1 - low));
    image.data.set([v, v, v, 255], i);
  }
  g.putImageData(image, 0, 0);
}

// Patterns are drawn in light grays and tinted by the material's color. Each repeats every `inches`.
const PATTERNS: Record<string, { inches: number; pixels: number; bump: number; paint: Paint }> = {
  planks: { inches: 90, pixels: 1024, bump: 0.15, paint(g, n, random) {
    const rows = 12;
    const h = n / rows;
    for (let r = 0; r < rows; r++) {
      const cut = random() * n;
      for (const [x, w] of [[cut - n, n * 0.55], [cut - n * 0.45, n * 0.45], [cut, n * 0.55], [cut + n * 0.55, n * 0.45]]) {
        g.save();
        g.beginPath();
        g.rect(x, r * h, w, h);
        g.clip();
        const seed = Math.sin(r * 91.7 + (Math.abs(w - n * 0.55) < 1 ? 1 : 2) * 37.3) * 0.5 + 0.5; // a board looks the same where it wraps
        g.fillStyle = gray(0.74 + seed * 0.26);
        g.fillRect(x, r * h, w, h);
        streaks(g, x, r * h, w, h, random, 14);
        g.strokeStyle = gray(0.25, 0.55);
        g.lineWidth = 1.6;
        g.strokeRect(x, r * h, w, h);
        g.restore();
      }
    }
  } },
  grain: { inches: 36, pixels: 512, bump: 0, paint(g, n, random) {
    g.fillStyle = gray(0.93);
    g.fillRect(0, 0, n, n);
    streaks(g, 0, 0, n, n, random, 170);
  } },
  tile: { inches: 24, pixels: 512, bump: 0.3, paint(g, n, random) {
    g.fillStyle = gray(0.72);
    g.fillRect(0, 0, n, n);
    for (const x of [0, 1]) for (const y of [0, 1]) {
      g.fillStyle = gray(0.94 + random() * 0.06);
      g.fillRect((x * n) / 2 + 3, (y * n) / 2 + 3, n / 2 - 6, n / 2 - 6);
    }
  } },
  mosaic: { inches: 16, pixels: 512, bump: 0.05, paint(g, n, random) {
    g.fillStyle = gray(0.86);
    g.fillRect(0, 0, n, n);
    for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) {
      g.fillStyle = gray(0.92 + random() * 0.08);
      g.fillRect((x * n) / 4 + 2, (y * n) / 4 + 2, n / 4 - 4, n / 4 - 4);
    }
  } },
  weave: { inches: 6, pixels: 256, bump: 0.6, paint(g, n, random) {
    speckle(g, n, random, 0.86);
    for (let k = 0; k < n; k += 4) {
      g.fillStyle = gray(0.4, 0.1);
      g.fillRect(k, 0, 1.5, n);
      g.fillRect(0, k, n, 1.5);
    }
  } },
  pile: { inches: 10, pixels: 256, bump: 1.2, paint: (g, n, random) => speckle(g, n, random, 0.72) },
  tufts: { inches: 9, pixels: 256, bump: 1.5, paint(g, n, random) {
    g.fillStyle = "#000";
    g.fillRect(0, 0, n, n);
    for (let k = 0; k < 2600; k++) {
      const [x, y, r] = [random() * n, random() * n, 2.5 + random() * 2.5];
      for (const dx of [-n, 0, n]) for (const dy of [-n, 0, n]) {
        if (x + dx < -r || x + dx > n + r || y + dy < -r || y + dy > n + r) continue;
        const soft = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
        soft.addColorStop(0, "rgb(255 255 255 / .8)");
        soft.addColorStop(1, "rgb(255 255 255 / 0)");
        g.fillStyle = soft;
        g.fillRect(x + dx - r, y + dy - r, r * 2, r * 2);
      }
    }
  } },
  stone: { inches: 60, pixels: 512, bump: 0, paint(g, n, random) {
    g.fillStyle = gray(0.97);
    g.fillRect(0, 0, n, n);
    for (let k = 0; k < 500; k++) {
      g.fillStyle = gray(random() < 0.5 ? 0.6 : 1, 0.12);
      g.beginPath();
      g.arc(random() * n, random() * n, 0.5 + random() * 2.5, 0, 7);
      g.fill();
    }
  } },
};

const SURFACES: Record<Surface, { pattern?: string; roughness: number; metalness?: number }> = {
  fabric: { pattern: "weave", roughness: 0.95 },
  leather: { roughness: 0.5 },
  wood: { pattern: "planks", roughness: 0.55 }, // floors; furniture uses "grain"
  grain: { pattern: "grain", roughness: 0.6 },
  metal: { roughness: 0.35, metalness: 0.85 },
  glass: { roughness: 0.05 },
  stone: { pattern: "stone", roughness: 0.3 },
  painted: { roughness: 0.6 },
  plain: { roughness: 0.92 },
  tile: { pattern: "tile", roughness: 0.35 },
  mosaic: { pattern: "mosaic", roughness: 0.25 },
  carpet: { pattern: "pile", roughness: 1 },
  concrete: { pattern: "stone", roughness: 0.75 },
  "tufts-0": { roughness: 1 }, "tufts-1": { roughness: 1 }, "tufts-2": { roughness: 1 }, "tufts-3": { roughness: 1 }, "tufts-4": { roughness: 1 },
};

/** `loaded` runs when a picture arrives. `keep` frees pictures no piece uses any more. */
export function createPalette(anisotropy: number, loaded: () => void): { paint: Palette; keep: (used: Set<string>) => void } {
  const pictures = new Map<string, { texture: THREE.Texture; materials: THREE.Material[] }>();
  const textures = new Map<string, THREE.Texture>();
  const made = new Map<string, THREE.Material>();

  function texture(name: string): THREE.Texture {
    const known = textures.get(name);
    if (known) return known;
    const { inches, pixels, paint } = PATTERNS[name];
    const canvas = Object.assign(document.createElement("canvas"), { width: pixels, height: pixels });
    let seed = 7;
    paint(canvas.getContext("2d")!, pixels, () => (seed = (seed * 16807) % 2147483647) / 2147483647);
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.setScalar(1 / inches);
    t.anisotropy = anisotropy;
    textures.set(name, t);
    return t;
  }

  /** The real product's surface: a whole rug, or a sample that repeats, mirrored so its edges don't show. */
  function pictured(surface: Surface, color: string, design: Design): THREE.Material {
    const id = JSON.stringify(design);
    let p = pictures.get(id);
    if (!p) {
      const entry = { texture: new THREE.Texture(), materials: [] as THREE.Material[] };
      const t = new THREE.TextureLoader().load(`/api/design?id=${design.imageId}`, () => {
        // The plain color shows until the picture is here, and stays if it never arrives.
        for (const m of entry.materials) if (m instanceof THREE.MeshStandardMaterial) { m.map = t; m.color.set(m.userData.tint); m.needsUpdate = true; }
        if (design.use === "swatch") {
          const { width, height } = t.image as { width: number; height: number };
          t.repeat.set(1 / (design.inches ?? 12), width / height / (design.inches ?? 12));
        }
        loaded();
      });
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = anisotropy;
      if (design.use === "swatch") t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping;
      entry.texture = t;
      pictures.set(id, (p = entry));
    }
    const { roughness, metalness = 0 } = SURFACES[surface];
    const m = new THREE.MeshStandardMaterial({ color, roughness, metalness });
    m.userData.tint = "#ffffff";
    if (surface.startsWith("tufts")) {
      const level = Number(surface.slice(-1));
      const t = texture("tufts");
      t.channel = 1;
      m.bumpMap = t;
      m.bumpScale = 1.5;
      m.userData.tint = `#${new THREE.Color("#ffffff").multiplyScalar(0.62 + level * 0.095).getHexString()}`;
      if (level) { m.alphaMap = t; m.alphaTest = 0.16 + level * 0.17; }
    }
    if (p.texture.image) { m.map = p.texture; m.color.set(m.userData.tint); }
    p.materials.push(m);
    return m;
  }

  const paint: Palette = (surface, color, design) => {
    if (design) {
      const id = `${surface} ${design.use === "whole" ? "" : color} ${JSON.stringify(design)}`;
      const known = made.get(id) ?? pictured(surface, color, design);
      made.set(id, known);
      return known;
    }
    const key = `${surface} ${color}`;
    const known = made.get(key);
    if (known) return known;
    const s = SURFACES[surface];
    const m = surface === "glass"
      ? new THREE.MeshStandardMaterial({ color, roughness: 0.05, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide })
      : new THREE.MeshStandardMaterial({ color, roughness: s.roughness, metalness: s.metalness ?? 0 });
    if (s.pattern) {
      m.map = texture(s.pattern);
      const { bump } = PATTERNS[s.pattern];
      if (bump) { m.bumpMap = m.map; m.bumpScale = bump; }
    }
    made.set(key, m);
    return m;
  };
  const keep = (used: Set<string>) => {
    for (const [id, p] of pictures) {
      if (used.has(id)) continue;
      p.texture.dispose();
      pictures.delete(id);
      for (const [key, m] of made) if (p.materials.includes(m)) { m.dispose(); made.delete(key); }
    }
  };
  return { paint, keep };
}
