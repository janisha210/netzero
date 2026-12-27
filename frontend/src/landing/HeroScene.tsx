import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { PerformanceMonitor } from '@react-three/drei';
import * as THREE from 'three';
import { BUSINESSES, OBLIGATIONS } from './demoScenario';
import { frameAt, type Frame } from './timeline';

/** DOM labels are positioned from projected 3D points so type stays crisp at any depth. */
export interface SceneLabels {
  nodes: Array<HTMLElement | null>;
  letters: Array<HTMLElement | null>;
  edges: Array<HTMLElement | null>;
}

const COBALT = new THREE.Color('#2455F5');
const EMERALD = new THREE.Color('#00A878');
const FLOOR_Y = -2.55;
const RADIUS = 0.56;
const NODE_POS = [
  new THREE.Vector3(-2.35, 1.0, 0.5),
  new THREE.Vector3(1.6, 1.62, -1.1),
  new THREE.Vector3(2.5, -0.7, 0.9),
  new THREE.Vector3(-1.05, -1.3, -0.3),
];
/** Control-point offsets chosen so no two paths cross. */
const BEND: Record<string, [number, number, number]> = {
  AB: [0, 0.75, 0.2],
  BC: [0.75, 0.2, 0.1],
  CA: [0.1, 0.35, 0.9],
  CD: [0.15, -0.55, 0.5],
  DA: [-0.7, -0.1, -0.2],
};
const FLOW_PER_EDGE = 6;
const DUST_PER_EDGE = 34;

const floatOffset = (i: number, t: number, target: THREE.Vector3) =>
  target.set(Math.sin(t * 0.5 + i * 2.1) * 0.05, Math.sin(t * 0.8 + i * 1.7) * 0.085, Math.cos(t * 0.6 + i * 1.3) * 0.05);

/* ---------- Shaders ---------- */

const viewVert = /* glsl */ `
  varying vec3 vN; varying vec3 vP; varying vec3 vO;
  void main() {
    vN = normalMatrix * normal;
    vO = normal;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vP = mv.xyz;
    gl_Position = projectionMatrix * mv;
  }`;

/** Glass shell: Fresnel edge, a tinted lower body, frosting and two softbox reflections. */
const glassFrag = /* glsl */ `
  varying vec3 vN; varying vec3 vP; varying vec3 vO;
  uniform vec3 uTint; uniform float uFlash;
  float hash(vec3 p) { return fract(sin(dot(p, vec3(12.989, 78.233, 37.719))) * 43758.5453); }
  void main() {
    vec3 N = normalize(vN); vec3 V = normalize(-vP);
    float facing = max(dot(N, V), 0.0);
    float fres = pow(1.0 - facing, 2.4);
    vec3 R = reflect(-V, N);
    float key = smoothstep(0.83, 0.90, dot(R, normalize(vec3(-0.5, 0.78, 0.42))));
    float strip = smoothstep(0.93, 0.97, dot(R, normalize(vec3(0.72, 0.18, 0.52)))) * 0.55;
    float low = smoothstep(0.35, -0.95, vO.y);
    float frost = (hash(floor(vO * 90.0)) - 0.5) * 0.05 * low;
    vec3 body = mix(vec3(0.90, 0.94, 1.0), uTint, clamp(low * 0.42 + fres * 0.55 + uFlash * 0.5, 0.0, 1.0));
    float alpha = 0.12 + fres * 0.62 + low * 0.24 + frost + uFlash * 0.25;
    float spec = clamp(key * 0.92 + strip, 0.0, 1.0);
    vec3 col = mix(body, vec3(1.0), spec);
    gl_FragColor = vec4(col, clamp(max(alpha, spec * 0.9), 0.0, 1.0));
    #include <colorspace_fragment>
  }`;

