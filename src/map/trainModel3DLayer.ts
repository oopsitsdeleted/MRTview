import maplibregl from 'maplibre-gl';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { MutableRefObject } from 'react';
import { sampleRoutePose, sampleTrainCarPoses } from '../track/spline';
import type { ActiveRoute } from '../track/types';
import type { LiveMotionState } from './MRTMapView';
import { getAbsoluteModelUrl, getBlenderModelFilesForLine } from './trainModels';

const DEG2RAD = Math.PI / 180;

// Module-level GLB template cache so hot-swapping themes (Daylight/Night) or providers
// (Satellite AR / OneMap HD / Vector AR) reuses already-parsed Blender geometries instantaneously!
const glbCache = new Map<string, Promise<THREE.Group>>();
const gltfLoader = new GLTFLoader();

function loadGlbTemplate(url: string): Promise<THREE.Group> {
  let pending = glbCache.get(url);
  if (!pending) {
    pending = new Promise<THREE.Group>((resolve, reject) => {
      gltfLoader.load(
        url,
        (gltf) => {
          // Ensure double-sided rendering and disable Three.js auto frustum culling
          // (MapLibre supplies a custom Mercator projectionMatrix directly).
          gltf.scene.traverse((obj) => {
            obj.frustumCulled = false;
            if ((obj as THREE.Mesh).isMesh) {
              const mesh = obj as THREE.Mesh;
              const mats = Array.isArray(mesh.material)
                ? mesh.material
                : [mesh.material];
              for (const m of mats) {
                if (m) m.side = THREE.DoubleSide;
              }
            }
          });
          resolve(gltf.scene);
        },
        undefined,
        (err) => {
          glbCache.delete(url);
          reject(err);
        }
      );
    });
    glbCache.set(url, pending);
  }
  return pending;
}

export interface BlenderTrainLayerOptions {
  id: string;
  getRoute: () => ActiveRoute;
  liveMotionRef: MutableRefObject<LiveMotionState>;
  isNight: () => boolean;
}

/**
 * MapLibre GL JS v5 Custom 3D WebGL Layer (Three.js + GLTFLoader) rendering the user's
 * personalized Blender `.glb` train models across ALL MapLibre modes:
 *   - Satellite AR
 *   - OneMap HD
 *   - Vector AR
 *
 * Our Blender `.glb` exports are Z-up with front nose at -Y and right at +X, which
 * aligns directly with MapLibre's Mercator 3D frame (+X = East, -Y = North, +Z = Up)!
 */
