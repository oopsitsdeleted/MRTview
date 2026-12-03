import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useRef, type MutableRefObject } from 'react';
import {
  buildTrainRenderGeoJSON,
  sampleRoutePose,
  sampleSmoothChordBearingDeg,
} from '../track/spline';
import type { ActiveRoute, MrtNetworkData } from '../track/types';
import {
  BuildingAvoidingCameraDirector,
  extractObstaclesFromFeatures,
  extractRoadSegmentsFromFeatures,
} from './cameraDirector';
import {
  buildSingapore3DStyle,
  buildSolidBuildingFilter,
  buildXrayBuildingFilter,
  buildZoneBuildingPatterns,
  type MapProvider,
  type VisualTheme,
} from './styles';
import {
  getSgTextureImageData,
  registerSgTextures,
  SG_TEXTURE_IDS,
  type SgTextureId,
} from './textures';
import type { SgZoneType } from './zoning';

export type CameraMode = 'street' | 'chase' | 'isometric' | 'free';

export interface LiveMotionState {
  segmentIndex: number;
  s: number;
  velocityMps: number;
}

export interface CameraDirectorStatus {
  blockingCount: number;
  trainUnderBuilding: boolean;
  xrayActive: boolean;
  roadLocked: boolean;
}

interface MRTMapViewProps {
  network: MrtNetworkData;
  route: ActiveRoute;
  /** Mutable 60 Hz motion ref driven directly by physics loop (eliminates 20 Hz React judder!) */
  liveMotionRef: MutableRefObject<LiveMotionState>;
  theme: VisualTheme;
  mapProvider: MapProvider;
  zoneType: SgZoneType;
  cameraMode: CameraMode;
  jumpNonce: number;
  onUserDragFree: () => void;
  onCameraStatusChange?: (status: CameraDirectorStatus) => void;
}

function buildNetworkLinesGeoJSON(
  network: MrtNetworkData,
  activeLineId: string
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  for (const line of network.lines) {
    for (const seg of line.segments) {
      features.push({
        type: 'Feature',
        properties: {
          lineId: line.id,
          color: line.color,
          accentColor: line.accentColor,
          active: line.id === activeLineId,
          underground: seg.underground,
        },
        geometry: {
          type: 'LineString',
          coordinates: seg.coordinates,
        },
      });
    }
  }
  return { type: 'FeatureCollection', features };
}

function buildRouteStationsGeoJSON(
  route: ActiveRoute
): GeoJSON.FeatureCollection {
  const seen = new Set<string>();
  const features: GeoJSON.Feature[] = [];

  const pushStation = (
    st: ActiveRoute['segments'][number]['fromStation'],
    orderIndex: number
  ) => {
    if (seen.has(st.code)) return;
    seen.add(st.code);
    features.push({
      type: 'Feature',
      properties: {
        code: st.code,
        name: st.name,
        label: `${st.code} ${st.name}`,
        orderIndex,
        color: route.line.color,
        accentColor: route.line.accentColor,
      },
      geometry: {
        type: 'Point',
        coordinates: [st.lng, st.lat],
      },
    });
  };

  route.segments.forEach((seg, idx) => {
    pushStation(seg.fromStation, idx);
    pushStation(seg.toStation, idx + 1);
  });

  return { type: 'FeatureCollection', features };
}

/**
 * 60 FPS WebGL 2 MapLibre GL 3D Underground & Elevated MRT Viewer with:
 * - Zero-judder 60 Hz ref-driven train & camera tracking
 * - Behind-train chase with Z-axis-only (up/down) altitude adaptation
 * - Selective translucency strictly for buildings blocking the camera sightline
 * - 100% solid opaque non-overlapping Singapore skyline walls + rooftop caps (zero Z-fighting)
 */
