import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export interface BotanicalAmbientBackgroundProps {
  theme: 'light' | 'dark';
}

interface FrondRig {
  group: THREE.Group;
  baseX: number;
  baseY: number;
  baseZ: number;
  baseRotX: number;
  baseRotY: number;
  baseRotZ: number;
  swaySpeed: number;
  swayPhase: number;
  swayAmp: number;
  mobileXFactor: number;
}

interface MoteSpec {
  baseX: number;
  baseY: number;
  baseZ: number;
  scale: number;
  speed: number;
  phase: number;
  driftX: number;
  driftY: number;
}

const LIGHT_PALETTE = {
  background: 0xf7f3e8,
  stem: 0x7e977b,
  leaves: [0xb4c8af, 0x99b394, 0xc3d5be, 0x87a483],
  motes: [0xa6bfa1, 0xd1b97a, 0x8fa98b],
  keyLight: 0xfff5dc,
  hemiSky: 0xf7f3e8,
  hemiGround: 0xd4dec9,
  fogDensity: 0.055,
  leafOpacity: 0.24,
  stemOpacity: 0.2,
  moteOpacity: 0.28,
} as const;

const DARK_PALETTE = {
  background: 0x111714,
  stem: 0x294635,
  leaves: [0x213d2e, 0x2c4f3b, 0x1b3326, 0x355c45],
  motes: [0x4c785c, 0x8d8351, 0x365b45],
  keyLight: 0xdbe9d8,
  hemiSky: 0x2a4536,
  hemiGround: 0x0c110e,
  fogDensity: 0.06,
  leafOpacity: 0.28,
  stemOpacity: 0.24,
  moteOpacity: 0.24,
} as const;

// Pre-allocated math helpers (zero per-frame GC allocations)
const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