export function createBlenderTrain3DLayer(
  opts: BlenderTrainLayerOptions
): maplibregl.CustomLayerInterface {
  let mapInstance: maplibregl.Map | null = null;
  let renderer: THREE.WebGLRenderer | null = null;
  let scene: THREE.Scene | null = null;
  let camera: THREE.Camera | null = null;
  let hemiLight: THREE.HemisphereLight | null = null;
  let sunLight: THREE.DirectionalLight | null = null;
  let fillLight: THREE.DirectionalLight | null = null;

  let activeLineKey = '';
  let loadGeneration = 0;
  let carGroups: THREE.Group[] = [];
  let disposed = false;

  const clearCars = () => {
    if (!scene) return;
    for (const grp of carGroups) {
      scene.remove(grp);
    }
    carGroups = [];
  };

  const ensureModelsForLine = (lineId: string, carCount: number) => {
    const key = `${lineId}:${carCount}`;
    if (key === activeLineKey || !scene) return;
    activeLineKey = key;
    const gen = ++loadGeneration;
    clearCars();

    const files = getBlenderModelFilesForLine(lineId);
    const cabUrl = getAbsoluteModelUrl(files.cab);
    const midUrl = getAbsoluteModelUrl(files.mid);

    void Promise.all([loadGlbTemplate(cabUrl), loadGlbTemplate(midUrl)])
      .then(([cabTemplate, midTemplate]) => {
        if (disposed || gen !== loadGeneration || !scene) return;
        const built: THREE.Group[] = [];
        for (let i = 0; i < carCount; i++) {
          const isCab = i === 0 || i === carCount - 1;
          const clone = (isCab ? cabTemplate : midTemplate).clone(true);
          const wrapper = new THREE.Group();
          wrapper.add(clone);
          scene.add(wrapper);
          built.push(wrapper);
        }
        carGroups = built;
        mapInstance?.triggerRepaint();
      })
      .catch((err) => {
        console.warn('Failed to load Blender MRT GLB model for MapLibre:', err);
      });
  };

  return {
    id: opts.id,
    type: 'custom',
    renderingMode: '3d',

    onAdd(map: maplibregl.Map, gl: WebGLRenderingContext | WebGL2RenderingContext) {
      disposed = false;
      mapInstance = map;
      scene = new THREE.Scene();
      camera = new THREE.Camera();

      // Balanced studio + tropical daylight lighting (Z-up) so every sculpted cab & livery pops!
      hemiLight = new THREE.HemisphereLight(0xf8fafc, 0x475569, 1.55);
      hemiLight.position.set(0, 0, 1);
      scene.add(hemiLight);

      sunLight = new THREE.DirectionalLight(0xfff7ed, 1.45);
      sunLight.position.set(0.7, -0.6, 1.4).normalize();
      scene.add(sunLight);

      fillLight = new THREE.DirectionalLight(0xbae6fd, 0.75);
      fillLight.position.set(-0.8, 0.7, 0.6).normalize();
      scene.add(fillLight);

      renderer = new THREE.WebGLRenderer({
        canvas: map.getCanvas(),
        context: gl,
        antialias: true,
      });
      renderer.autoClear = false;
      renderer.outputColorSpace = THREE.SRGBColorSpace;

      const route = opts.getRoute();
      const cars = sampleTrainCarPoses(
        route,
        opts.liveMotionRef.current.segmentIndex,
        opts.liveMotionRef.current.s
      );
      ensureModelsForLine(route.line.id, cars.length);
    },

    render(_gl: WebGLRenderingContext | WebGL2RenderingContext, args: unknown) {
      if (!renderer || !scene || !camera) return;

      const route = opts.getRoute();
      const motion = opts.liveMotionRef.current;
      const cars = sampleTrainCarPoses(route, motion.segmentIndex, motion.s);
      ensureModelsForLine(route.line.id, cars.length);

      if (carGroups.length === 0 || cars.length === 0) return;

      // Adapt lighting smoothly between Daylight and Night themes
      const night = opts.isNight();
      if (hemiLight && sunLight && fillLight) {
        hemiLight.intensity = night ? 1.15 : 1.65;
        sunLight.intensity = night ? 0.95 : 1.45;
        fillLight.intensity = night ? 0.85 : 0.7;
      }

      // Extract MapLibre v5 `defaultProjectionData.mainMatrix` (fallback to v4 raw matrix array)
      const projInput = args as
        | { defaultProjectionData?: { mainMatrix?: ArrayLike<number> } }
        | ArrayLike<number>;
      const rawMatrix =
        (projInput as { defaultProjectionData?: { mainMatrix?: ArrayLike<number> } })
          ?.defaultProjectionData?.mainMatrix ?? (projInput as ArrayLike<number>);
      if (!rawMatrix) return;

      const pose = sampleRoutePose(route, motion.segmentIndex, motion.s);
      const altM = pose.depthM === 0 ? 0.9 : 0.45;
      const trainScale = 1.0; // Exact 1:1 real-world LTA rolling stock dimensions (3.20 m wide)

      // CRITICAL: Premultiply MapLibre's 64-bit mainMatrix by the lead car's Mercator origin
      // on the CPU in Float64! This keeps every carriage's GPU coordinates in clean local meters
      // around (0,0,0) instead of 0.788 + 2.5e-8 (which suffers Float32 ULP quantization!).
      const originMerc = maplibregl.MercatorCoordinate.fromLngLat(
        [cars[0].lng, cars[0].lat],
        altM
      );
      const meterScale = originMerc.meterInMercatorCoordinateUnits();

      const mainMat = new THREE.Matrix4().fromArray(rawMatrix);
      const originMat = new THREE.Matrix4()
        .makeTranslation(originMerc.x, originMerc.y, originMerc.z ?? 0)
        .scale(new THREE.Vector3(meterScale, meterScale, meterScale));

      camera.projectionMatrix.copy(mainMat).multiply(originMat);
      camera.matrixWorldInverse.identity();

      const count = Math.min(carGroups.length, cars.length);
      for (let i = 0; i < count; i++) {
        const car = cars[i];
        const grp = carGroups[i];
        const carMerc = maplibregl.MercatorCoordinate.fromLngLat(
          [car.lng, car.lat],
          altM
        );
        const dxM = (carMerc.x - originMerc.x) / meterScale;
        const dyM = (carMerc.y - originMerc.y) / meterScale;
        const dzM = ((carMerc.z ?? 0) - (originMerc.z ?? 0)) / meterScale;
        const carHeading = car.isTail
          ? (car.bearingDeg + 180) % 360
          : car.bearingDeg;

        grp.position.set(dxM, dyM, dzM);
        // Local -Y = front nose; MapLibre Mercator -Y = North -> +heading rotates clockwise N->E->S->W!
        grp.rotation.set(0, 0, carHeading * DEG2RAD);
        grp.scale.set(trainScale, trainScale, trainScale);
        grp.updateMatrixWorld(true);
      }

      renderer.resetState();
      renderer.render(scene, camera);
      renderer.resetState();
    },

    onRemove() {
      disposed = true;
      clearCars();
      activeLineKey = '';
      scene = null;
      camera = null;
      hemiLight = null;
      sunLight = null;
      fillLight = null;
      renderer = null;
      mapInstance = null;
    },
  };
}