const coreFrag = /* glsl */ `
  varying vec3 vN; varying vec3 vP; varying vec3 vO;
  uniform vec3 uColor;
  void main() {
    vec3 N = normalize(vN); vec3 V = normalize(-vP);
    float light = 0.5 + 0.5 * dot(N, normalize(vec3(-0.4, 0.8, 0.45)));
    float rim = pow(1.0 - max(dot(N, V), 0.0), 2.0);
    vec3 col = uColor * mix(0.62, 1.12, light) + vec3(0.10, 0.14, 0.20) * pow(light, 5.0) + uColor * rim * 0.35;
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }`;

const planeVert = /* glsl */ `
  varying vec2 vUv; varying vec3 vW;
  void main() {
    vUv = uv;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }`;

const radialFrag = /* glsl */ `
  varying vec2 vUv; uniform vec3 uColor; uniform float uAlpha;
  void main() {
    float d = length(vUv - 0.5) * 2.0;
    float a = pow(clamp(1.0 - d, 0.0, 1.0), 2.0) * uAlpha;
    gl_FragColor = vec4(uColor, a);
    #include <colorspace_fragment>
  }`;

/** Measured dot grid under the network. The scan pulse lights it as it passes. */
const floorFrag = /* glsl */ `
  varying vec3 vW; uniform float uScan; uniform vec3 uBlue;
  void main() {
    vec2 g = fract(vW.xz * 2.2) - 0.5;
    float w = fwidth(vW.x * 2.2);
    float dotMask = 1.0 - smoothstep(0.055, 0.055 + w * 1.4, length(g));
    float r = length(vW.xz * vec2(0.82, 1.0));
    float fade = 1.0 - smoothstep(1.6, 5.2, r);
    float ring = uScan < 0.0 ? 0.0 : exp(-pow((r - uScan * 6.0) * 1.9, 2.0)) * (1.0 - uScan);
    vec3 col = mix(vec3(0.42, 0.50, 0.64), uBlue, clamp(ring * 2.0, 0.0, 1.0));
    float a = dotMask * fade * (0.55 + ring) + ring * fade * 0.12;
    gl_FragColor = vec4(col, a);
    #include <colorspace_fragment>
  }`;

const tubeVert = /* glsl */ `
  uniform vec3 uFrom; uniform vec3 uTo; uniform float uWidth;
  varying float vU; varying vec3 vN; varying vec3 vP;
  void main() {
    vU = uv.x;
    vN = normalMatrix * normal;
    // Endpoints follow the gentle floating of the spheres they connect.
    vec3 p = position + normal * uWidth + mix(uFrom, uTo, uv.x);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vP = mv.xyz;
    gl_Position = projectionMatrix * mv;
  }`;

const tubeFrag = /* glsl */ `
  uniform vec3 uColor; uniform float uDraw; uniform float uDissolve; uniform float uHi; uniform float uTime;
  varying float vU; varying vec3 vN; varying vec3 vP;
  float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
  void main() {
    if (vU > uDraw) discard;
    if (uDissolve > 0.0 && hash(floor(vU * 90.0)) < uDissolve * 1.15) discard;
    float light = 0.72 + 0.34 * normalize(vN).y;
    float wave = fract(vU * 1.4 - uTime * mix(0.28, 0.62, uHi));
    float pulse = pow(sin(wave * 3.14159), 6.0);
    vec3 col = uColor * light + vec3(0.30, 0.38, 0.50) * pulse * (0.35 + uHi * 0.65);
    gl_FragColor = vec4(col, (0.62 + uHi * 0.38 + pulse * 0.2) * (1.0 - uDissolve * 0.5));
    #include <colorspace_fragment>
  }`;

/* ---------- Scene ---------- */

type TimeRef = React.MutableRefObject<number>;