function detectSoftwareWebGL(): boolean {
  if (typeof document === 'undefined') return true;
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createSculptedLeafGeometry(): THREE.ExtrudeGeometry {
  const leafShape = new THREE.Shape();
  leafShape.moveTo(0, 0);
  leafShape.bezierCurveTo(0.46, 0.34, 0.56, 1.15, 0.02, 1.85);
  leafShape.bezierCurveTo(-0.56, 1.15, -0.46, 0.34, 0, 0);

  const geo = new THREE.ExtrudeGeometry(leafShape, {
    depth: 0.035,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.018,
    bevelSegments: 2,
    curveSegments: 10,
  });
  geo.translate(0, 0, -0.02);

  // Subtle organic arch along leaf length so light plays softly across the blade
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const arch = Math.sin((y / 1.85) * Math.PI) * 0.14;
    pos.setZ(i, z + arch);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

export function BotanicalAmbientBackground({ theme }: BotanicalAmbientBackgroundProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const themeRef = useRef<'light' | 'dark'>(theme);
  const applyThemeRef = useRef<((nextTheme: 'light' | 'dark') => void) | null>(null);

  useEffect(() => {
    themeRef.current = theme;
    applyThemeRef.current?.(theme);
  }, [theme]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container || typeof window === 'undefined') return;

    // Gracefully skip if WebGL is unavailable in headless/constrained browsers
    let renderer: THREE.WebGLRenderer;
    const isSoftwareGl = detectSoftwareWebGL();
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: false,
        powerPreference: 'low-power',
      });
    } catch {
      return;
    }

    const disposableGeos: THREE.BufferGeometry[] = [];
    const disposableMats: THREE.Material[] = [];

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = false;

    const canvas = renderer.domElement;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    canvas.style.pointerEvents = 'none';
    container.appendChild(canvas);

    const scene = new THREE.Scene();
    const initialPalette = themeRef.current === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;
    scene.background = new THREE.Color(initialPalette.background);
    scene.fog = new THREE.FogExp2(initialPalette.background, initialPalette.fogDensity);

    // Mandatory Studio Environment Reflection via RoomEnvironment
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(44, 1, 0.1, 60);
    camera.position.set(0, 0.1, 11.5);
    camera.lookAt(0, 0, 0);

    // Warm Key Light + Cool Sky/Ground HemisphereLight
    const hemiLight = new THREE.HemisphereLight(
      initialPalette.hemiSky,
      initialPalette.hemiGround,
      1.15,
    );
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(initialPalette.keyLight, 1.35);
    keyLight.position.set(5.5, 8.5, 6.5);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(initialPalette.hemiSky, 0.45);
    rimLight.position.set(-6, -2, -5);
    scene.add(rimLight);

    // Composite Botanical Sprig Assemblies (TubeGeometry stem + sculpted ExtrudeGeometry leaves)
    const leafGeometry = createSculptedLeafGeometry();
    disposableGeos.push(leafGeometry);

    const stemMaterial = new THREE.MeshStandardMaterial({
      color: initialPalette.stem,
      roughness: 0.78,
      metalness: 0.02,
      transparent: true,
      opacity: initialPalette.stemOpacity,
      depthWrite: false,
    });
    disposableMats.push(stemMaterial);

    const leafMaterials = initialPalette.leaves.map((hex) => {
      const mat = new THREE.MeshStandardMaterial({
        color: hex,
        roughness: 0.42, // >= 0.25 roughness delta vs stem
        metalness: 0.04,
        transparent: true,
        opacity: initialPalette.leafOpacity,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      disposableMats.push(mat);
      return mat;
    });

    const frondConfigs = [
      // Upper-right gentle botanical frond
      {
        x: 5.2,
        y: -1.6,
        z: -3.2,
        rotX: 0.12,
        rotY: -0.35,
        rotZ: 0.24,
        scale: 1.25,
        swaySpeed: 0.34,
        swayPhase: 0.2,
        swayAmp: 0.045,
        mobileXFactor: 0.42,
        leaves: 5,
      },
      // Lower-left botanical frond framing peripheral space
      {
        x: -5.4,
        y: -3.2,
        z: -4.0,
        rotX: 0.08,
        rotY: 0.42,
        rotZ: -0.28,
        scale: 1.35,
        swaySpeed: 0.28,
        swayPhase: 1.8,
        swayAmp: 0.04,
        mobileXFactor: 0.44,
        leaves: 5,
      },
      // Upper-left distant sprig
      {
        x: -3.8,
        y: 2.3,
        z: -6.4,
        rotX: -0.18,
        rotY: 0.22,
        rotZ: -2.55,
        scale: 1.05,
        swaySpeed: 0.25,
        swayPhase: 3.1,
        swayAmp: 0.035,
        mobileXFactor: 0.48,
        leaves: 4,
      },
      // Lower-right distant sprig
      {
        x: 4.1,
        y: 2.8,
        z: -6.8,
        rotX: -0.14,
        rotY: -0.26,
        rotZ: 2.45,
        scale: 0.98,
        swaySpeed: 0.31,
        swayPhase: 4.4,
        swayAmp: 0.038,
        mobileXFactor: 0.46,
        leaves: 4,
      },
    ];

    const frondRigs: FrondRig[] = frondConfigs.map((cfg, idx) => {
      const group = new THREE.Group();

      const stemCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0.18, 1.4, 0.12),
        new THREE.Vector3(-0.08, 3.0, 0.25),
        new THREE.Vector3(0.14, 4.4, 0.18),
      ]);
      const stemGeo = new THREE.TubeGeometry(stemCurve, 14, 0.038, 6, false);
      disposableGeos.push(stemGeo);
      const stemMesh = new THREE.Mesh(stemGeo, stemMaterial);
      group.add(stemMesh);

      for (let i = 0; i < cfg.leaves; i++) {
        const t = (i + 1) / (cfg.leaves + 0.6);
        const pt = stemCurve.getPoint(t);
        const leafMat = leafMaterials[(idx + i) % leafMaterials.length];
        const leaf = new THREE.Mesh(leafGeometry, leafMat);
        const side = i % 2 === 0 ? 1 : -1;
        const size = 0.95 - t * 0.38;

        leaf.position.copy(pt);
        leaf.rotation.set(0.28 + t * 0.25, side * 0.42, side * (0.68 + t * 0.18));
        leaf.scale.setScalar(size);
        group.add(leaf);
      }

      group.position.set(cfg.x, cfg.y, cfg.z);
      group.rotation.set(cfg.rotX, cfg.rotY, cfg.rotZ);
      group.scale.setScalar(cfg.scale);
      scene.add(group);

      return {
        group,
        baseX: cfg.x,
        baseY: cfg.y,
        baseZ: cfg.z,
        baseRotX: cfg.rotX,
        baseRotY: cfg.rotY,
        baseRotZ: cfg.rotZ,
        swaySpeed: cfg.swaySpeed,
        swayPhase: cfg.swayPhase,
        swayAmp: cfg.swayAmp,
        mobileXFactor: cfg.mobileXFactor,
      };
    });

    // Instanced Botanical Pollen / Spore Motes (> 20 identical shapes -> InstancedMesh)
    const moteCount = 26;
    const moteGeometry = new THREE.IcosahedronGeometry(0.055, 0);
    disposableGeos.push(moteGeometry);
    const moteMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.35,
      metalness: 0.05,
      transparent: true,
      opacity: initialPalette.moteOpacity,
      depthWrite: false,
    });
    disposableMats.push(moteMaterial);

    const moteMesh = new THREE.InstancedMesh(moteGeometry, moteMaterial, moteCount);
    const moteSpecs: MoteSpec[] = [];
    for (let i = 0; i < moteCount; i++) {
      // Deterministic pseudo-random layout (reproducible, zero layout thrash)
      const seedA = Math.sin(i * 12.9898) * 43758.5453;
      const fracA = seedA - Math.floor(seedA);
      const seedB = Math.sin((i + 7) * 78.233) * 19341.123;
      const fracB = seedB - Math.floor(seedB);
      const seedC = Math.sin((i + 19) * 39.421) * 91823.71;
      const fracC = seedC - Math.floor(seedC);

      const spec: MoteSpec = {
        baseX: (fracA - 0.5) * 13,
        baseY: (fracB - 0.5) * 8.5,
        baseZ: -2.2 - fracC * 5.2,
        scale: 0.6 + fracA * 0.9,
        speed: 0.18 + fracB * 0.24,
        phase: fracC * Math.PI * 2,
        driftX: 0.18 + fracA * 0.22,
        driftY: 0.22 + fracB * 0.26,
      };
      moteSpecs.push(spec);

      _dummy.position.set(spec.baseX, spec.baseY, spec.baseZ);
      _dummy.scale.setScalar(spec.scale);
      _dummy.updateMatrix();
      moteMesh.setMatrixAt(i, _dummy.matrix);

      _color.setHex(initialPalette.motes[i % initialPalette.motes.length]);
      moteMesh.setColorAt(i, _color);
    }
    moteMesh.instanceMatrix.needsUpdate = true;
    if (moteMesh.instanceColor) moteMesh.instanceColor.needsUpdate = true;
    moteMesh.computeBoundingSphere();
    scene.add(moteMesh);

    // Pre-warm shaders on GPU devices
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    let isMobileViewport = window.innerWidth < 640;
    const syncResponsiveFraming = () => {
      const width = container.clientWidth || window.innerWidth;
      const height = container.clientHeight || window.innerHeight;
      if (width <= 0 || height <= 0) return;

      isMobileViewport = width < 640;
      const dprCap = isMobileViewport ? 1.5 : 2;
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, dprCap));
      renderer.setSize(width, height, false);

      camera.aspect = width / height;
      camera.fov = isMobileViewport ? 52 : 44;
      camera.updateProjectionMatrix();

      for (const rig of frondRigs) {
        rig.group.position.x = isMobileViewport ? rig.baseX * rig.mobileXFactor : rig.baseX;
      }
    };

    const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let prefersReducedMotion = Boolean(motionQuery?.matches);

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;
    const timer = new THREE.Timer();
    timer.connect(document);

    function afterDraw(cb: () => void) {
      if (disposed) return;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) return;
          const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      } else {
        frameId = window.setTimeout(cb, 80);
      }
    }

    function updateSceneTransforms(elapsed: number) {
      for (const rig of frondRigs) {
        const sway = Math.sin(elapsed * rig.swaySpeed + rig.swayPhase) * rig.swayAmp;
        const bob = Math.cos(elapsed * (rig.swaySpeed * 0.8) + rig.swayPhase) * (rig.swayAmp * 1.4);
        rig.group.rotation.z = rig.baseRotZ + sway;
        rig.group.rotation.x = rig.baseRotX + sway * 0.5;
        rig.group.position.y = rig.baseY + bob;
      }

      const xStretch = isMobileViewport ? 0.5 : 1;
      for (let i = 0; i < moteCount; i++) {
        const s = moteSpecs[i];
        _dummy.position.set(
          (s.baseX + Math.sin(elapsed * s.speed + s.phase) * s.driftX) * xStretch,
          s.baseY + Math.cos(elapsed * (s.speed * 0.85) + s.phase) * s.driftY,
          s.baseZ,
        );
        _dummy.rotation.set(elapsed * 0.12 + s.phase, elapsed * 0.15, 0);
        _dummy.scale.setScalar(s.scale);
        _dummy.updateMatrix();
        moteMesh.setMatrixAt(i, _dummy.matrix);
      }
      moteMesh.instanceMatrix.needsUpdate = true;
    }

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = window.requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        renderer.render(scene, camera);
        const done = () => {
          renderBusy = false;
          if (renderDirty && !disposed) requestRender();
        };
        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    function tick(timestamp?: number) {
      if (disposed || prefersReducedMotion || document.hidden) return;
      timer.update(timestamp);
      const elapsed = timer.getElapsed();
      updateSceneTransforms(elapsed);
      renderer.render(scene, camera);
      if (isSoftwareGl) afterDraw(() => tick());
      else frameId = window.requestAnimationFrame(tick);
    }

    function startOrDrawStatic() {
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      if (disposed || document.hidden) return;
      if (prefersReducedMotion) {
        updateSceneTransforms(0.4);
        requestRender();
      } else {
        timer.reset();
        tick();
      }
    }

    applyThemeRef.current = (nextTheme) => {
      const p = nextTheme === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;
      (scene.background as THREE.Color).setHex(p.background);
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.setHex(p.background);
        scene.fog.density = p.fogDensity;
      }
      hemiLight.color.setHex(p.hemiSky);
      hemiLight.groundColor.setHex(p.hemiGround);
      keyLight.color.setHex(p.keyLight);
      rimLight.color.setHex(p.hemiSky);

      stemMaterial.color.setHex(p.stem);
      stemMaterial.opacity = p.stemOpacity;
      leafMaterials.forEach((mat, i) => {
        mat.color.setHex(p.leaves[i % p.leaves.length]);
        mat.opacity = p.leafOpacity;
      });
      moteMaterial.opacity = p.moteOpacity;
      for (let i = 0; i < moteCount; i++) {
        _color.setHex(p.motes[i % p.motes.length]);
        moteMesh.setColorAt(i, _color);
      }
      if (moteMesh.instanceColor) moteMesh.instanceColor.needsUpdate = true;

      if (prefersReducedMotion) requestRender();
    };

    syncResponsiveFraming();
    startOrDrawStatic();

    const resizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            syncResponsiveFraming();
            if (prefersReducedMotion) requestRender();
          })
        : null;
    resizeObserver?.observe(container);

    const handleWindowResize = () => {
      syncResponsiveFraming();
      if (prefersReducedMotion) requestRender();
    };
    window.addEventListener('resize', handleWindowResize, { passive: true });

    const handleVisibilityChange = () => {
      if (document.hidden) {
        window.cancelAnimationFrame(frameId);
        window.clearTimeout(frameId);
      } else {
        startOrDrawStatic();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    const handleMotionChange = (e: MediaQueryListEvent) => {
      prefersReducedMotion = e.matches;
      startOrDrawStatic();
    };
    motionQuery?.addEventListener?.('change', handleMotionChange);

    return () => {
      disposed = true;
      applyThemeRef.current = null;
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      timer.dispose();
      resizeObserver?.disconnect();
      window.removeEventListener('resize', handleWindowResize);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      motionQuery?.removeEventListener?.('change', handleMotionChange);

      for (const geo of disposableGeos) geo.dispose();
      for (const mat of disposableMats) mat.dispose();
      envTarget.dispose();
      scene.clear();
      renderer.dispose();
      if (canvas.parentNode === container) {
        container.removeChild(canvas);
      }
    };
  }, []);

  return (
    <div
      ref={mountRef}
      data-testid="botanical-3d-background"
      aria-hidden="true"
      className="fixed inset-0 z-0 pointer-events-none overflow-hidden"
    />
  );
}