export function MRTMapView({
  network,
  route,
  liveMotionRef,
  theme,
  mapProvider,
  zoneType,
  cameraMode,
  jumpNonce,
  onUserDragFree,
  onCameraStatusChange,
}: MRTMapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const styleReadyRef = useRef(false);
  const lastBlockingKeyRef = useRef('');
  const directorRef = useRef<BuildingAvoidingCameraDirector>(
    new BuildingAvoidingCameraDirector()
  );

  const latestRef = useRef({
    network,
    route,
    theme,
    mapProvider,
    zoneType,
    cameraMode,
    onUserDragFree,
    onCameraStatusChange,
  });
  latestRef.current = {
    network,
    route,
    theme,
    mapProvider,
    zoneType,
    cameraMode,
    onUserDragFree,
    onCameraStatusChange,
  };

  /** Attach all custom MRT rail, station, and sculpted 3D rolling-stock layers */
  const attachOverlayLayers = (map: maplibregl.Map) => {
    registerSgTextures(map);
    lastBlockingKeyRef.current = '';

    const {
      network: net,
      route: activeRoute,
      theme: currentTheme,
      mapProvider: currentProvider,
    } = latestRef.current;

    const motion = liveMotionRef.current;
    const isNight = currentTheme === 'cyber-night';
    const isSat = currentProvider === 'satellite-3d';
    const trainGeo = buildTrainRenderGeoJSON(
      activeRoute,
      motion.segmentIndex,
      motion.s,
      motion.velocityMps
    );

    const addOrUpdateSource = (
      id: string,
      data: GeoJSON.FeatureCollection
    ) => {
      const existing = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
      if (existing) {
        existing.setData(data);
      } else {
        map.addSource(id, { type: 'geojson', data });
      }
    };

    addOrUpdateSource(
      'mrt-network',
      buildNetworkLinesGeoJSON(net, activeRoute.line.id)
    );
    addOrUpdateSource('mrt-active-segment', trainGeo.activeSegment);
    addOrUpdateSource('mrt-stations', buildRouteStationsGeoJSON(activeRoute));
    addOrUpdateSource('mrt-headlight', trainGeo.headlight);
    addOrUpdateSource('mrt-train-carriages', trainGeo.carriages);
    addOrUpdateSource('mrt-train-windows', trainGeo.carriageWindows);
    addOrUpdateSource('mrt-train-beacon', trainGeo.beacon);

    const buildingsLayerId = map.getLayer('sg-3d-buildings')
      ? 'sg-3d-buildings'
      : undefined;

    if (!map.getLayer('mrt-context-lines')) {
      map.addLayer(
        {
          id: 'mrt-context-lines',
          type: 'line',
          source: 'mrt-network',
          filter: ['!=', ['get', 'active'], true],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': ['get', 'color'],
            'line-width': ['interpolate', ['linear'], ['zoom'], 12, 2.5, 17, 5.5],
            'line-opacity': isNight || isSat ? 0.45 : 0.35,
            'line-dasharray': [2, 2],
          },
        },
        buildingsLayerId
      );
    }

    if (!map.getLayer('mrt-active-line-glow')) {
      map.addLayer(
        {
          id: 'mrt-active-line-glow',
          type: 'line',
          source: 'mrt-network',
          filter: ['==', ['get', 'active'], true],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': activeRoute.line.accentColor,
            'line-width': ['interpolate', ['linear'], ['zoom'], 12, 12, 17, 28],
            'line-blur': 10,
            'line-opacity': isNight ? 0.55 : 0.45,
          },
        },
        buildingsLayerId
      );
    }

    if (!map.getLayer('mrt-active-line-core')) {
      map.addLayer(
        {
          id: 'mrt-active-line-core',
          type: 'line',
          source: 'mrt-network',
          filter: ['==', ['get', 'active'], true],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': activeRoute.line.color,
            'line-width': ['interpolate', ['linear'], ['zoom'], 12, 4, 17, 9],
            'line-opacity': 0.92,
          },
        },
        buildingsLayerId
      );
    }

    if (!map.getLayer('mrt-segment-upcoming')) {
      map.addLayer(
        {
          id: 'mrt-segment-upcoming',
          type: 'line',
          source: 'mrt-active-segment',
          filter: ['==', ['get', 'part'], 'upcoming'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': '#ffffff',
            'line-width': ['interpolate', ['linear'], ['zoom'], 13, 3.5, 17, 6.5],
            'line-dasharray': [1.4, 1.4],
            'line-opacity': 0.95,
          },
        },
        buildingsLayerId
      );
    }

    if (!map.getLayer('mrt-segment-traversed')) {
      map.addLayer(
        {
          id: 'mrt-segment-traversed',
          type: 'line',
          source: 'mrt-active-segment',
          filter: ['==', ['get', 'part'], 'traversed'],
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': activeRoute.line.accentColor,
            'line-width': ['interpolate', ['linear'], ['zoom'], 13, 5, 17, 10],
            'line-opacity': 0.98,
          },
        },
        buildingsLayerId
      );
    }

    if (!map.getLayer('mrt-headlight-cone')) {
      map.addLayer(
        {
          id: 'mrt-headlight-cone',
          type: 'fill',
          source: 'mrt-headlight',
          paint: {
            'fill-color': isNight ? '#38bdf8' : '#fef08a',
            'fill-opacity': isNight ? 0.34 : 0.3,
          },
        },
        buildingsLayerId
      );
    }

    // Subtle X-ray surface route guide rendered cleanly even across translucent buildings
    if (!map.getLayer('mrt-route-xray-guide')) {
      map.addLayer({
        id: 'mrt-route-xray-guide',
        type: 'line',
        source: 'mrt-active-segment',
        filter: ['==', ['get', 'part'], 'upcoming'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': activeRoute.line.accentColor,
          'line-width': ['interpolate', ['linear'], ['zoom'], 13, 2, 17, 4],
          'line-dasharray': [1.5, 2],
          'line-opacity': 0.65,
        },
      });
    }

    // Draw opaque 3D MRT train BEFORE the translucent `sg-3d-buildings-xray` layer
    // (standard WebGL opaque-before-transparent order!) so alpha-blended ghosted
    // skyscrapers reveal 78% of the crisp 3D train right through their walls!
    const xrayLayerId = map.getLayer('sg-3d-buildings-xray')
      ? 'sg-3d-buildings-xray'
      : undefined;

    // 1. Textured MRT cabin window & sliding-door side band (strictly non-overlapping!)
    if (!map.getLayer('mrt-train-windows-3d')) {
      map.addLayer(
        {
          id: 'mrt-train-windows-3d',
          type: 'fill-extrusion',
          source: 'mrt-train-windows',
          paint: {
            'fill-extrusion-pattern': ['get', 'textureId'],
            'fill-extrusion-base': ['get', 'base'],
            'fill-extrusion-height': ['get', 'height'],
            'fill-extrusion-opacity': 1.0,
          },
        },
        xrayLayerId
      );
    }

    // 2. Sculpted MRT train body (100% opaque -> zero Z-fighting, rendered before X-ray glass!)
    if (!map.getLayer('mrt-train-3d')) {
      map.addLayer(
        {
          id: 'mrt-train-3d',
          type: 'fill-extrusion',
          source: 'mrt-train-carriages',
          paint: {
            'fill-extrusion-color': ['get', 'color'],
            'fill-extrusion-base': ['get', 'base'],
            'fill-extrusion-height': ['get', 'height'],
            'fill-extrusion-opacity': 1.0,
          },
        },
        xrayLayerId
      );
    }

    // Slender translucent X-ray surface locator spire
    if (!map.getLayer('mrt-train-spire')) {
      map.addLayer({
        id: 'mrt-train-spire',
        type: 'fill-extrusion',
        source: 'mrt-train-beacon',
        filter: ['==', ['get', 'role'], 'spire'],
        paint: {
          'fill-extrusion-color': activeRoute.line.accentColor,
          'fill-extrusion-base': ['get', 'base'],
          'fill-extrusion-height': ['get', 'height'],
          'fill-extrusion-opacity': isNight ? 0.3 : 0.22,
        },
      });
    }

    if (!map.getLayer('mrt-train-halo')) {
      map.addLayer({
        id: 'mrt-train-halo',
        type: 'circle',
        source: 'mrt-train-beacon',
        filter: ['==', ['get', 'role'], 'halo'],
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 10, 17, 22],
          'circle-color': activeRoute.line.accentColor,
          'circle-opacity': isNight ? 0.24 : 0.18,
          'circle-stroke-width': 2.2,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-opacity': 0.88,
          'circle-pitch-alignment': 'map',
        },
      });
    }

    // Station Beacons & Labels
    if (!map.getLayer('mrt-station-halos')) {
      map.addLayer({
        id: 'mrt-station-halos',
        type: 'circle',
        source: 'mrt-stations',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 6, 17, 14],
          'circle-color': activeRoute.line.color,
          'circle-opacity': 0.32,
          'circle-stroke-width': 2.2,
          'circle-stroke-color': activeRoute.line.accentColor,
          'circle-pitch-alignment': 'map',
        },
      });
    }

    if (!map.getLayer('mrt-station-cores')) {
      map.addLayer({
        id: 'mrt-station-cores',
        type: 'circle',
        source: 'mrt-stations',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 3.5, 17, 6.5],
          'circle-color': '#ffffff',
          'circle-stroke-width': 2.5,
          'circle-stroke-color': activeRoute.line.color,
          'circle-pitch-alignment': 'map',
        },
      });
    }

    if (!map.getLayer('mrt-station-labels')) {
      map.addLayer({
        id: 'mrt-station-labels',
        type: 'symbol',
        source: 'mrt-stations',
        minzoom: 12.2,
        layout: {
          'text-field': ['get', 'label'],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 12.5, 11, 17, 14.5],
          'text-offset': [0, -1.4],
          'text-anchor': 'bottom',
          'text-allow-overlap': false,
        },
        paint: {
          'text-color': isNight || isSat ? '#ffffff' : '#0f172a',
          'text-halo-color':
            isNight || isSat ? 'rgba(6, 10, 20, 0.92)' : '#ffffff',
          'text-halo-width': 2.4,
        },
      });
    }
  };

  // Initialize MapLibre instance once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialPose = sampleRoutePose(
      route,
      liveMotionRef.current.segmentIndex,
      liveMotionRef.current.s
    );
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: buildSingapore3DStyle(theme, mapProvider, zoneType),
      center: [initialPose.lng, initialPose.lat],
      zoom: 18.65,
      pitch: 81.2,
      bearing: initialPose.bearingDeg,
      maxPitch: 85,
      minZoom: 11,
      maxZoom: 19.5,
      canvasContextAttributes: { antialias: true },
      attributionControl: false,
    });

    map.addControl(
      new maplibregl.AttributionControl({
        compact: true,
        customAttribution:
          'Imagery © Esri · © OpenStreetMap · OpenFreeMap · OneMap © SLA',
      }),
      'bottom-left'
    );

    map.on('styleimagemissing', (e) => {
      if ((SG_TEXTURE_IDS as readonly string[]).includes(e.id)) {
        map.addImage(e.id, getSgTextureImageData(e.id as SgTextureId), {
          pixelRatio: 1,
        });
      }
    });

    map.on('style.load', () => {
      styleReadyRef.current = true;
      attachOverlayLayers(map);
    });

    const handleManualInteract = (e: { originalEvent?: Event }) => {
      if (e.originalEvent && latestRef.current.cameraMode !== 'free') {
        latestRef.current.onUserDragFree();
      }
    };
    map.on('dragstart', handleManualInteract);
    map.on('rotatestart', handleManualInteract);

    mapRef.current = map;

    return () => {
      styleReadyRef.current = false;
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Hot-swap Visual Theme or Map Provider live without resetting ride progress
  const prevStyleKeyRef = useRef(`${theme}:${mapProvider}`);
  useEffect(() => {
    const key = `${theme}:${mapProvider}`;
    if (key === prevStyleKeyRef.current) return;
    prevStyleKeyRef.current = key;

    const map = mapRef.current;
    if (!map) return;
    styleReadyRef.current = false;
    map.setStyle(buildSingapore3DStyle(theme, mapProvider, zoneType), {
      diff: false,
    });
  }, [theme, mapProvider, zoneType]);

  // Live zero-flicker district-zone building texture swap when crossing Singapore zones
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current || mapProvider !== 'satellite-3d') return;
    const { facadePattern, rooftopPattern } = buildZoneBuildingPatterns(
      theme,
      zoneType
    );
    if (map.getLayer('sg-3d-buildings')) {
      map.setPaintProperty(
        'sg-3d-buildings',
        'fill-extrusion-pattern',
        facadePattern
      );
    }
    if (map.getLayer('sg-3d-rooftops')) {
      map.setPaintProperty(
        'sg-3d-rooftops',
        'fill-extrusion-pattern',
        rooftopPattern
      );
    }
  }, [zoneType, theme, mapProvider]);

  // Refresh network & station overlay colors/markers when active route changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleReadyRef.current) return;

    (
      map.getSource('mrt-network') as maplibregl.GeoJSONSource | undefined
    )?.setData(buildNetworkLinesGeoJSON(network, route.line.id));
    (
      map.getSource('mrt-stations') as maplibregl.GeoJSONSource | undefined
    )?.setData(buildRouteStationsGeoJSON(route));

    if (map.getLayer('mrt-active-line-glow')) {
      map.setPaintProperty('mrt-active-line-glow', 'line-color', route.line.accentColor);
    }
    if (map.getLayer('mrt-active-line-core')) {
      map.setPaintProperty('mrt-active-line-core', 'line-color', route.line.color);
    }
    if (map.getLayer('mrt-segment-traversed')) {
      map.setPaintProperty('mrt-segment-traversed', 'line-color', route.line.accentColor);
    }
    if (map.getLayer('mrt-route-xray-guide')) {
      map.setPaintProperty('mrt-route-xray-guide', 'line-color', route.line.accentColor);
    }
    if (map.getLayer('mrt-train-spire')) {
      map.setPaintProperty('mrt-train-spire', 'fill-extrusion-color', route.line.accentColor);
    }
    if (map.getLayer('mrt-train-halo')) {
      map.setPaintProperty('mrt-train-halo', 'circle-color', route.line.accentColor);
    }
    if (map.getLayer('mrt-station-halos')) {
      map.setPaintProperty('mrt-station-halos', 'circle-color', route.line.color);
      map.setPaintProperty('mrt-station-halos', 'circle-stroke-color', route.line.accentColor);
    }
    if (map.getLayer('mrt-station-cores')) {
      map.setPaintProperty('mrt-station-cores', 'circle-stroke-color', route.line.color);
    }

    directorRef.current.reset();
    lastBlockingKeyRef.current = '';
  }, [network, route]);

  // Snap camera cleanly when user jumps to a new station
  useEffect(() => {
    if (jumpNonce > 0) {
      directorRef.current.reset();
      lastBlockingKeyRef.current = '';
    }
  }, [jumpNonce]);

  // True 60 FPS continuous train geometry + behind-train Z-axis camera + selective sightline translucency
  useEffect(() => {
    let rafId = 0;
    let lastFrameMs = performance.now();
    let lastObstacleScanMs = 0;
    let lastStatusEmitMs = 0;

    let lastXrayFallback = false;

    const applyBlockingFilter = (
      map: maplibregl.Map,
      ids: (string | number)[],
      xrayActive: boolean
    ) => {
      const key = ids.map(String).sort().join(',');
      if (key !== lastBlockingKeyRef.current) {
        lastBlockingKeyRef.current = key;

        const solidFilter = buildSolidBuildingFilter(ids);
        const xrayFilter = buildXrayBuildingFilter(ids);

        if (map.getLayer('sg-3d-buildings')) {
          map.setFilter('sg-3d-buildings', solidFilter);
        }
        if (map.getLayer('sg-3d-rooftops')) {
          map.setFilter('sg-3d-rooftops', solidFilter);
        }
        if (map.getLayer('sg-3d-buildings-xray')) {
          map.setFilter('sg-3d-buildings-xray', xrayFilter);
        }
      }

      // If vector tile buildings lack native feature IDs (common in OpenFreeMap planet tiles),
      // smoothly fade solid buildings to translucent glass whenever the sightline is blocked,
      // and restore crisp 100% solid opacity immediately when back on an open street!
      const useFallbackFade = xrayActive && ids.length === 0;
      if (useFallbackFade !== lastXrayFallback) {
        lastXrayFallback = useFallbackFade;
        const isSat = latestRef.current.mapProvider === 'satellite-3d';
        const isNight = latestRef.current.theme === 'cyber-night';
        const baseWallOpacity = isSat ? 1.0 : isNight ? 0.78 : 0.88;
        if (map.getLayer('sg-3d-buildings')) {
          map.setPaintProperty(
            'sg-3d-buildings',
            'fill-extrusion-opacity',
            useFallbackFade ? 0.34 : baseWallOpacity
          );
        }
        if (map.getLayer('sg-3d-rooftops')) {
          map.setPaintProperty(
            'sg-3d-rooftops',
            'fill-extrusion-opacity',
            useFallbackFade ? 0.14 : 1.0
          );
        }
      }
    };

    const tick = (nowMs: number) => {
      const dt = Math.min(0.05, Math.max(0.004, (nowMs - lastFrameMs) / 1000));
      lastFrameMs = nowMs;

      const map = mapRef.current;
      if (map && styleReadyRef.current) {
        const {
          route: activeRoute,
          cameraMode: mode,
          onCameraStatusChange: emitStatus,
        } = latestRef.current;

        // Read true 60 Hz continuous motion directly (zero 20 Hz React stepping!)
        const motion = liveMotionRef.current;
        const currentPose = sampleRoutePose(
          activeRoute,
          motion.segmentIndex,
          motion.s
        );
        const smoothHeadingDeg = sampleSmoothChordBearingDeg(
          activeRoute,
          motion.segmentIndex,
          motion.s
        );
        const v = motion.velocityMps;

        const trainGeo = buildTrainRenderGeoJSON(
          activeRoute,
          motion.segmentIndex,
          motion.s,
          v
        );

        (
          map.getSource('mrt-train-carriages') as
            | maplibregl.GeoJSONSource
            | undefined
        )?.setData(trainGeo.carriages);
        (
          map.getSource('mrt-train-windows') as
            | maplibregl.GeoJSONSource
            | undefined
        )?.setData(trainGeo.carriageWindows);
        (
          map.getSource('mrt-headlight') as maplibregl.GeoJSONSource | undefined
        )?.setData(trainGeo.headlight);
        (
          map.getSource('mrt-train-beacon') as
            | maplibregl.GeoJSONSource
            | undefined
        )?.setData(trainGeo.beacon);
        (
          map.getSource('mrt-active-segment') as
            | maplibregl.GeoJSONSource
            | undefined
        )?.setData(trainGeo.activeSegment);

        if (mode !== 'free') {
          const director = directorRef.current;
          const viewportH = containerRef.current?.clientHeight || 720;

          if (
            (mode === 'street' || mode === 'chase') &&
            nowMs - lastObstacleScanMs >= 200
          ) {
            lastObstacleScanMs = nowMs;
            try {
              const rawBuildings = map.querySourceFeatures('openfreemap', {
                sourceLayer: 'building',
              });
              const rawRoads = map.querySourceFeatures('openfreemap', {
                sourceLayer: 'transportation',
              });
              const obstacles = extractObstaclesFromFeatures(
                rawBuildings,
                currentPose.lng,
                currentPose.lat,
                290
              );
              const roads = extractRoadSegmentsFromFeatures(
                rawRoads,
                currentPose.lng,
                currentPose.lat,
                290
              );
              director.evaluateObstacles(
                currentPose.lng,
                currentPose.lat,
                smoothHeadingDeg,
                v,
                obstacles,
                mode,
                roads,
                viewportH
              );
            } catch {
              // Vector tiles may still be loading
            }
          }

          const cam = director.step(
            currentPose.lng,
            currentPose.lat,
            smoothHeadingDeg,
            v,
            mode,
            dt,
            viewportH
          );

          // Turn buildings blocking the camera sightline translucent (per-ID or smooth GPU fade)
          applyBlockingFilter(map, cam.blockingBuildingIds, cam.xrayActive);

          map.jumpTo({
            center: [cam.targetLng, cam.targetLat],
            bearing: cam.bearingDeg,
            pitch: cam.pitchDeg,
            zoom: cam.zoom,
          });

          if (emitStatus && nowMs - lastStatusEmitMs >= 200) {
            lastStatusEmitMs = nowMs;
            emitStatus({
              blockingCount: cam.blockingBuildingIds.length,
              trainUnderBuilding: cam.trainUnderBuilding,
              xrayActive: cam.xrayActive,
              roadLocked: cam.roadLocked,
            });
          }
        } else {
          // In Free Camera mode, restore all buildings to crisp solid 100% opacity
          applyBlockingFilter(map, [], false);
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [liveMotionRef]);

  useEffect(() => {
    if (cameraMode !== 'free' && mapRef.current) {
      const center = mapRef.current.getCenter();
      directorRef.current.syncFromMap(
        center.lng,
        center.lat,
        mapRef.current.getBearing(),
        mapRef.current.getPitch(),
        mapRef.current.getZoom()
      );
    }
  }, [cameraMode]);

  return (
    <div
      ref={containerRef}
      className="mrt-map-canvas"
      aria-label="3D Singapore MRT Map"
    />
  );
}