const useSceneResources = () =>
  useMemo(() => {
    const sphere = new THREE.SphereGeometry(1, 48, 48);
    const plane = new THREE.PlaneGeometry(1, 1);
    const cone = new THREE.ConeGeometry(0.085, 0.22, 20);
    const bead = new THREE.SphereGeometry(1, 10, 10);
    const stem = new THREE.CylinderGeometry(0.006, 0.006, 1, 6);

    const nodes = NODE_POS.map(() => ({
      glass: new THREE.ShaderMaterial({ vertexShader: viewVert, fragmentShader: glassFrag, transparent: true, depthWrite: false, uniforms: { uTint: { value: new THREE.Color('#7E9FFF') }, uFlash: { value: 0 } } }),
      core: new THREE.ShaderMaterial({ vertexShader: viewVert, fragmentShader: coreFrag, uniforms: { uColor: { value: COBALT.clone() } } }),
      halo: new THREE.ShaderMaterial({ vertexShader: planeVert, fragmentShader: radialFrag, transparent: true, depthWrite: false, uniforms: { uColor: { value: COBALT.clone() }, uAlpha: { value: 0.34 } } }),
      shadow: new THREE.ShaderMaterial({ vertexShader: planeVert, fragmentShader: radialFrag, transparent: true, depthWrite: false, uniforms: { uColor: { value: new THREE.Color('#22345F') }, uAlpha: { value: 0.3 } } }),
    }));

    const edges = OBLIGATIONS.map((o) => {
      const a = NODE_POS[o.from];
      const b = NODE_POS[o.to];
      const mid = a.clone().add(b).multiplyScalar(0.5).add(new THREE.Vector3(...BEND[o.id]));
      const full = new THREE.QuadraticBezierCurve3(a, mid, b);
      // Trim so the path begins and ends just outside the glass.
      let u0 = 0;
      let u1 = 1;
      while (full.getPoint(u0).distanceTo(a) < RADIUS + 0.06) u0 += 0.004;
      while (full.getPoint(u1).distanceTo(b) < RADIUS + 0.24) u1 -= 0.004;
      const curve = new THREE.CatmullRomCurve3(Array.from({ length: 33 }, (_, i) => full.getPoint(u0 + ((u1 - u0) * i) / 32)));
      const material = new THREE.ShaderMaterial({
        vertexShader: tubeVert,
        fragmentShader: tubeFrag,
        transparent: true,
        depthWrite: false,
        uniforms: {
          uFrom: { value: new THREE.Vector3() }, uTo: { value: new THREE.Vector3() }, uWidth: { value: 0 }, uColor: { value: COBALT.clone() },
          uDraw: { value: 0 }, uDissolve: { value: 0 }, uHi: { value: 0 }, uTime: { value: 0 },
        },
      });
      const tangent = curve.getTangent(1);
      return {
        ...o,
        curve,
        tube: new THREE.TubeGeometry(curve, 72, 0.012, 10),
        material,
        cone: new THREE.MeshBasicMaterial({ color: COBALT, transparent: true }),
        coneRot: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), tangent),
        conePos: curve.getPoint(1).addScaledVector(tangent, 0.08),
        mid: curve.getPoint(o.id === 'CA' ? 0.46 : 0.5),
        dust: Array.from({ length: DUST_PER_EDGE }, (_, i) => {
          const r = (k: number) => {
            const v = Math.sin((i + 1) * k) * 43758.5453;
            return v - Math.floor(v) - 0.5;
          };
          return { base: curve.getPoint((i + 0.5) / DUST_PER_EDGE), dir: new THREE.Vector3(r(12.9), r(78.2) + 0.35, r(37.7)), at: i / DUST_PER_EDGE };
        }),
      };
    });

    const floor = new THREE.ShaderMaterial({
      vertexShader: planeVert, fragmentShader: floorFrag, transparent: true, depthWrite: false, uniforms: { uScan: { value: -1 }, uBlue: { value: COBALT.clone() } },
    });
    const beadMaterial = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.95 });
    const stemMaterial = new THREE.MeshBasicMaterial({ color: '#B9C5D8', transparent: true, opacity: 0.55 });

    const dispose = () => {
      [sphere, plane, cone, bead, stem, ...edges.map((e) => e.tube)].forEach((g) => g.dispose());
      [floor, beadMaterial, stemMaterial, ...edges.flatMap((e) => [e.material, e.cone]), ...nodes.flatMap((n) => [n.glass, n.core, n.halo, n.shadow])].forEach((m) => m.dispose());
    };
    return { sphere, plane, cone, bead, stem, nodes, edges, floor, beadMaterial, stemMaterial, dispose };
  }, []);

