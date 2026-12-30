import * as THREE from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";

const vertexShader = "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";

// For each pixel, looks at nearby depths: the more surfaces stand in front of it, the darker it gets.
const SHADE = /* glsl */ `
varying vec2 vUv;
uniform sampler2D depth;
uniform mat4 lens, unlens;
uniform vec2 pixel;
const float REACH = 26.0; // inches

vec3 seen(vec2 uv) {
  vec4 p = unlens * vec4(vec3(uv, texture2D(depth, uv).r) * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
vec3 slope(vec3 p, vec2 by) {
  vec3 a = seen(vUv + by) - p, b = p - seen(vUv - by);
  return abs(a.z) < abs(b.z) ? a : b;
}
void main() {
  gl_FragColor = vec4(1.0);
  if (texture2D(depth, vUv).r >= 1.0) return;
  vec3 p = seen(vUv);
  vec3 n = normalize(cross(slope(p, vec2(pixel.x, 0.0)), slope(p, vec2(0.0, pixel.y))));
  float turn = 6.2832 * fract(52.9829 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.00584))));
  float hidden = 0.0;
  for (int k = 0; k < 32; k++) {
    float r = sqrt((float(k) + 0.5) / 32.0);
    float a = float(k) * 2.39996 + turn;
    vec2 at = vUv + vec2(cos(a) * lens[0][0], sin(a) * lens[1][1]) * r * REACH * 0.5 / -p.z;
    if (at.x < 0.0 || at.y < 0.0 || at.x > 1.0 || at.y > 1.0) continue;
    vec3 v = seen(at) - p;
    float d = length(v);
    hidden += max(0.0, dot(n, v) / (d + 0.01) - 0.12) * smoothstep(REACH, 0.0, d);
  }
  gl_FragColor = vec4(vec3(clamp(1.0 - hidden / 32.0 * 3.0, 0.35, 1.0)), 1.0);
}`;

// Smooths the shading without letting it bleed across edges, and lays it over the picture.
const MIX = /* glsl */ `
varying vec2 vUv;
uniform sampler2D picture, shade, depth;
uniform vec2 pixel;
uniform float near, far;
float away(vec2 uv) { return near * far / (far - texture2D(depth, uv).r * (far - near)); }
void main() {
  float here = away(vUv), sum = 0.0, weight = 0.0;
  for (int x = -3; x <= 3; x++) for (int y = -3; y <= 3; y++) {
    vec2 at = vUv + vec2(x, y) * pixel;
    float w = 1.0 / (0.05 + abs(away(at) - here) / here * 40.0);
    sum += texture2D(shade, at).r * w;
    weight += w;
  }
  gl_FragColor = vec4(texture2D(picture, vUv).rgb * sum / weight, 1.0);
  if (texture2D(depth, vUv).r < 1.0) {
    #include <tonemapping_fragment>
  }
  #include <colorspace_fragment>
}`;

/** Draws the scene with soft shading in corners and under furniture. Too slow for while things move. */
export function createCornerShading(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
  const picture = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) });
  const shade = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  const pixel = { value: new THREE.Vector2() };
  const depth = { value: picture.depthTexture };
  const options = { vertexShader, depthTest: false, depthWrite: false };
  const near = { value: 1 };
  const far = { value: 1 };
  const first = new FullScreenQuad(new THREE.ShaderMaterial({ ...options, fragmentShader: SHADE, toneMapped: false, uniforms: { depth, pixel, lens: { value: camera.projectionMatrix }, unlens: { value: camera.projectionMatrixInverse } } }));
  const second = new FullScreenQuad(new THREE.ShaderMaterial({ ...options, fragmentShader: MIX, uniforms: { depth, pixel, near, far, picture: { value: picture.texture }, shade: { value: shade.texture } } }));
  const size = new THREE.Vector2();
  return () => {
    renderer.getDrawingBufferSize(size);
    picture.setSize(size.x, size.y);
    shade.setSize(size.x, size.y);
    pixel.value.set(1 / size.x, 1 / size.y);
    near.value = camera.near;
    far.value = camera.far;
    renderer.setRenderTarget(picture);
    renderer.render(scene, camera);
    renderer.setRenderTarget(shade);
    first.render(renderer);
    renderer.setRenderTarget(null);
    second.render(renderer);
  };
}
