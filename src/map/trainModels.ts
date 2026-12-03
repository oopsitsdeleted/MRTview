/** Shared mapping from every Singapore MRT line to the user's personalized Blender `.glb` models */
export function getBlenderModelFilesForLine(lineId: string): {
  cab: string;
  mid: string;
} {
  switch (lineId) {
    case 'DTL':
      return { cab: 'mrt-c951-cab.glb', mid: 'mrt-c951-mid.glb' };
    case 'CCL':
    case 'CCE':
      return { cab: 'mrt-c851e-ccl-cab.glb', mid: 'mrt-c851e-ccl-mid.glb' };
    case 'NEL':
      return { cab: 'mrt-c851e-nel-cab.glb', mid: 'mrt-c851e-nel-mid.glb' };
    case 'TEL':
      return { cab: 'mrt-t251-cab.glb', mid: 'mrt-t251-mid.glb' };
    case 'NSL':
    case 'EWL':
    case 'CGL':
    default:
      return { cab: 'mrt-r151-cab.glb', mid: 'mrt-r151-mid.glb' };
  }
}

/** Return clean absolute `.glb` URL (NO query string — Google Model3DElement checks `.glb` suffix!) */
export function getAbsoluteModelUrl(fileName: string): string {
  const base = import.meta.env.BASE_URL || '/';
  return new URL(`${base}models/${fileName}`, window.location.href).href;
}
