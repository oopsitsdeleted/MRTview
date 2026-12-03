const GMAPS_KEY_STORAGE = 'mrtview_google_maps_api_key_v1';

/** Return user-saved Google Maps API key (localStorage) or build-time env key */
export function getStoredGoogleMapsKey(): string {
  try {
    const saved = localStorage.getItem(GMAPS_KEY_STORAGE)?.trim();
    if (saved) return saved;
  } catch {
    // Ignore storage access errors
  }
  const envKey = (
    import.meta.env?.VITE_GOOGLE_MAPS_API_KEY as string | undefined
  )?.trim();
  return envKey || '';
}

export function setStoredGoogleMapsKey(key: string): void {
  try {
    const trimmed = key.trim();
    if (trimmed) {
      localStorage.setItem(GMAPS_KEY_STORAGE, trimmed);
    } else {
      localStorage.removeItem(GMAPS_KEY_STORAGE);
    }
  } catch {
    // Ignore storage access errors
  }
}

export interface GoogleMaps3DLibrary {
  Map3DElement: new (options?: Record<string, unknown>) => HTMLElement & {
    center: { lat: number; lng: number; altitude?: number };
    heading: number;
    tilt: number;
    range: number;
    mode?: string;
    defaultUIHidden?: boolean;
    append: (...nodes: Node[]) => void;
  };
  Polyline3DElement: new (options?: Record<string, unknown>) => HTMLElement & {
    path?: Array<{ lat: number; lng: number; altitude?: number }>;
    coordinates?: Array<{ lat: number; lng: number; altitude?: number }>;
    strokeColor?: string;
    strokeWidth?: number;
    altitudeMode?: string;
    extruded?: boolean;
    drawsOccludedSegments?: boolean;
  };
  Polygon3DElement: new (options?: Record<string, unknown>) => HTMLElement & {
    path?: Array<{ lat: number; lng: number; altitude?: number }>;
    outerCoordinates?: Array<{ lat: number; lng: number; altitude?: number }>;
    fillColor?: string;
    strokeColor?: string;
    strokeWidth?: number;
    altitudeMode?: string;
    extruded?: boolean;
    drawsOccludedSegments?: boolean;
  };
  Model3DElement?: new (options?: Record<string, unknown>) => HTMLElement & {
    src?: string;
    position?: { lat: number; lng: number; altitude?: number };
    orientation?: { heading: number; tilt: number; roll: number };
    scale?: number | { x: number; y: number; z: number };
    altitudeMode?: string;
  };
  Marker3DElement?: new (options?: Record<string, unknown>) => HTMLElement & {
    position?: { lat: number; lng: number; altitude?: number };
    label?: string;
    altitudeMode?: string;
    extruded?: boolean;
  };
}

let loadedKey: string | null = null;
let loadPromise: Promise<GoogleMaps3DLibrary> | null = null;

/**
 * Dynamically load Google Maps JS API (`maps3d` Photorealistic 3D Tiles) on demand.
 * Uses Google's official global callback + readiness polling so the very first paste
 * of an API key ALWAYS resolves cleanly (zero white-screen race condition!).
 */
export function loadGoogleMaps3DLibrary(
  apiKey: string
): Promise<GoogleMaps3DLibrary> {
  const key = apiKey.trim();
  if (!key) {
    return Promise.reject(new Error('Missing Google Maps API key.'));
  }

  if (loadPromise && loadedKey === key) {
    return loadPromise;
  }

  loadedKey = key;
  loadPromise = new Promise<GoogleMaps3DLibrary>((resolve, reject) => {
    const win = window as unknown as {
      google?: {
        maps?: {
          importLibrary?: (name: string) => Promise<unknown>;
        };
      };
      gm_authFailure?: () => void;
      __mrtviewGmapsReady?: () => void;
    };

    let settled = false;
    const safeResolve = (lib: GoogleMaps3DLibrary) => {
      if (settled) return;
      settled = true;
      resolve(lib);
    };
    const safeReject = (err: Error) => {
      if (settled) return;
      settled = true;
      loadPromise = null;
      reject(err);
    };

    const waitForImportLibrary = async (deadlineMs: number) => {
      while (Date.now() < deadlineMs) {
        if (win.google?.maps?.importLibrary) {
          try {
            const lib = (await win.google.maps.importLibrary(
              'maps3d'
            )) as GoogleMaps3DLibrary;
            if (!lib?.Map3DElement) {
              throw new Error(
                'Map3DElement is unavailable. Ensure Maps JavaScript API & Map Tiles API are enabled.'
              );
            }
            safeResolve(lib);
            return;
          } catch (err) {
            safeReject(
              err instanceof Error
                ? err
                : new Error('Failed to import Google Maps 3D library.')
            );
            return;
          }
        }
        await new Promise((r) => setTimeout(r, 40));
      }
      safeReject(
        new Error(
          'Timed out waiting for Google Maps 3D library. Check your API key and network connection.'
        )
      );
    };

    // If Maps JS API is already initialized for this key, import `maps3d` immediately
    if (win.google?.maps?.importLibrary) {
      void waitForImportLibrary(Date.now() + 5000);
      return;
    }

    const existing = document.getElementById('mrtview-gmaps-script');
    if (existing) existing.remove();

    win.gm_authFailure = () => {
      safeReject(
        new Error(
          'Google Maps rejected this API key (check HTTP referrer restrictions, Maps JavaScript API, and Map Tiles API).'
        )
      );
    };

    win.__mrtviewGmapsReady = () => {
      void waitForImportLibrary(Date.now() + 6000);
    };

    const script = document.createElement('script');
    script.id = 'mrtview-gmaps-script';
    script.async = true;
    script.defer = true;
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(
      key
    )}&v=beta&loading=async&libraries=maps3d&callback=__mrtviewGmapsReady`;

    script.onload = () => {
      // Backup trigger in case callback already fired or script loaded from cache
      void waitForImportLibrary(Date.now() + 6000);
    };
    script.onerror = () => {
      safeReject(
        new Error(
          'Network error loading Google Maps 3D script. Check your internet connection.'
        )
      );
    };

    document.head.appendChild(script);
  });

  return loadPromise;
}