const Network: React.FC<{ time: TimeRef; labels: React.MutableRefObject<SceneLabels>; onReady: () => void }> = ({ time, labels, onReady }) => {
  const res = useSceneResources();
  const { camera, size } = useThree();
  const rig = useRef<THREE.Group>(null);
  const nodeRefs = useRef<Array<THREE.Group | null>>([]);
  const groundRefs = useRef<Array<THREE.Group | null>>([]);
  const haloRefs = useRef<Array<THREE.Mesh | null>>([]);
  const coneRefs = useRef<Array<THREE.Mesh | null>>([]);
  const beads = useRef<THREE.InstancedMesh>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const ready = useRef(false);
  const scratch = useMemo(
    () => ({ off: NODE_POS.map(() => new THREE.Vector3()), v: new THREE.Vector3(), color: new THREE.Color(), o: new THREE.Object3D() }),
    []
  );

  useEffect(() => () => res.dispose(), [res]);

  // Listen on the window: the canvas itself ignores pointer events so the page scrolls freely.
  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      pointer.current.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.current.y = (e.clientY / window.innerHeight) * 2 - 1;
    };
    window.addEventListener('pointermove', move, { passive: true });
    return () => window.removeEventListener('pointermove', move);
  }, []);

  // Pull the camera back until the network fits both dimensions.
  useEffect(() => {
    const cam = camera as THREE.PerspectiveCamera;
    const half = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2));
    const z = Math.max(6.2 / (2 * half), 7.9 / (2 * half * (size.width / size.height)));
    cam.position.set(0, 0.9, z);
    cam.lookAt(0, -0.28, 0);
    cam.updateProjectionMatrix();
  }, [camera, size]);

  useFrame((state, delta) => {
    const now = state.clock.elapsedTime;
    const f: Frame = frameAt(time.current);
    const g = rig.current;
    if (!g) return;

    const k = 1 - Math.exp(-delta * 4);
    g.rotation.y += (pointer.current.x * 0.17 + Math.sin(now * 0.18) * 0.05 - g.rotation.y) * k;
    g.rotation.x += (pointer.current.y * 0.07 - g.rotation.x) * k;
    g.updateMatrixWorld();

    res.floor.uniforms.uScan.value = f.scan;

    const settledMix = Math.max(...f.edges.map((e) => e.settle));

    NODE_POS.forEach((base, i) => {
      const off = floatOffset(i, now, scratch.off[i]);
      const s = Math.max(0.0001, f.nodes[i]);
      const node = nodeRefs.current[i];
      if (node) {
        node.position.copy(base).add(off);
        node.scale.setScalar(s);
      }
      const ground = groundRefs.current[i];
      if (ground) {
        ground.position.set(base.x + off.x, FLOOR_Y, base.z + off.z);
        ground.scale.setScalar(s);
      }
      haloRefs.current[i]?.quaternion.copy(g.quaternion).invert().multiply(camera.quaternion);

      // Scan pulse washes over each sphere as the ring reaches it.
      const reach = Math.hypot(base.x * 0.82, base.z) / 6;
      const flash = f.scan < 0 ? 0 : Math.exp(-(((f.scan - reach) * 7) ** 2));
      const active = Math.max(0, ...f.edges.map((e, j) => (OBLIGATIONS[j].from === i || OBLIGATIONS[j].to === i ? e.highlight : 0)));
      res.nodes[i].glass.uniforms.uFlash.value = Math.max(flash, active * 0.4);
      res.nodes[i].core.uniforms.uColor.value.lerpColors(COBALT, EMERALD, settledMix * 0.9);
      res.nodes[i].halo.uniforms.uColor.value.copy(res.nodes[i].core.uniforms.uColor.value);
      res.nodes[i].halo.uniforms.uAlpha.value = 0.26 + active * 0.2 + flash * 0.25;
      res.nodes[i].shadow.uniforms.uAlpha.value = 0.34 - (base.y + off.y - FLOOR_Y) * 0.045;

      // Labels
      const el = labels.current.nodes[i];
      const letter = labels.current.letters[i];
      scratch.v.copy(base).add(off).applyMatrix4(g.matrixWorld);
      const depth = scratch.v.distanceTo(camera.position);
      scratch.v.project(camera);
      const x = ((scratch.v.x + 1) / 2) * size.width;
      const y = ((1 - scratch.v.y) / 2) * size.height;
      const half = Math.tan(THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov / 2));
      const px = (RADIUS / (depth * half)) * (size.height / 2);
      if (letter) {
        letter.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) scale(${s})`;
        letter.style.fontSize = `${Math.max(12, px * 0.46).toFixed(1)}px`;
        letter.style.opacity = String(s);
      }
      if (el) {
        const w = el.offsetWidth / 2 + 4;
        // A's incoming path arrives from below, so its label sits above the sphere. B follows on narrow screens.
        const above = i === 0 || (i === 1 && size.width < 520);
        el.style.transform =
          `translate(${Math.min(size.width - w, Math.max(w, x))}px, ${above ? y - px - 8 : y + px + 8}px) ` + `translate(-50%, ${above ? '-100%' : '0'})`;
        el.style.opacity = String(s);
      }
    });

    let b = 0;
    const mesh = beads.current;
    const put = (p: THREE.Vector3, scale: number, c: THREE.Color) => {
      if (!mesh) return;
      scratch.o.position.copy(p);
      scratch.o.scale.setScalar(Math.max(0.00001, scale));
      scratch.o.updateMatrix();
      mesh.setMatrixAt(b, scratch.o.matrix);
      mesh.setColorAt(b, c);
      b += 1;
    };

    res.edges.forEach((e, i) => {
      const ef = f.edges[i];
      const u = e.material.uniforms;
      const from = scratch.off[e.from];
      const to = scratch.off[e.to];
      scratch.color.lerpColors(COBALT, EMERALD, ef.settle);
      u.uFrom.value.copy(from);
      u.uTo.value.copy(to);
      u.uColor.value.copy(scratch.color);
      u.uDraw.value = ef.draw;
      u.uDissolve.value = ef.dissolve;
      u.uHi.value = ef.highlight;
      u.uTime.value = now;
      // Line weight encodes the amount still outstanding.
      u.uWidth.value = Math.sqrt(Math.max(ef.amount, 4000) / 80000) * 0.03 + ef.highlight * 0.014;

      const cone = coneRefs.current[i];
      if (cone) {
        const s = ef.draw > 0.96 ? Math.max(0.0001, (1 - ef.dissolve * 1.6) * (0.75 + Math.sqrt(ef.amount / 80000) * 0.55)) : 0.0001;
        cone.position.copy(e.conePos).add(to);
        cone.scale.setScalar(Math.max(0.0001, s));
        e.cone.color.copy(scratch.color);
      }

      for (let j = 0; j < FLOW_PER_EDGE; j += 1) {
        const p = (now * (0.13 + ef.highlight * 0.16) + j / FLOW_PER_EDGE + i * 0.13) % 1;
        const shown = ef.draw > p && ef.dissolve < 0.05 ? Math.sin(p * Math.PI) ** 0.5 : 0;
        e.curve.getPoint(p, scratch.v).addScaledVector(from, 1 - p).addScaledVector(to, p);
        put(scratch.v, shown * (0.036 + ef.highlight * 0.02 + Math.sqrt(ef.amount / 80000) * 0.022), scratch.color);
      }
      e.dust.forEach((d) => {
        // Each grain leaves as the dissolve front reaches it, then drifts and shrinks.
        const life = Math.min(1, Math.max(0, (ef.dissolve - d.at * 0.35) / 0.65));
        const visible = life > 0 && life < 1;
        scratch.v.copy(d.base).addScaledVector(d.dir, life * 0.95);
        put(scratch.v, visible ? Math.sin(Math.min(1, life * 1.25) * Math.PI) * 0.042 : 0, scratch.color);
      });

      const el = labels.current.edges[i];
      if (el) {
        scratch.v.copy(e.mid).addScaledVector(from, 0.5).addScaledVector(to, 0.5).applyMatrix4(g.matrixWorld).project(camera);
        const w = el.offsetWidth / 2 + 4;
        const x = Math.min(size.width - w, Math.max(w, ((scratch.v.x + 1) / 2) * size.width));
        el.style.transform = `translate(${x}px, ${((1 - scratch.v.y) / 2) * size.height}px) translate(-50%, -50%)`;
      }
    });
    if (mesh) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }

    if (!ready.current) {
      ready.current = true;
      onReady();
    }
  });

  return (
    <group ref={rig}>
      <mesh geometry={res.plane} material={res.floor} rotation-x={-Math.PI / 2} position-y={FLOOR_Y} scale={12} renderOrder={0} />
      {NODE_POS.map((p, i) => (
        <group key={`g${i}`} ref={(el) => { groundRefs.current[i] = el; }}>
          <mesh geometry={res.plane} material={res.nodes[i].shadow} rotation-x={-Math.PI / 2} position-y={0.01} scale={2.3} renderOrder={1} />
          <mesh geometry={res.stem} material={res.stemMaterial} position-y={(p.y - FLOOR_Y - RADIUS) / 2} scale={[1, p.y - FLOOR_Y - RADIUS, 1]} renderOrder={1} />
        </group>
      ))}
      {res.edges.map((e, i) => (
        <group key={e.id}>
          <mesh geometry={e.tube} material={e.material} renderOrder={2} frustumCulled={false} />
          <mesh ref={(el) => { coneRefs.current[i] = el; }} geometry={res.cone} material={e.cone} quaternion={e.coneRot} renderOrder={2} />
        </group>
      ))}
      <instancedMesh ref={beads} args={[res.bead, res.beadMaterial, OBLIGATIONS.length * (FLOW_PER_EDGE + DUST_PER_EDGE)]} frustumCulled={false} renderOrder={3} />
      {BUSINESSES.map((b, i) => (
        <group key={b.id} ref={(el) => { nodeRefs.current[i] = el; }}>
          <mesh ref={(el) => { haloRefs.current[i] = el; }} geometry={res.plane} material={res.nodes[i].halo} scale={2.1} renderOrder={4} />
          <mesh geometry={res.sphere} material={res.nodes[i].core} scale={RADIUS * 0.56} renderOrder={5} />
          <mesh geometry={res.sphere} material={res.nodes[i].glass} scale={RADIUS} renderOrder={6} />
        </group>
      ))}
    </group>
  );
};

const HeroScene: React.FC<{
  time: TimeRef;
  labels: React.MutableRefObject<SceneLabels>;
  active: boolean;
  onReady: () => void;
  onFail: () => void;
}> = ({ time, labels, active, onReady, onFail }) => {
  const [maxDpr, setMaxDpr] = useState(1.75);
  return (
    <Canvas
      flat
      camera={{ fov: 28, position: [0, 0.9, 13], near: 0.1, far: 60 }}
      dpr={[1, maxDpr]}
      frameloop={active ? 'always' : 'never'}
      gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      style={{ pointerEvents: 'none' }}
      onCreated={({ gl }) => gl.domElement.addEventListener('webglcontextlost', onFail, { once: true })}
      aria-hidden="true"
    >
      <PerformanceMonitor onDecline={() => setMaxDpr(1)} />
      <Network time={time} labels={labels} onReady={onReady} />
    </Canvas>
  );
};

export default HeroScene;
