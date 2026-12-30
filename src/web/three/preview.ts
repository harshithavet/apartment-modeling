import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { heightOf } from "../../core/solid.ts";
import { discard } from "./build.ts";
import { buildFurniture } from "./furniture.ts";
import type { Piece } from "./kit.ts";
import { createPalette } from "./materials.ts";
import { loadModel } from "./models.ts";

export { openModel, renameModel, type ModelSize } from "./models.ts";

export type Preview = {
  /** Draws a piece onto a canvas, seen from `turn` degrees around it. */
  draw(piece: Piece, onto: HTMLCanvasElement, turn?: number): void;
  /** Waits for a piece's own 3D model, if it has one that can be shown. */
  ready(piece: Piece): Promise<unknown>;
};

/** Draws single pieces for the design screen. One graphics context serves every picture. */
export function createPreview(loaded: () => void = () => {}): Preview {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene();
  const soft = new THREE.PMREMGenerator(renderer);
  scene.environment = soft.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.7;
  soft.dispose();
  const sun = new THREE.DirectionalLight("#fff6ea", 2.4);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(1024);
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.5;
  scene.add(sun, sun.target, new THREE.HemisphereLight("#ffffff", "#d8d2c8", 0.7));
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(2000, 2000).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.22 }));
  floor.receiveShadow = true;
  scene.add(floor);
  const camera = new THREE.PerspectiveCamera(26, 1, 1, 4000);
  const { paint } = createPalette(4, loaded);

  return {
    ready: (piece) => (piece.model ? loadModel(piece.model.id).catch(() => null) : Promise.resolve()),
    draw(piece, onto, turn = 28) {
      const group = buildFurniture(piece, paint);
      scene.add(group);
      const H = heightOf(piece);
      const reach = Math.hypot(piece.width, piece.depth, H) / 2;
      const a = (turn * Math.PI) / 180;
      const aspect = onto.width / onto.height;
      camera.aspect = aspect;
      const far = (reach * 1.04) / Math.sin((camera.fov * Math.PI) / 360) / Math.min(1, aspect);
      camera.position.set(Math.sin(a) * far * 0.95, H / 2 + far * 0.32, Math.cos(a) * far * 0.95);
      camera.lookAt(0, H / 2, 0);
      camera.updateProjectionMatrix();
      sun.position.set(-reach * 1.4 + Math.sin(a) * reach * 2, H + reach * 3, reach * 2.2);
      Object.assign(sun.shadow.camera, { left: -reach * 1.5, right: reach * 1.5, top: reach * 1.5, bottom: -reach * 1.5, near: 1, far: reach * 9 });
      sun.shadow.camera.updateProjectionMatrix();
      renderer.setSize(onto.width, onto.height, false);
      renderer.render(scene, camera);
      const g = onto.getContext("2d")!;
      g.clearRect(0, 0, onto.width, onto.height);
      g.drawImage(renderer.domElement, 0, 0);
      discard(group);
    },
  };
}
