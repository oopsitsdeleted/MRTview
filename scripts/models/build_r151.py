r"""
Builds authentic, 1:1-scale Alstom Movia R151 (NSL/EWL/CGL) binary glTF 2.0 (.glb)
models for MRTview using Blender 5.3:
  - public/models/mrt-r151-cab-v4.glb  (23.89 m driving trailer, Y in [-11.945..+11.945])
  - public/models/mrt-r151-mid-v4.glb  (22.86 m motor car,       Y in [-11.430..+11.430])

Coordinate convention (Z-up right-handed, export_yup=False):
  - -Y : Front sculpted aerodynamic cab nose, LED headlights, Scharfenberg coupler
  - +Y : Rear bulkhead + arched multi-pleat rubber accordion gangway (both ends on mid)
  -  X : Exact 1:1 carbody width 3.20 m ([-1.60..+1.60], flush relief within +-1.63 m)
  -  Z : Exact 1:1 height 0.00 m (wheel tread on rail) to 3.70 m (HVAC crown)

Reference: https://www.sgtrains.com/train-r151.html

Usage:
  "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python scripts/models/build_r151.py
  Optional studio preview render (re-imports exported Z-up GLBs with -pi/2 X rotation):
  "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python scripts/models/build_r151.py -- --render path/to/r151_v4_preview.png
"""

import math
import os
import sys
import bmesh
import bpy
from mathutils import Matrix, Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
OUT_DIR = os.path.join(REPO_ROOT, "public", "models")
os.makedirs(OUT_DIR, exist_ok=True)

CAB_OUT = os.path.join(OUT_DIR, "mrt-r151-cab-v4.glb")
MID_OUT = os.path.join(OUT_DIR, "mrt-r151-mid-v4.glb")

# Exact 1:1 real-world envelope dimensions (meters)
HALF_W = 1.600
CAB_TARGET_LEN = 23.890     # 23.83 m + 0.06 m gangway seal overlap
MID_TARGET_LEN = 22.860     # 22.80 m + 0.06 m gangway seal overlap
TARGET_HEIGHT = 3.700       # Rail top (0.00) to HVAC shroud crown (3.70)

# Longitudinal carbody stations (pre-micro-calibration; already built at exact 1:1!)
GANGWAY_EXT = 0.410
CAB_HALF_L = CAB_TARGET_LEN * 0.5          # 11.945
CAB_REAR_Y = CAB_HALF_L - GANGWAY_EXT      # +11.535
CAB_NOSE_JOIN_Y = -9.150                   # Straight body -> sculpted FRP nose seam
CAB_NOSE_TIP_Y = -11.710                   # Rounded front bumper centerline crest
CAB_COUPLER_TIP_Y = -CAB_HALF_L            # -11.945 exact frontmost coupler head

MID_HALF_L = MID_TARGET_LEN * 0.5          # 11.430
MID_END_Y = MID_HALF_L - GANGWAY_EXT       # 11.020

# Vertical carbody heights (meters above rail tread Z = 0.000)
SILL_Z = 0.880
BELT_RED_LO = 1.490
BELT_RED_HI = 1.615
BELT_GAP_HI = 1.645
BELT_GRN_HI = 1.775
WIN_BAND_HI = 3.050
ROOF_CROWN_Z = 3.430
HVAC_CROWN_Z = 3.700

# 4 double sliding plug doors per side (uniform 5.30 m pitch matching wide R151 windows)
DOOR_W = 1.520
CAB_DOORS = (-7.20, -1.90, 3.40, 8.70)
MID_DOORS = (-7.95, -2.65, 2.65, 7.95)


# ---------------------------------------------------------------------------
# Cross-section profile helpers (right half X >= 0)
# ---------------------------------------------------------------------------
def build_half_profile():
    """
    Smooth modern Alstom Movia R151 half-profile from bottom center (0, SILL_Z)
    up around the gentle lower tumblehome, vertical waist, slightly inward-raked
    black window ribbon, smooth rounded cantrail shoulder, and flat-crowned barrel roof.
    Returns list of (x, z, band_name).
    """
    pts = [
        # Underbody floor pan closing underside
        (0.000, 0.855, "skirt_under"),
        (1.360, 0.855, "skirt_under"),
        (1.485, 0.880, "body_white"),
        # Gentle lower white tumblehome curve (Z: 0.88 -> 1.49)
        (1.545, 1.030, "body_white"),
        (1.584, 1.220, "body_white"),
        (1.599, 1.380, "body_white"),
        (1.600, BELT_RED_LO, "nsl_red"),
        # NSL red stripe (1.490 -> 1.615)
        (1.600, BELT_RED_HI, "body_white"),
        # Crisp white divider hairline (1.615 -> 1.645)
        (1.600, BELT_GAP_HI, "ewl_green"),
        # EWL green stripe (1.645 -> 1.775)
        (1.598, BELT_GRN_HI, "black_gloss"),
        # Slightly inward-raked glossy black panoramic window ribbon (1.775 -> 3.050)
        (1.588, 1.940, "black_gloss"),
        (1.564, 2.260, "black_gloss"),
        (1.530, 2.640, "black_gloss"),
        (1.494, 2.940, "black_gloss"),
        (1.474, WIN_BAND_HI, "roof_fairing"),
    ]
    # Smooth arched cantrail shoulder + barrel roof (3.050 -> 3.430)
    # 7 steps from theta=0 (cantrail) to pi/2 (crown)
    roof_pts = [
        (1.425, 3.165, "roof_fairing"),
        (1.330, 3.268, "roof_fairing"),
        (1.185, 3.338, "roof_slate"),
        (0.960, 3.382, "roof_slate"),
        (0.660, 3.410, "roof_slate"),
        (0.330, 3.425, "roof_slate"),
        (0.000, ROOF_CROWN_Z, "roof_slate"),
    ]
    pts.extend(roof_pts)
    return pts


HALF_PROFILE = build_half_profile()

# Side-wall Z -> X lookup table (from SILL_Z to ROOF_CROWN_Z)
_SIDE_ZX = [(z, x) for (x, z, _b) in HALF_PROFILE[2:]]


def side_x_at_z(z: float) -> float:
    """Exact carbody half-width X at height Z along the straight section."""
    if z <= _SIDE_ZX[0][0]:
        return _SIDE_ZX[0][1]
    if z >= _SIDE_ZX[-1][0]:
        return _SIDE_ZX[-1][1]
    for i in range(len(_SIDE_ZX) - 1):
        z0, x0 = _SIDE_ZX[i]
        z1, x1 = _SIDE_ZX[i + 1]
        if z0 <= z <= z1:
            t = (z - z0) / max(1e-6, z1 - z0)
            return x0 + (x1 - x0) * t
    return _SIDE_ZX[-1][1]


def side_normal_xz(z: float, side_sign: float) -> tuple:
    """Unit outward (nx, nz) normal on the carbody side wall at height Z."""
    dz = 0.015
    x_lo = side_x_at_z(max(SILL_Z, z - dz))
    x_hi = side_x_at_z(min(WIN_BAND_HI + 0.12, z + dz))
    dx = x_hi - x_lo
    span = min(WIN_BAND_HI + 0.12, z + dz) - max(SILL_Z, z - dz)
    # Tangent moving up is (side_sign * dx, span) -> outward normal is (side_sign * span, -dx)
    nx = side_sign * span
    nz = -dx
    ln = math.hypot(nx, nz) or 1.0
    return (nx / ln, nz / ln)


def full_profile_loop():
    """
    Mirror HALF_PROFILE into a full closed CCW loop (looking from +Y toward -Y):
    bottom center -> right (+X) -> top center -> left (-X).
    Returns list of (x, z, band_name_of_following_segment).
    """
    half = HALF_PROFILE
    full = []
    for x, z, b in half:
        full.append((x, z, b))
    # Mirror descending from top-center-1 down to bottom-center+1
    for i in range(len(half) - 2, 0, -1):
        x, z, _ = half[i]
        # Segment from half[i] down to half[i-1] carries half[i-1]'s band!
        b_seg = half[i - 1][2]
        full.append((-x, z, b_seg))
    return full


# ---------------------------------------------------------------------------
# Parametric Sculpted Alstom Movia R151 Front Nose Surface (Y <= -9.15)
# ---------------------------------------------------------------------------
def nose_center_y(z: float) -> float:
    """
    Side-view centerline silhouette Y(z) at X = 0 for the sculpted R151 cab mask.
    Smooth C1 piecewise spline:
      - 0.855..1.140: rounded lower chin bumper sweeping out to -11.710
      - 1.140..1.740: subtly convex glossy FRP lower front mask tilting back
      - 1.740..2.860: sleek ~23.5 deg raked curved panoramic windscreen w/ gentle pillow
      - 2.860..3.430: aerodynamic rounded roof brow fairing blending into flat roof at -9.15
    """
    if z <= 0.855:
        return -11.420
    if z <= 1.140:
        t = (z - 0.855) / (1.140 - 0.855)
        # Smooth ease-out curve into bold bumper apex
        s = math.sin(t * math.pi * 0.5)
        return -11.420 + (-11.710 - (-11.420)) * (s ** 0.88)
    if z <= 1.740:
        t = (z - 1.140) / (1.740 - 1.140)
        # Gentle outward curve tilting back from -11.710 to -11.440
        smooth = 0.5 - 0.5 * math.cos(t * math.pi)
        bulge = -0.042 * math.sin(t * math.pi)
        return -11.710 + (-11.440 - (-11.710)) * (0.35 * t + 0.65 * smooth) + bulge
    if z <= 2.860:
        t = (z - 1.740) / (2.860 - 1.740)
        # Sleek curved panoramic windscreen rake (-11.440 -> -10.895) with subtle convex bow
        bulge = -0.045 * math.sin(t * math.pi)
        return -11.440 + (-10.895 - (-11.440)) * t + bulge
    if z < ROOF_CROWN_Z:
        t = (z - 2.860) / (ROOF_CROWN_Z - 2.860)
        # Smooth aerodynamic front brow arching from -10.895 back to -9.150
        # Cubic ease-in-out weighted so bottom matches windscreen slope and top flattens into roof
        s = 1.0 - math.pow(1.0 - t, 2.25)
        # Actually steeper transition near top so brow looks full and aerodynamic, not flat-clipped
        s = 0.28 * t + 0.72 * (t ** 2.15)
        return -10.895 + (CAB_NOSE_JOIN_Y - (-10.895)) * s
    return CAB_NOSE_JOIN_Y


def nose_point(u: float, z: float) -> Vector:
    """
    Evaluate exact 3D point on the double-curved R151 nose shell.
      u in [-1.0 .. +1.0]:
        |u| in [0.00 .. 0.62] -> curved panoramic front face / visor dome
        |u| in [0.62 .. 1.00] -> C1 smooth rounded cheek blending into straight body at Y = -9.150
      z in [0.855 .. ROOF_CROWN_Z]
    Mathematically symmetric: nose_point(-u, z).x == -nose_point(+u, z).x
    """
    sgn = 1.0 if u >= 0.0 else -1.0
    au = min(1.0, abs(u))
    w_body = side_x_at_z(max(SILL_Z, min(ROOF_CROWN_Z, z)))
    yc = nose_center_y(z)

    if z >= ROOF_CROWN_Z - 1e-4 or w_body < 1e-4:
        return Vector((0.0, CAB_NOSE_JOIN_Y, ROOF_CROWN_Z))

    # How much nose depth remains at height z
    depth = max(0.02, CAB_NOSE_JOIN_Y - yc)

    # Shoulder location (front face width narrows slightly higher up on sleek Movia cab)
    if z <= 1.74:
        sh_ratio = 0.815
        crown_frac = 0.175
    elif z <= 2.86:
        tz = (z - 1.74) / (2.86 - 1.74)
        sh_ratio = 0.815 - 0.035 * tz
        crown_frac = 0.175 + 0.025 * tz
    else:
        tz = (z - 2.86) / (ROOF_CROWN_Z - 2.86)
        sh_ratio = 0.780 - 0.120 * (tz ** 1.3)
        crown_frac = 0.200 + 0.120 * tz

    x_sh = w_body * sh_ratio
    crown = min(depth * 0.42, max(0.01, depth * crown_frac))
    # Limit crown to keep bold sleek horizontal bow (~0.42 m on waist, ~0.34 m at brow)
    if z <= 2.95:
        crown = min(0.42, crown)

    U_SPLIT = 0.62
    if au <= U_SPLIT:
        s = au / U_SPLIT
        x = x_sh * s
        # Smooth convex bow across the front mask/windscreen
        y = yc + crown * (s ** 2.08)
        return Vector((sgn * x, y, z))

    # Smooth C1 cubic Bezier cheek from shoulder (x_sh, yc+crown) to side body (w_body, CAB_NOSE_JOIN_Y)
    r = (au - U_SPLIT) / (1.0 - U_SPLIT)
    p0x, p0y = x_sh, yc + crown
    # Exact tangent of front curve at s=1: dx/ds = x_sh, dy/ds = 2.08 * crown
    t0_dx = x_sh
    t0_dy = 2.08 * crown
    t0_len = math.hypot(t0_dx, t0_dy) or 1.0
    t0x, t0y = t0_dx / t0_len, t0_dy / t0_len

    # Handle lengths scaled proportionally to remaining X and Y span so curve never kinks or overshoots
    span_x = max(0.01, w_body - p0x)
    span_y = max(0.01, CAB_NOSE_JOIN_Y - p0y)
    h0 = min(span_x / max(0.25, t0x) * 0.78, span_y * 0.42)
    p1x = min(w_body, p0x + t0x * h0)
    p1y = min(CAB_NOSE_JOIN_Y - 0.01, p0y + t0y * h0)
    # P2 lies cleanly on X = w_body so the curve arrives tangent to the straight side wall (+Y)!
    p2x = w_body
    p2y = p0y + span_y * 0.48
    p3x = w_body
    p3y = CAB_NOSE_JOIN_Y

    om = 1.0 - r
    x = (om ** 3) * p0x + 3 * (om ** 2) * r * p1x + 3 * om * (r ** 2) * p2x + (r ** 3) * p3x
    y = (om ** 3) * p0y + 3 * (om ** 2) * r * p1y + 3 * om * (r ** 2) * p2y + (r ** 3) * p3y
    return Vector((sgn * x, y, z))


def nose_normal(u: float, z: float) -> Vector:
    """Outward unit normal on the double-curved R151 nose surface."""
    du = 0.008
    dz = 0.012
    u0 = max(-0.999, u - du)
    u1 = min(0.999, u + du)
    z0 = max(0.860, z - dz)
    z1 = min(ROOF_CROWN_Z - 0.005, z + dz)
    tu = nose_point(u1, z) - nose_point(u0, z)
    tz = nose_point(u, z1) - nose_point(u, z0)
    # At u=0 facing -Y: tu is +X, tz is +Z -> tu x tz = -Y (outward!)
    n = tu.cross(tz)
    if n.length < 1e-8:
        return Vector((0.0, -1.0, 0.0))
    n.normalize()
    return n


def nose_offset_pt(u: float, z: float, offset: float) -> Vector:
    return nose_point(u, z) + nose_normal(u, z) * offset


# ---------------------------------------------------------------------------
# PBR Material Bank (tuned for Google Real 3D + MapLibre daylight, NO #000 voids)
# ---------------------------------------------------------------------------
def make_pbr_mat(name: str, rgb, rough=0.30, metal=0.06, emit=0.16, emit_rgb=None, spec=0.58):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    mat.use_backface_culling = False
    rgba = (rgb[0], rgb[1], rgb[2], 1.0)
    mat.diffuse_color = rgba
    for node in mat.node_tree.nodes:
        if node.type == "BSDF_PRINCIPLED":
            node.inputs["Base Color"].default_value = rgba
            node.inputs["Metallic"].default_value = metal
            node.inputs["Roughness"].default_value = rough
            if "Specular IOR Level" in node.inputs:
                node.inputs["Specular IOR Level"].default_value = spec
            if "Emission Color" in node.inputs and "Emission Strength" in node.inputs:
                er = emit_rgb if emit_rgb is not None else rgb
                node.inputs["Emission Color"].default_value = (er[0], er[1], er[2], 1.0)
                node.inputs["Emission Strength"].default_value = emit
    return mat


def create_materials():
    """Rich daylight-balanced PBR materials for the Alstom Movia R151 (all darks >= 0.048 linear)."""
    return {
        "body_white":     make_pbr_mat("R151_BodyWhite",     (0.84, 0.86, 0.89), rough=0.22, metal=0.04, emit=0.14),
        "door_white":     make_pbr_mat("R151_DoorWhite",     (0.76, 0.79, 0.84), rough=0.25, metal=0.08, emit=0.14),
        "chin_silver":    make_pbr_mat("R151_ChinSilver",    (0.64, 0.68, 0.73), rough=0.24, metal=0.34, emit=0.14),
        "black_gloss":    make_pbr_mat("R151_BlackGloss",    (0.049, 0.053, 0.063), rough=0.22, metal=0.09, emit=0.14, spec=0.72),
        "black_door_top": make_pbr_mat("R151_BlackDoorTop",  (0.060, 0.066, 0.078), rough=0.25, metal=0.11, emit=0.14),
        "ewl_green":      make_pbr_mat("R151_EwlGreen",      (0.008, 0.36, 0.055), rough=0.24, metal=0.04, emit=0.16),
        "nsl_red":        make_pbr_mat("R151_NslRed",        (0.66, 0.015, 0.012), rough=0.24, metal=0.04, emit=0.16),
        "roof_slate":     make_pbr_mat("R151_RoofSlate",     (0.135, 0.148, 0.172), rough=0.36, metal=0.16, emit=0.15),
        "roof_fairing":   make_pbr_mat("R151_RoofFairing",   (0.058, 0.064, 0.076), rough=0.26, metal=0.10, emit=0.14),
        "hvac_shroud":    make_pbr_mat("R151_HvacShroud",    (0.58, 0.61, 0.66), rough=0.32, metal=0.20, emit=0.15),
        "hvac_grille":    make_pbr_mat("R151_HvacGrille",    (0.049, 0.053, 0.062), rough=0.68, metal=0.16, emit=0.14),
        "walkway":        make_pbr_mat("R151_Walkway",       (0.095, 0.102, 0.114), rough=0.78, metal=0.04, emit=0.14),
        "glass_saloon":   make_pbr_mat("R151_GlassSaloon",   (0.065, 0.175, 0.275), rough=0.07, metal=0.28, emit=0.15, spec=0.86),
        "glass_front":    make_pbr_mat("R151_GlassFront",    (0.052, 0.142, 0.232), rough=0.05, metal=0.32, emit=0.14, spec=0.90),
        "seam_rubber":    make_pbr_mat("R151_SeamRubber",    (0.048, 0.050, 0.058), rough=0.28, metal=0.05, emit=0.14),
        "skirt_under":    make_pbr_mat("R151_SkirtDark",     (0.072, 0.078, 0.092), rough=0.46, metal=0.14, emit=0.14),
        "bogie_frame":    make_pbr_mat("R151_BogieFrame",    (0.055, 0.060, 0.070), rough=0.60, metal=0.28, emit=0.14),
        "wheel_steel":    make_pbr_mat("R151_WheelSteel",    (0.34, 0.37, 0.42), rough=0.28, metal=0.64, emit=0.14),
        "coupler_metal":  make_pbr_mat("R151_CouplerMetal",  (0.115, 0.125, 0.142), rough=0.42, metal=0.46, emit=0.14),
        "shoe_amber":     make_pbr_mat("R151_ShoeAmber",     (0.76, 0.34, 0.025), rough=0.38, metal=0.04, emit=0.16),
        "gang_out":       make_pbr_mat("R151_GangOut",       (0.072, 0.078, 0.090), rough=0.76, metal=0.02, emit=0.14),
        "gang_in":        make_pbr_mat("R151_GangIn",        (0.048, 0.052, 0.060), rough=0.86, metal=0.02, emit=0.14),
        "headlight_led":  make_pbr_mat("R151_HeadlightLed",  (0.98, 0.99, 1.00), rough=0.06, metal=0.02, emit=4.2, emit_rgb=(0.95, 0.98, 1.00)),
        "taillight_led":  make_pbr_mat("R151_TaillightLed",  (0.96, 0.025, 0.020), rough=0.10, metal=0.02, emit=3.2, emit_rgb=(1.00, 0.03, 0.02)),
        "run_num_led":    make_pbr_mat("R151_RunNumLed",     (1.00, 0.72, 0.02), rough=0.12, metal=0.02, emit=3.0, emit_rgb=(1.00, 0.74, 0.02)),
        "door_led":       make_pbr_mat("R151_DoorLed",       (0.98, 0.16, 0.10), rough=0.16, metal=0.02, emit=1.8, emit_rgb=(1.00, 0.16, 0.08)),
        "lta_blue":       make_pbr_mat("R151_LtaBlue",       (0.025, 0.14, 0.44), rough=0.22, metal=0.10, emit=0.15),
    }


# ---------------------------------------------------------------------------
# Low-level BMesh Builders
# ---------------------------------------------------------------------------
def add_face(bm, verts, mat_idx, smooth=False):
    clean = []
    for v in verts:
        if v not in clean:
            clean.append(v)
    if len(clean) < 3:
        return None
    try:
        f = bm.faces.new(clean)
        f.material_index = mat_idx
        f.smooth = smooth
        return f
    except ValueError:
        return None


def add_box(bm, cx, cy, cz, sx, sy, sz, mat_idx, smooth=False, rot_x=0.0, rot_y=0.0, rot_z=0.0):
    mat = Matrix.Translation((cx, cy, cz))
    if rot_z:
        mat = mat @ Matrix.Rotation(rot_z, 4, "Z")
    if rot_y:
        mat = mat @ Matrix.Rotation(rot_y, 4, "Y")
    if rot_x:
        mat = mat @ Matrix.Rotation(rot_x, 4, "X")
    mat = mat @ Matrix.Diagonal((sx, sy, sz, 1.0))
    ret = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    vset = set(ret["verts"])
    for f in bm.faces:
        if all(v in vset for v in f.verts):
            f.material_index = mat_idx
            f.smooth = smooth
    return ret["verts"]


def add_chamfer_box(bm, cx, cy, cz, sx, sy, sz, bevel_w, mat_idx, smooth=False, top_taper_x=0.0, top_taper_y=0.0):
    """Axis-aligned box with optional tapered top and clean 1-step chamfered edges."""
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    thx = max(0.02, hx - top_taper_x)
    thy = max(0.02, hy - top_taper_y)
    coords = [
        (cx - hx,  cy - hy,  cz - hz),
        (cx + hx,  cy - hy,  cz - hz),
        (cx + hx,  cy + hy,  cz - hz),
        (cx - hx,  cy + hy,  cz - hz),
        (cx - thx, cy - thy, cz + hz),
        (cx + thx, cy - thy, cz + hz),
        (cx + thx, cy + thy, cz + hz),
        (cx - thx, cy + thy, cz + hz),
    ]
    vs = [bm.verts.new(c) for c in coords]
    quads = [
        (vs[0], vs[3], vs[2], vs[1]),  # bottom
        (vs[4], vs[5], vs[6], vs[7]),  # top
        (vs[0], vs[1], vs[5], vs[4]),  # front -Y
        (vs[2], vs[3], vs[7], vs[6]),  # rear +Y
        (vs[1], vs[2], vs[6], vs[5]),  # right +X
        (vs[3], vs[0], vs[4], vs[7]),  # left -X
    ]
    faces = [add_face(bm, q, mat_idx, smooth=smooth) for q in quads]
    if bevel_w > 1e-4:
        edges = list({e for f in faces if f for e in f.edges})
        ret = bmesh.ops.bevel(
            bm,
            geom=edges,
            offset=bevel_w,
            offset_type="OFFSET",
            segments=1,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
        for f in ret.get("faces", []):
            f.material_index = mat_idx
            f.smooth = smooth


def add_cylinder(bm, p0, p1, r0, r1, segs, mat_idx, smooth=True, cap=True):
    """Add cylinder/frustum between arbitrary 3D points p0 and p1."""
    v0 = Vector(p0)
    v1 = Vector(p1)
    axis = v1 - v0
    length = axis.length
    if length < 1e-5:
        return
    z_dir = axis.normalized()
    up = Vector((0.0, 0.0, 1.0)) if abs(z_dir.z) < 0.92 else Vector((1.0, 0.0, 0.0))
    x_dir = up.cross(z_dir).normalized()
    y_dir = z_dir.cross(x_dir).normalized()

    ring0, ring1 = [], []
    for i in range(segs):
        ang = 2.0 * math.pi * i / segs
        ca, sa = math.cos(ang), math.sin(ang)
        d = x_dir * ca + y_dir * sa
        ring0.append(bm.verts.new(v0 + d * r0))
        ring1.append(bm.verts.new(v1 + d * r1))

    for i in range(segs):
        ni = (i + 1) % segs
        add_face(bm, (ring0[i], ring0[ni], ring1[ni], ring1[i]), mat_idx, smooth=smooth)
    if cap:
        add_face(bm, list(reversed(ring0)), mat_idx, smooth=False)
        add_face(bm, ring1, mat_idx, smooth=False)


def add_side_panel(bm, side_sign, y0, y1, z0, z1, off, mat_idx, depth=0.0, z_steps=2, smooth=False):
    """
    Build a flush curved rectangular panel conforming strictly to the carbody side wall
    at outward normal offset `off`. If `depth > 0`, extrudes solid side bevels back to `off - depth`.
    """
    if z1 <= z0 or y1 <= y0:
        return
    zs = [z0 + (z1 - z0) * i / z_steps for i in range(z_steps + 1)]
    front_l, front_r = [], []
    back_l, back_r = [], []
    for z in zs:
        x_base = side_x_at_z(z)
        nx, nz = side_normal_xz(z, side_sign)
        fx = side_sign * x_base + nx * off
        fz = z + nz * off
        front_l.append(bm.verts.new((fx, y0, fz)))
        front_r.append(bm.verts.new((fx, y1, fz)))
        if depth > 1e-4:
            bx = side_sign * x_base + nx * (off - depth)
            bz = z + nz * (off - depth)
            back_l.append(bm.verts.new((bx, y0, bz)))
            back_r.append(bm.verts.new((bx, y1, bz)))

    for i in range(z_steps):
        if side_sign > 0:
            add_face(bm, (front_l[i], front_r[i], front_r[i + 1], front_l[i + 1]), mat_idx, smooth=smooth)
        else:
            add_face(bm, (front_r[i], front_l[i], front_l[i + 1], front_r[i + 1]), mat_idx, smooth=smooth)
    if depth > 1e-4:
        for i in range(z_steps):
            if side_sign > 0:
                add_face(bm, (back_l[i], front_l[i], front_l[i + 1], back_l[i + 1]), mat_idx)
                add_face(bm, (front_r[i], back_r[i], back_r[i + 1], front_r[i + 1]), mat_idx)
            else:
                add_face(bm, (front_l[i], back_l[i], back_l[i + 1], front_l[i + 1]), mat_idx)
                add_face(bm, (back_r[i], front_r[i], front_r[i + 1], back_r[i + 1]), mat_idx)
        # Bottom & top returns
        if side_sign > 0:
            add_face(bm, (back_l[0], back_r[0], front_r[0], front_l[0]), mat_idx)
            add_face(bm, (front_l[-1], front_r[-1], back_r[-1], back_l[-1]), mat_idx)
        else:
            add_face(bm, (back_r[0], back_l[0], front_l[0], front_r[0]), mat_idx)
            add_face(bm, (front_r[-1], front_l[-1], back_l[-1], back_r[-1]), mat_idx)


def add_side_polygon_2d(bm, side_sign, yz_loop, off, mat_idx, depth=0.0):
    """
    Convex 2D (y, z) polygon mapped cleanly onto the curved carbody side wall
    at normal offset `off`, optionally extruded back by `depth` so it reads cleanly from grazing angles.
    """
    front = []
    back = []
    for y, z in yz_loop:
        xb = side_x_at_z(z)
        nx, nz = side_normal_xz(z, side_sign)
        front.append(bm.verts.new((side_sign * xb + nx * off, y, z + nz * off)))
        if depth > 1e-4:
            back.append(bm.verts.new((side_sign * xb + nx * (off - depth), y, z + nz * (off - depth))))
    verts_ordered = front if side_sign > 0 else list(reversed(front))
    # Subdivide/fan cleanly from centroid so curved side wall stays crisp without warped n-gons
    cy = sum(p[0] for p in yz_loop) / len(yz_loop)
    cz = sum(p[1] for p in yz_loop) / len(yz_loop)
    cxb = side_x_at_z(cz)
    cnx, cnz = side_normal_xz(cz, side_sign)
    vc = bm.verts.new((side_sign * cxb + cnx * off, cy, cz + cnz * off))
    n = len(verts_ordered)
    for i in range(n):
        add_face(bm, (vc, verts_ordered[i], verts_ordered[(i + 1) % n]), mat_idx, smooth=False)
    if depth > 1e-4:
        m = len(front)
        for i in range(m):
            ni = (i + 1) % m
            if side_sign > 0:
                add_face(bm, (back[i], back[ni], front[ni], front[i]), mat_idx)
            else:
                add_face(bm, (back[ni], back[i], front[i], front[ni]), mat_idx)


def rounded_rect_loop(y0, y1, z0, z1, r, corner_segs=2):
    """CCW (y, z) loop for a sleek rounded-corner window or bezel."""
    r = min(r, (y1 - y0) * 0.42, (z1 - z0) * 0.42)
    corners = [
        (y1 - r, z0 + r, -math.pi * 0.5, 0.0),
        (y1 - r, z1 - r, 0.0, math.pi * 0.5),
        (y0 + r, z1 - r, math.pi * 0.5, math.pi),
        (y0 + r, z0 + r, math.pi, math.pi * 1.5),
    ]
    pts = []
    for cy, cz, a0, a1 in corners:
        for k in range(corner_segs + 1):
            a = a0 + (a1 - a0) * k / corner_segs
            pts.append((cy + r * math.cos(a), cz + r * math.sin(a)))
    return pts


def add_rounded_side_window(bm, side_sign, y0, y1, z0, z1, radius, off, mat_glass, mat_frame, border=0.026):
    """Flush rounded-corner panoramic window with thin dark rubber gasket border."""
    # Outer gasket ring (lean flush 1-step border — crisp rounded corners without heavy side extrusion)
    g_loop = rounded_rect_loop(y0 - border, y1 + border, z0 - border, z1 + border, radius + border * 0.7, corner_segs=2)
    w_loop = rounded_rect_loop(y0, y1, z0, z1, radius, corner_segs=2)

    g_verts, w_verts = [], []
    off_g = off
    off_w = off + 0.003
    for (gy, gz), (wy, wz) in zip(g_loop, w_loop):
        gxb = side_x_at_z(gz)
        gnx, gnz = side_normal_xz(gz, side_sign)
        g_verts.append(bm.verts.new((side_sign * gxb + gnx * off_g, gy, gz + gnz * off_g)))

        wxb = side_x_at_z(wz)
        wnx, wnz = side_normal_xz(wz, side_sign)
        w_verts.append(bm.verts.new((side_sign * wxb + wnx * off_w, wy, wz + wnz * off_w)))

    n = len(g_verts)
    for i in range(n):
        ni = (i + 1) % n
        if side_sign > 0:
            add_face(bm, (g_verts[i], g_verts[ni], w_verts[ni], w_verts[i]), mat_frame)
        else:
            add_face(bm, (g_verts[ni], g_verts[i], w_verts[i], w_verts[ni]), mat_frame)

    # Glass pane fan
    add_face(bm, w_verts if side_sign > 0 else list(reversed(w_verts)), mat_glass, smooth=False)


def add_nose_patch(bm, u_vals, z_vals, off, mat_idx, depth=0.0, smooth=True):
    """Build a double-curved quad mesh conforming strictly to the R151 nose surface."""
    nu = len(u_vals)
    nz = len(z_vals)
    grid = [[bm.verts.new(nose_offset_pt(u, z, off)) for u in u_vals] for z in z_vals]
    for iz in range(nz - 1):
        for iu in range(nu - 1):
            add_face(bm, (grid[iz][iu], grid[iz][iu + 1], grid[iz + 1][iu + 1], grid[iz + 1][iu]), mat_idx, smooth=smooth)
    if depth > 1e-4:
        bgrid = [[bm.verts.new(nose_offset_pt(u, z, off - depth)) for u in u_vals] for z in z_vals]
        # Perimeter edge skirt back into nose skin
        for iu in range(nu - 1):
            add_face(bm, (bgrid[0][iu], bgrid[0][iu + 1], grid[0][iu + 1], grid[0][iu]), mat_idx)
            add_face(bm, (grid[-1][iu], grid[-1][iu + 1], bgrid[-1][iu + 1], bgrid[-1][iu]), mat_idx)
        for iz in range(nz - 1):
            add_face(bm, (bgrid[iz][0], grid[iz][0], grid[iz + 1][0], bgrid[iz + 1][0]), mat_idx)
            add_face(bm, (grid[iz][-1], bgrid[iz][-1], bgrid[iz + 1][-1], grid[iz + 1][-1]), mat_idx)
    return grid


def add_nose_poly(bm, uz_loop, off, mat_idx, depth=0.0, smooth=False):
    """Map an arbitrary CCW (u, z) polygon directly onto the curved R151 front nose."""
    front = [bm.verts.new(nose_offset_pt(u, z, off)) for (u, z) in uz_loop]
    cu = sum(p[0] for p in uz_loop) / len(uz_loop)
    cz = sum(p[1] for p in uz_loop) / len(uz_loop)
    vc = bm.verts.new(nose_offset_pt(cu, cz, off))
    n = len(front)
    for i in range(n):
        add_face(bm, (vc, front[i], front[(i + 1) % n]), mat_idx, smooth=smooth)
    if depth > 1e-4:
        back = [bm.verts.new(nose_offset_pt(u, z, off - depth)) for (u, z) in uz_loop]
        for i in range(n):
            ni = (i + 1) % n
            add_face(bm, (back[i], back[ni], front[ni], front[i]), mat_idx, smooth=False)


# ---------------------------------------------------------------------------
# Sculpted Carbody Shell + Aerodynamic R151 Front Nose
# ---------------------------------------------------------------------------
def build_straight_shell(bm, y_stations, mi, cap_front=False, cap_rear=True):
    """Loft the straight carbody envelope across y_stations with crisp band material assignment."""
    prof = full_profile_loop()
    n_p = len(prof)
    rings = []
    for idx, y in enumerate(y_stations):
        is_bevel_end = (cap_front and idx == 0) or (cap_rear and idx == len(y_stations) - 1)
        sc = 0.990 if is_bevel_end else 1.0
        z_drop = 0.025 if is_bevel_end else 0.0
        ring = []
        for x, z, b in prof:
            dz = z_drop if (z > WIN_BAND_HI) else 0.0
            ring.append(bm.verts.new((x * sc, y, z - dz)))
        rings.append(ring)

    for ri in range(len(rings) - 1):
        r0 = rings[ri]
        r1 = rings[ri + 1]
        for i in range(n_p):
            ni = (i + 1) % n_p
            band = prof[i][2]
            za, zb = prof[i][1], prof[ni][1]
            smooth = (za >= WIN_BAND_HI - 0.01 or zb >= WIN_BAND_HI - 0.01 or za <= 1.40 or zb <= 1.40)
            if band == "skirt_under":
                smooth = False
            add_face(bm, (r0[i], r0[ni], r1[ni], r1[i]), mi[band], smooth=smooth)

    if cap_front:
        add_face(bm, list(reversed(rings[0])), mi["skirt_under"], smooth=False)
    if cap_rear:
        add_face(bm, rings[-1], mi["skirt_under"], smooth=False)
    return rings


def add_nose_ribbon(bm, pts_lo, pts_hi, off, mat_idx, depth=0.0, smooth=True):
    """Smooth double-curved tapered ribbon along paired (u, z) curves on the R151 nose."""
    n = len(pts_lo)
    v_lo = [bm.verts.new(nose_offset_pt(u, z, off)) for (u, z) in pts_lo]
    v_hi = [bm.verts.new(nose_offset_pt(u, z, off)) for (u, z) in pts_hi]
    for i in range(n - 1):
        add_face(bm, (v_lo[i], v_lo[i + 1], v_hi[i + 1], v_hi[i]), mat_idx, smooth=smooth)
    if depth > 1e-4:
        b_lo = [bm.verts.new(nose_offset_pt(u, z, off - depth)) for (u, z) in pts_lo]
        b_hi = [bm.verts.new(nose_offset_pt(u, z, off - depth)) for (u, z) in pts_hi]
        for i in range(n - 1):
            add_face(bm, (b_lo[i], b_lo[i + 1], v_lo[i + 1], v_lo[i]), mat_idx)
            add_face(bm, (v_hi[i], v_hi[i + 1], b_hi[i + 1], b_hi[i]), mat_idx)
        add_face(bm, (b_lo[0], v_lo[0], v_hi[0], b_hi[0]), mat_idx)
        add_face(bm, (v_lo[-1], b_lo[-1], b_hi[-1], v_hi[-1]), mat_idx)


def classify_nose_face_mat(u_mid: float, z_mid: float) -> str:
    """
    Clean non-jagged base material zones on the sculpted R151 nose shell.
    Crisp curved inverted-trapezoid lower visor & sweeping green/red pulse ribbons
    are overlaid as smooth parametric curved strips right over the white cheeks!
    """
    au = abs(u_mid)
    if z_mid >= 3.27:
        return "roof_slate" if au > 0.72 else "roof_fairing"
    if z_mid >= WIN_BAND_HI:
        return "roof_fairing"
    if z_mid >= BELT_GRN_HI:
        return "black_gloss"
    if z_mid < 0.94 and au <= 0.56:
        return "chin_silver"
    # Clean seamless white base across entire lower nose cheek & chin bumper (zero stair-stepping!)
    return "body_white"


def build_sculpted_r151_nose(bm, front_body_ring, mi):
    """
    Build the exact double-curved Alstom Movia R151 aerodynamic front cab shell
    seamless against `front_body_ring` at Y = CAB_NOSE_JOIN_Y (-9.150 m).
    """
    half = HALF_PROFILE
    # Vertical rings from SILL_Z (idx 2 in HALF_PROFILE) up to ROOF_CROWN_Z (last idx)
    z_list = [pt[1] for pt in half[2:]]  # len = 20 (0.880 .. 3.430)
    nz = len(z_list)

    # Symmetric u stations from -1.0 (-X side body) through 0.0 (nose center) to +1.0 (+X side body)
    u_pos = [0.00, 0.14, 0.28, 0.42, 0.52, 0.62, 0.72, 0.82, 0.91, 1.00]
    u_all = [-u for u in reversed(u_pos[1:])] + u_pos
    nu = len(u_all)

    # Map indices in `full_profile_loop()` so u = +1 and u = -1 SHARE the exact body ring vertices!
    n_half = len(half)
    n_prof = len(front_body_ring)

    grid = []
    for iz, z in enumerate(z_list):
        prof_r_idx = 2 + iz
        prof_l_idx = (n_prof - prof_r_idx) % n_prof if iz < nz - 1 else prof_r_idx
        row = []
        if iz == nz - 1:
            # Roof crown tip shares exact top-center vertex of body ring
            v_top = front_body_ring[prof_r_idx]
            row = [v_top] * nu
        else:
            for iu, u in enumerate(u_all):
                if iu == 0:
                    row.append(front_body_ring[prof_l_idx])
                elif iu == nu - 1:
                    row.append(front_body_ring[prof_r_idx])
                else:
                    row.append(bm.verts.new(nose_point(u, z)))
        grid.append(row)

    for iz in range(nz - 1):
        z_mid = 0.5 * (z_list[iz] + z_list[iz + 1])
        for iu in range(nu - 1):
            u_mid = 0.5 * (u_all[iu] + u_all[iu + 1])
            mkey = classify_nose_face_mat(u_mid, z_mid)
            v00 = grid[iz][iu]
            v10 = grid[iz][iu + 1]
            v11 = grid[iz + 1][iu + 1]
            v01 = grid[iz + 1][iu]
            if iz == nz - 2:
                # Top fan triangles closing neatly to the roof crown vertex
                add_face(bm, (v00, v10, v11), mi[mkey], smooth=True)
            else:
                add_face(bm, (v00, v10, v11, v01), mi[mkey], smooth=True)

    # Close underside floor pan of the sculpted nose smoothly to Z = 0.855
    bottom_row = grid[0]
    v_floor_mid = bm.verts.new((0.0, -10.35, 0.855))
    for iu in range(nu - 1):
        add_face(bm, (bottom_row[iu + 1], bottom_row[iu], v_floor_mid), mi["skirt_under"], smooth=False)
    # Connect back to body ring bottom verts (0, 1, n_prof-1)
    v_b0 = front_body_ring[0]
    v_b1 = front_body_ring[1]
    v_bl = front_body_ring[n_prof - 1]
    add_face(bm, (bottom_row[-1], v_b1, v_b0, v_floor_mid), mi["skirt_under"], smooth=False)
    add_face(bm, (v_floor_mid, v_b0, v_bl, bottom_row[0]), mi["skirt_under"], smooth=False)


def add_r151_cab_front_details(bm, mi):
    """
    Authentic Alstom Movia R151 front cab features mapped cleanly onto the curved nose:
      1. Curved panoramic single-field front windscreen (rounded corners + rubber bezel)
      2. Flush central emergency detrainment door perimeter seam (glass + lower black ramp)
      3. Tiny yellow LED train-number display at TOP of RIGHT windscreen (+X exterior-facing!)
      4. Articulated central windscreen wiper arm & blade
      5. Tiny LTA badge plaque + set-number plate centered below windscreen
      6. Swept dynamic diagonal GREEN + RED LTA pulse stripes on left & right nose cheeks
      7. Sharp recessed angular LED headlight + red taillight clusters (symmetric left/right)
      8. Sculpted white/silver lower chin apron, recessed coupler pocket, rail-guard cowcatcher
      9. Detailed Scharfenberg automatic coupler (reaches exact Y = -11.945 m)
    """
    # 0. Razor-clean smooth inverted-trapezoid glossy black lower front visor shield (strict clearance!)
    # Sweeps gracefully from u=+-0.640 at beltline (Z=1.795) down to u=+-0.460 at chin bumper (Z=1.095)
    nz_sh, nu_sh = 7, 14
    z_sh = [1.095 + (1.795 - 1.095) * j / nz_sh for j in range(nz_sh + 1)]
    sh_grid = []
    sh_back = []
    for j, z in enumerate(z_sh):
        t = j / float(nz_sh)
        half_u = 0.455 + 0.190 * (t ** 0.82)
        row_u = [-half_u + 2.0 * half_u * i / nu_sh for i in range(nu_sh + 1)]
        sh_grid.append([bm.verts.new(nose_offset_pt(u, z, 0.013)) for u in row_u])
        sh_back.append([bm.verts.new(nose_offset_pt(u, z, 0.001)) for u in row_u])
    for j in range(nz_sh):
        for i in range(nu_sh):
            add_face(bm, (sh_grid[j][i], sh_grid[j][i + 1], sh_grid[j + 1][i + 1], sh_grid[j + 1][i]), mi["black_gloss"], smooth=True)
    # Tucked side return flanges so edge looks flush and seamless from grazing angles
    for j in range(nz_sh):
        add_face(bm, (sh_back[j][0], sh_grid[j][0], sh_grid[j + 1][0], sh_back[j + 1][0]), mi["black_gloss"])
        add_face(bm, (sh_grid[j][-1], sh_back[j][-1], sh_back[j + 1][-1], sh_grid[j + 1][-1]), mi["black_gloss"])

    # 1. Curved panoramic single-field front windscreen with silky-smooth rounded superellipse corners!
    def build_rounded_windscreen(u_max, z_lo, z_hi, off, mat_idx, corner_r=0.14):
        nz_s, nu_s = 8, 12
        zc = 0.5 * (z_lo + z_hi)
        hz = 0.5 * (z_hi - z_lo)
        grid = []
        for iz in range(nz_s + 1):
            vz = -1.0 + 2.0 * iz / nz_s
            # Cosine spacing near top/bottom edges for buttery-smooth corner curves
            tz = math.sin(vz * math.pi * 0.5)
            z = zc + hz * tz
            az = abs(tz)
            if az > 1.0 - corner_r:
                k = (az - (1.0 - corner_r)) / corner_r
                w_fac = 1.0 - 0.14 * (1.0 - math.sqrt(max(0.0, 1.0 - k * k)))
            else:
                w_fac = 1.0
            row_hw = u_max * w_fac
            row = []
            for iu in range(nu_s + 1):
                vu = -1.0 + 2.0 * iu / nu_s
                row.append(bm.verts.new(nose_offset_pt(row_hw * vu, z, off)))
            grid.append(row)
        for iz in range(nz_s):
            for iu in range(nu_s):
                add_face(bm, (grid[iz][iu], grid[iz][iu + 1], grid[iz + 1][iu + 1], grid[iz + 1][iu]), mat_idx, smooth=True)

    # Sleek outer dark bezel frame + glossy deep sky-tinted panoramic glass (clear of 0.013 shield)
    build_rounded_windscreen(0.588, 1.765, 2.868, 0.016, mi["seam_rubber"], corner_r=0.22)
    build_rounded_windscreen(0.562, 1.792, 2.842, 0.020, mi["glass_front"], corner_r=0.22)

    # 2. Refined flush hairline central emergency detrainment door seam (u in [-0.205..+0.205])
    # Slim & glossy so windscreen reads as ONE sleek panoramic shield (not 3 heavy grey panes!)
    door_u = 0.205
    seam_w = 0.0068
    for sgn in (-1.0, 1.0):
        us = sorted([sgn * (door_u - seam_w), sgn * (door_u + seam_w)])
        zs_lo = [1.140 + (1.790 - 1.140) * j / 6 for j in range(7)]
        add_nose_patch(bm, us, zs_lo, off=0.018, mat_idx=mi["seam_rubber"], depth=0.0, smooth=True)
        zs_hi = [1.790 + (2.845 - 1.790) * j / 6 for j in range(7)]
        add_nose_patch(bm, us, zs_hi, off=0.024, mat_idx=mi["seam_rubber"], depth=0.0, smooth=True)
    u_hdr = [-door_u + 2 * door_u * i / 8 for i in range(9)]
    add_nose_patch(bm, u_hdr, [1.132, 1.148], off=0.018, mat_idx=mi["seam_rubber"], depth=0.0, smooth=True)
    for sgn in (-1.0, 1.0):
        uh = sorted([sgn * 0.125, sgn * 0.158])
        add_nose_patch(bm, uh, [1.124, 1.156], off=0.022, mat_idx=mi["coupler_metal"], depth=0.009, smooth=False)

    # 3. Tiny yellow LED train-number display at TOP of RIGHT windscreen (+X exterior-facing!)
    # Compact authentic module (~0.33 m wide x 0.105 m tall) — NOT a giant centered yellow bar!
    add_nose_patch(bm, [0.320, 0.425, 0.530], [2.635, 2.755], off=0.024, mat_idx=mi["black_gloss"], depth=0.006, smooth=False)
    for d0, d1 in ((0.340, 0.386), (0.402, 0.448), (0.464, 0.510)):
        add_nose_patch(bm, [d0, d1], [2.660, 2.730], off=0.028, mat_idx=mi["run_num_led"], depth=0.0, smooth=False)

    # 4. Sleek articulated central windscreen wiper (arms solidly connected to blade midpoint!)
    piv_u, piv_z = 0.015, 1.745
    tip_lo_uz = (-0.155, 1.945)
    tip_hi_uz = (-0.015, 2.525)
    mid_u = 0.5 * (tip_lo_uz[0] + tip_hi_uz[0])
    mid_z = 0.5 * (tip_lo_uz[1] + tip_hi_uz[1])
    piv_a = nose_offset_pt(piv_u, piv_z, 0.033)
    piv_b = nose_offset_pt(piv_u + 0.020, piv_z, 0.033)
    mid_pt = nose_offset_pt(mid_u, mid_z, 0.035)
    mid_pt_b = nose_offset_pt(mid_u + 0.014, mid_z - 0.025, 0.035)
    tip_lo = nose_offset_pt(tip_lo_uz[0], tip_lo_uz[1], 0.030)
    tip_hi = nose_offset_pt(tip_hi_uz[0], tip_hi_uz[1], 0.030)
    add_cylinder(bm, nose_point(piv_u, piv_z), piv_a, 0.022, 0.018, 8, mi["seam_rubber"], smooth=True)
    add_cylinder(bm, piv_a, mid_pt, 0.011, 0.009, 6, mi["seam_rubber"], smooth=False)
    add_cylinder(bm, piv_b, mid_pt_b, 0.008, 0.007, 6, mi["seam_rubber"], smooth=False)
    # Saddle clip clamping arm firmly onto wiper blade
    add_cylinder(bm, nose_offset_pt(mid_u, mid_z, 0.027), nose_offset_pt(mid_u, mid_z, 0.039), 0.017, 0.014, 6, mi["coupler_metal"], smooth=False)
    add_cylinder(bm, tip_lo, tip_hi, 0.010, 0.010, 6, mi["seam_rubber"], smooth=False)

    # 5. Compact authentic LTA badge plaque centered on glossy black lower mask + tiny set-number plate
    add_nose_patch(bm, [-0.072, 0.0, 0.072], [1.445, 1.535], off=0.019, mat_idx=mi["chin_silver"], depth=0.007, smooth=False)
    add_nose_patch(bm, [-0.062, 0.0, 0.062], [1.454, 1.526], off=0.022, mat_idx=mi["lta_blue"], depth=0.0, smooth=False)
    # Crisp dynamic red swoosh + tiny white LTA letters bar inside navy plaque
    add_nose_patch(bm, [-0.052, 0.012], [1.484, 1.512], off=0.025, mat_idx=mi["body_white"], depth=0.0, smooth=False)
    add_nose_patch(bm, [0.018, 0.054], [1.464, 1.516], off=0.025, mat_idx=mi["nsl_red"], depth=0.0, smooth=False)
    add_nose_patch(bm, [-0.052, 0.054], [1.462, 1.474], off=0.025, mat_idx=mi["chin_silver"], depth=0.0, smooth=False)
    # Subtle tiny car-set number bar ("801") near bottom of detrainment door
    add_nose_patch(bm, [-0.052, 0.0, 0.052], [1.228, 1.268], off=0.019, mat_idx=mi["chin_silver"], depth=0.004, smooth=False)

    # 6. Silky-smooth curved GREEN (EWL) + RED (NSL) sweeping pulse cheek ribbons (zero jagged steps!)
    # Flows seamlessly from exact straight-body beltline at u=+-1.0 around cheek and tapers downward
    # framing the glossy black visor and pointing dynamically right above the angular LED headlights!
    for sgn in (-1.0, 1.0):
        steps = 12
        grn_lo, grn_hi = [], []
        red_lo, red_hi = [], []
        for k in range(steps + 1):
            t = k / steps  # 0 at u=1.0 (straight body join) -> 1 at sleek front tip u=0.555
            u = sgn * (1.00 - 0.445 * t)
            drop = 0.255 * (max(0.0, (t - 0.28) / 0.72) ** 1.65)
            taper = 1.0 - 0.58 * (t ** 2.1)
            g_hi_z = BELT_GRN_HI - drop
            g_lo_z = g_hi_z - (BELT_GRN_HI - BELT_GAP_HI) * taper
            gap_z = (BELT_GAP_HI - BELT_RED_HI) * (1.0 - 0.45 * t)
            r_hi_z = g_lo_z - gap_z
            r_lo_z = r_hi_z - (BELT_RED_HI - BELT_RED_LO) * taper
            grn_lo.append((u, g_lo_z))
            grn_hi.append((u, g_hi_z))
            red_lo.append((u, r_lo_z))
            red_hi.append((u, r_hi_z))
        if sgn > 0:
            grn_lo.reverse(); grn_hi.reverse()
            red_lo.reverse(); red_hi.reverse()
        add_nose_ribbon(bm, grn_lo, grn_hi, off=0.016, mat_idx=mi["ewl_green"], depth=0.0, smooth=True)
        add_nose_ribbon(bm, red_lo, red_hi, off=0.016, mat_idx=mi["nsl_red"], depth=0.0, smooth=True)

    # 7. Sharp sleek recessed angular LED headlights & red taillights (signature R151 eyes!)
    for sgn in (-1.0, 1.0):
        housing = [
            (sgn * 0.285, 1.188),
            (sgn * 0.580, 1.246),
            (sgn * 0.610, 1.374),
            (sgn * 0.326, 1.304),
        ]
        cavity = [
            (sgn * 0.298, 1.200),
            (sgn * 0.568, 1.255),
            (sgn * 0.594, 1.360),
            (sgn * 0.333, 1.294),
        ]
        chrome_lip = [
            (sgn * 0.302, 1.202),
            (sgn * 0.565, 1.256),
            (sgn * 0.570, 1.272),
            (sgn * 0.308, 1.218),
        ]
        tail_led = [
            (sgn * 0.312, 1.224),
            (sgn * 0.398, 1.242),
            (sgn * 0.410, 1.298),
            (sgn * 0.334, 1.284),
        ]
        head_inner = [
            (sgn * 0.416, 1.246),
            (sgn * 0.492, 1.262),
            (sgn * 0.506, 1.326),
            (sgn * 0.428, 1.306),
        ]
        head_outer = [
            (sgn * 0.504, 1.264),
            (sgn * 0.570, 1.278),
            (sgn * 0.586, 1.348),
            (sgn * 0.518, 1.330),
        ]
        for poly in (housing, cavity, chrome_lip, tail_led, head_inner, head_outer):
            if sgn < 0:
                poly.reverse()
        add_nose_poly(bm, housing, off=0.020, mat_idx=mi["black_gloss"], depth=0.018)
        add_nose_poly(bm, cavity, off=0.023, mat_idx=mi["hvac_grille"], depth=0.0)
        add_nose_poly(bm, chrome_lip, off=0.026, mat_idx=mi["chin_silver"], depth=0.0)
        add_nose_poly(bm, tail_led, off=0.028, mat_idx=mi["taillight_led"], depth=0.004)
        add_nose_poly(bm, head_inner, off=0.029, mat_idx=mi["headlight_led"], depth=0.004)
        add_nose_poly(bm, head_outer, off=0.029, mat_idx=mi["headlight_led"], depth=0.004)

    # Subtle sleek curved white/silver chin bumper spoiler ridge across front face (Z ~ 1.00..1.125)
    u_chin = [-0.64 + 1.28 * i / 12 for i in range(13)]
    add_nose_patch(bm, u_chin, [0.995, 1.115], off=0.018, mat_idx=mi["body_white"], depth=0.016, smooth=True)
    add_nose_patch(bm, [-0.54 + 1.08 * i / 10 for i in range(11)], [0.915, 0.968], off=0.018, mat_idx=mi["chin_silver"], depth=0.014, smooth=True)

    # 8. Curved lower front apron / cowcatcher obstacle deflector & recessed coupler pocket
    # Left and right angled dark under-bumper skirt wings sweeping from X=+-0.38 out to side sill
    for sgn in (-1.0, 1.0):
        wing_u = [sgn * (0.21 + 0.77 * i / 6) for i in range(7)]
        if sgn < 0:
            wing_u.reverse()
        top_v, bot_v, back_v = [], [], []
        for u in wing_u:
            pt = nose_point(u, 0.885)
            # Inset slightly beneath chin lip for realistic sleek undercut shadow line
            p_top = Vector((pt.x * 0.96, pt.y + 0.08, 0.880))
            p_bot = Vector((pt.x * 0.90, pt.y + 0.24, 0.455))
            p_bk = Vector((pt.x * 0.82, pt.y + 0.36, 0.455))
            top_v.append(bm.verts.new(p_top))
            bot_v.append(bm.verts.new(p_bot))
            back_v.append(bm.verts.new(p_bk))
        for i in range(len(wing_u) - 1):
            add_face(bm, (bot_v[i], bot_v[i + 1], top_v[i + 1], top_v[i]), mi["skirt_under"], smooth=True)
            add_face(bm, (back_v[i], back_v[i + 1], bot_v[i + 1], bot_v[i]), mi["skirt_under"], smooth=False)
        # Inner wall closing side of coupler pocket
        inner_idx = 0 if sgn > 0 else -1
        v_in_bk_top = bm.verts.new((sgn * 0.34, -10.85, 0.880))
        v_in_bk_bot = bm.verts.new((sgn * 0.34, -10.85, 0.480))
        if sgn > 0:
            add_face(bm, (v_in_bk_bot, bot_v[inner_idx], top_v[inner_idx], v_in_bk_top), mi["hvac_grille"])
        else:
            add_face(bm, (bot_v[inner_idx], v_in_bk_bot, v_in_bk_top, top_v[inner_idx]), mi["hvac_grille"])

    # Recessed dark backing plate behind coupler pocket + subtle swept steel rail guards
    add_box(bm, 0.0, -10.92, 0.68, 0.72, 0.14, 0.40, mi["hvac_grille"])
    add_box(bm, 0.0, -11.16, 0.47, 0.82, 0.22, 0.08, mi["skirt_under"])
    for sgn in (-1.0, 1.0):
        # Twin angled rail obstacle deflectors tucked cleanly beneath cowcatcher skirt above rail heads
        add_box(bm, sgn * 0.75, -10.18, 0.34, 0.22, 0.10, 0.22, mi["bogie_frame"], rot_x=0.28)

    # 9. Detailed Front Scharfenberg Automatic Coupler (exact front tip at Y = -11.945 m!)
    cz = 0.695
    # Heavy anchor draft bar + rubber cushioning collar
    add_cylinder(bm, (0.0, -10.86, cz), (0.0, -11.62, cz), 0.105, 0.088, 12, mi["coupler_metal"], smooth=True)
    add_cylinder(bm, (0.0, -11.24, cz), (0.0, -11.42, cz), 0.145, 0.138, 12, mi["seam_rubber"], smooth=True)
    # Main mechanical Scharfenberg coupler head housing (beveled compact drum)
    add_chamfer_box(bm, 0.0, -11.73, cz, 0.36, 0.24, 0.23, 0.032, mi["coupler_metal"], smooth=False)
    # Mating faceplate ring
    add_chamfer_box(bm, 0.0, -11.86, cz, 0.32, 0.055, 0.20, 0.015, mi["wheel_steel"], smooth=False)
    # Signature Scharfenberg centering guide cone (right) & funnel cup (left) reaching exact -11.945!
    add_cylinder(bm, (0.082, -11.88, cz), (0.082, CAB_COUPLER_TIP_Y, cz), 0.048, 0.014, 10, mi["wheel_steel"], smooth=True)
    add_cylinder(bm, (-0.082, -11.88, cz), (-0.082, -11.925, cz), 0.050, 0.034, 10, mi["hvac_grille"], smooth=True)
    # Under-slung rectangular electrical contact box (E-coupler) + protective cover
    add_chamfer_box(bm, 0.0, -11.79, cz - 0.155, 0.28, 0.16, 0.095, 0.014, mi["seam_rubber"], smooth=False)
    add_box(bm, 0.0, -11.875, cz - 0.155, 0.23, 0.025, 0.068, mi["chin_silver"])
    # Subtle side hydraulic uncoupling cylinder
    add_cylinder(bm, (0.19, -11.56, cz + 0.03), (0.19, -11.76, cz + 0.03), 0.024, 0.024, 8, mi["coupler_metal"], smooth=True)


# ---------------------------------------------------------------------------
# Side Doors, Wide Panoramic Single Windows & LTA "Pulse" Splash Livery
# ---------------------------------------------------------------------------
def add_sides(bm, is_cab: bool, mi):
    """Symmetric 4 double doors/side, large single-pane windows, diagonal pulse livery, LTA logos."""
    doors = CAB_DOORS if is_cab else MID_DOORS
    half_dw = DOOR_W * 0.5

    for sgn in (-1.0, 1.0):
        # Dark flush perimeter gasket surround
        for dy in doors:
            y0, y1 = dy - half_dw, dy + half_dw
            add_side_panel(bm, sgn, y0 - 0.022, y1 + 0.022, 0.905, 2.945, 0.005, mi["seam_rubber"], depth=0.0, z_steps=2)
            # Lower crisp brushed-white door leaf panels
            add_side_panel(bm, sgn, y0, y1, 0.925, BELT_RED_LO, 0.011, mi["door_white"], depth=0.007, z_steps=2)
            # Twin NSL red + EWL green beltline livery continuing flush across doors!
            add_side_panel(bm, sgn, y0, y1, BELT_RED_LO, BELT_RED_HI, 0.012, mi["nsl_red"], depth=0.0, z_steps=1)
            add_side_panel(bm, sgn, y0, y1, BELT_RED_HI, BELT_GAP_HI, 0.012, mi["door_white"], depth=0.0, z_steps=1)
            add_side_panel(bm, sgn, y0, y1, BELT_GAP_HI, BELT_GRN_HI, 0.012, mi["ewl_green"], depth=0.0, z_steps=1)
            # Upper glossy dark door leaf frame
            add_side_panel(bm, sgn, y0, y1, BELT_GRN_HI, 2.925, 0.011, mi["black_door_top"], depth=0.007, z_steps=2)

            # Twin rounded-corner tall rectangular door windows (1 per leaf)
            add_rounded_side_window(bm, sgn, y0 + 0.095, dy - 0.075, 1.885, 2.815, 0.075, 0.015, mi["glass_saloon"], mi["seam_rubber"], border=0.022)
            add_rounded_side_window(bm, sgn, dy + 0.075, y1 - 0.095, 1.885, 2.815, 0.075, 0.015, mi["glass_saloon"], mi["seam_rubber"], border=0.022)

            # Crisp vertical rubber center meeting seal between the two leaves
            add_side_panel(bm, sgn, dy - 0.019, dy + 0.019, 0.915, 2.935, 0.017, mi["seam_rubber"], depth=0.0, z_steps=2)

            # Subtle recessed vertical emergency door release / handle pip
            add_side_panel(bm, sgn, dy - 0.055, dy - 0.032, 1.66, 1.75, 0.016, mi["chin_silver"], depth=0.0, z_steps=1)

            # Overhead glowing door status LED indicator bar in dark cantrail header
            add_side_panel(bm, sgn, dy - 0.145, dy + 0.145, 2.962, 3.018, 0.010, mi["seam_rubber"], depth=0.0, z_steps=1)
            add_side_panel(bm, sgn, dy - 0.105, dy + 0.105, 2.974, 3.006, 0.014, mi["door_led"], depth=0.0, z_steps=1)

            # Authentic R151 platform gap-width reduction filler strip under door threshold
            add_side_panel(bm, sgn, y0 - 0.02, y1 + 0.02, 0.875, 0.910, 0.016, mi["chin_silver"], depth=0.014, z_steps=1)

        # Wide continuous SINGLE-PANE panoramic saloon windows between door pairs (authentic R151 hallmark!)
        for i in range(len(doors) - 1):
            bay_y0 = doors[i] + half_dw
            bay_y1 = doors[i + 1] - half_dw
            pad = 0.42
            add_rounded_side_window(
                bm, sgn, bay_y0 + pad, bay_y1 - pad, 1.855, 2.835, 0.090, 0.009,
                mi["glass_saloon"], mi["seam_rubber"], border=0.028
            )
            # Signature R151 slanted LTA "pulse" diagonal accent graphics in the saloon beltline!
            cy = 0.5 * (bay_y0 + bay_y1)
            # Dynamic crisp diagonal green & red overlapping pulse slashes on the middle bay
            if i == 1:
                # Compact LTA side badge plaque centered on clean white lower body under middle window!
                add_side_panel(bm, sgn, cy - 0.21, cy + 0.21, 1.18, 1.30, 0.007, mi["chin_silver"], depth=0.0, z_steps=1)
                add_side_panel(bm, sgn, cy - 0.19, cy + 0.19, 1.192, 1.288, 0.010, mi["lta_blue"], depth=0.0, z_steps=1)
                add_side_panel(bm, sgn, cy - 0.16, cy + 0.02, 1.230, 1.268, 0.012, mi["body_white"], depth=0.0, z_steps=1)
                add_side_panel(bm, sgn, cy + 0.04, cy + 0.16, 1.205, 1.274, 0.012, mi["nsl_red"], depth=0.0, z_steps=1)

            # Diagonal forward-leaning red/green pulse accent slashes along lower belt edge
            for dy_off, mkey in ((-0.82, "ewl_green"), (-0.54, "nsl_red"), (0.54, "ewl_green"), (0.82, "nsl_red")):
                y_base = cy + dy_off
                slant = 0.14
                poly = [
                    (y_base - 0.11, BELT_RED_LO - 0.085),
                    (y_base + 0.08, BELT_RED_LO - 0.085),
                    (y_base + 0.08 + slant, BELT_RED_LO + 0.006),
                    (y_base - 0.11 + slant, BELT_RED_LO + 0.006),
                ]
                add_side_polygon_2d(bm, sgn, poly, 0.007, mi[mkey], depth=0.0)

            # Sleek thin upper cantrail EWL green / NSL red hairline accent dashes
            add_side_panel(bm, sgn, bay_y0 + 0.38, cy - 0.06, 3.005, 3.042, 0.008, mi["ewl_green"], depth=0.004, z_steps=1)
            add_side_panel(bm, sgn, cy + 0.06, bay_y1 - 0.38, 3.005, 3.042, 0.008, mi["nsl_red"], depth=0.004, z_steps=1)

        # End saloon windows & cab side crew window
        if is_cab:
            # Rear end saloon single window (+9.82 .. +11.14)
            add_rounded_side_window(bm, sgn, 9.84, 11.12, 1.855, 2.835, 0.085, 0.009, mi["glass_saloon"], mi["seam_rubber"], border=0.026)

            # Forward sleek trapezoidal cab side window (-9.10 .. -8.24) + subtle vertical crew door seam
            cab_gasket = [
                (-9.12, 1.845),
                (-8.22, 1.845),
                (-8.22, 2.855),
                (-8.86, 2.855),
            ]
            cab_glass = [
                (-9.07, 1.880),
                (-8.26, 1.880),
                (-8.26, 2.820),
                (-8.83, 2.820),
            ]
            add_side_polygon_2d(bm, sgn, cab_gasket, 0.008, mi["seam_rubber"], depth=0.006)
            add_side_polygon_2d(bm, sgn, cab_glass, 0.012, mi["glass_saloon"], depth=0.004)
            # Subtle crew compartment access door outline & recessed handle
            add_side_panel(bm, sgn, -8.17, -8.145, 0.92, 2.92, 0.008, mi["seam_rubber"], depth=0.005, z_steps=3)
            add_side_panel(bm, sgn, -9.08, -9.055, 0.92, 1.84, 0.008, mi["seam_rubber"], depth=0.005, z_steps=2)
            # Sleek dynamic slanted R151 "pulse" livery chevrons behind nose seam (-9.06 .. -8.12)
            for y_st, z_lo, z_hi, mkey in (
                (-8.96, 1.36, 1.50, "ewl_green"),
                (-8.68, 1.36, 1.50, "nsl_red"),
                (-8.40, 1.36, 1.50, "ewl_green"),
            ):
                slash = [
                    (y_st - 0.11, z_lo),
                    (y_st + 0.08, z_lo),
                    (y_st + 0.24, z_hi),
                    (y_st + 0.05, z_hi),
                ]
                add_side_polygon_2d(bm, sgn, slash, 0.007, mi[mkey], depth=0.0)
            # Subtle upper pulse slashes rising cleanly into black cab flank above green stripe
            for y_st, mkey in ((-8.88, "nsl_red"), (-8.56, "ewl_green")):
                slash_u = [
                    (y_st - 0.08, 1.768),
                    (y_st + 0.10, 1.768),
                    (y_st + 0.20, 1.832),
                    (y_st + 0.02, 1.832),
                ]
                add_side_polygon_2d(bm, sgn, slash_u, 0.007, mi[mkey], depth=0.0)
            # Forward side compact LTA badge plaque near Door 1
            add_side_panel(bm, sgn, -8.66, -8.32, 1.12, 1.22, 0.007, mi["chin_silver"], depth=0.0, z_steps=1)
            add_side_panel(bm, sgn, -8.64, -8.34, 1.132, 1.208, 0.010, mi["lta_blue"], depth=0.0, z_steps=1)
            add_side_panel(bm, sgn, -8.46, -8.36, 1.142, 1.198, 0.012, mi["nsl_red"], depth=0.0, z_steps=1)
            add_side_panel(bm, sgn, -8.62, -8.48, 1.162, 1.192, 0.012, mi["body_white"], depth=0.0, z_steps=1)
            # Rear end cantrail accent stripe
            add_side_panel(bm, sgn, 9.84, 11.12, 3.005, 3.042, 0.008, mi["ewl_green"], depth=0.004, z_steps=1)
            # Cantrail silver drip-rail strip spanning full straight side length
            add_side_panel(bm, sgn, CAB_NOSE_JOIN_Y, CAB_REAR_Y - 0.06, 3.045, 3.082, 0.015, mi["chin_silver"], depth=0.014, z_steps=1)
            # Sleek subtle carbody bottom sill trim bead
            add_side_panel(bm, sgn, CAB_NOSE_JOIN_Y, CAB_REAR_Y - 0.06, 0.875, 0.905, 0.008, mi["chin_silver"], depth=0.007, z_steps=1)
        else:
            # Mid car symmetric end saloon single windows
            add_rounded_side_window(bm, sgn, -10.56, -9.12, 1.855, 2.835, 0.085, 0.009, mi["glass_saloon"], mi["seam_rubber"], border=0.026)
            add_rounded_side_window(bm, sgn, 9.12, 10.56, 1.855, 2.835, 0.085, 0.009, mi["glass_saloon"], mi["seam_rubber"], border=0.026)
            # Subtle end diagonal pulse slashes tying coupled cars visually together!
            for y_end, dir_s in ((-9.85, 1.0), (9.85, -1.0)):
                p_g = [
                    (y_end - 0.28, BELT_RED_LO - 0.095),
                    (y_end - 0.05, BELT_RED_LO - 0.095),
                    (y_end + 0.10, BELT_RED_LO + 0.010),
                    (y_end - 0.13, BELT_RED_LO + 0.010),
                ]
                p_r = [
                    (y_end + 0.05, BELT_RED_LO - 0.095),
                    (y_end + 0.28, BELT_RED_LO - 0.095),
                    (y_end + 0.43, BELT_RED_LO + 0.010),
                    (y_end + 0.20, BELT_RED_LO + 0.010),
                ]
                add_side_polygon_2d(bm, sgn, p_g, 0.009, mi["ewl_green"], depth=0.004)
                add_side_polygon_2d(bm, sgn, p_r, 0.009, mi["nsl_red"], depth=0.004)
            # End cantrail thin accent strips
            add_side_panel(bm, sgn, -10.56, -9.12, 3.005, 3.042, 0.008, mi["nsl_red"], depth=0.004, z_steps=1)
            add_side_panel(bm, sgn, 9.12, 10.56, 3.005, 3.042, 0.008, mi["ewl_green"], depth=0.004, z_steps=1)
            # Continuous cantrail drip-rail strip + bottom sill trim
            add_side_panel(bm, sgn, -MID_END_Y + 0.06, MID_END_Y - 0.06, 3.045, 3.082, 0.015, mi["chin_silver"], depth=0.014, z_steps=1)
            add_side_panel(bm, sgn, -MID_END_Y + 0.06, MID_END_Y - 0.06, 0.875, 0.905, 0.008, mi["chin_silver"], depth=0.007, z_steps=1)


# ---------------------------------------------------------------------------
# Authentic R151 Roof: Aero Brow Fairing, 2 Streamlined HVAC Pods, Ducts, CBTC
# ---------------------------------------------------------------------------
def add_hvac_pod(bm, cy: float, length: float, mi):
    """
    Sleek streamlined Movia R151 roof HVAC shroud rising cleanly to exact Z = 3.700 m,
    with sloped aerodynamic nose/tail ramps, side cooling louvers, top exhaust fan rings,
    and recessed slatted grille bays.
    """
    base_z = 3.365
    top_z = HVAC_CROWN_Z  # exact 3.700!
    h = top_z - base_z
    w = 2.080
    # Main chamfered tapered outer shroud
    add_chamfer_box(
        bm, 0.0, cy, base_z + h * 0.5,
        w, length, h,
        bevel_w=0.048,
        mat_idx=mi["hvac_shroud"],
        smooth=False,
        top_taper_x=0.19,
        top_taper_y=0.46,
    )
    # Recessed top louver bays (dark grille + crisp transverse cooling slats)
    bay_len = length * 0.29
    for dy_bay in (-length * 0.21, length * 0.21):
        add_box(bm, 0.0, cy + dy_bay, top_z - 0.006, 1.24, bay_len, 0.010, mi["hvac_grille"])
        # 4 sleek longitudinal/transverse louver ribs
        for k in range(4):
            ry = (cy + dy_bay - bay_len * 0.36) + k * (bay_len * 0.24)
            add_box(bm, 0.0, ry, top_z - 0.002, 1.20, 0.036, 0.004, mi["chin_silver"])
    # Twin recessed circular condenser fan rings flush on middle section of HVAC top
    for sx in (-0.42, 0.42):
        add_cylinder(bm, (sx, cy, top_z - 0.010), (sx, cy, top_z - 0.001), 0.30, 0.30, 14, mi["hvac_grille"], smooth=True)
        add_cylinder(bm, (sx, cy, top_z - 0.006), (sx, cy, top_z - 0.0005), 0.085, 0.085, 10, mi["chin_silver"], smooth=True)
    # Side intake louver grilles along both left & right sloped HVAC shroud walls
    for sgn in (-1.0, 1.0):
        add_box(bm, sgn * 0.96, cy, base_z + h * 0.48, 0.035, length * 0.66, h * 0.44, mi["hvac_grille"], rot_y=sgn * 0.44)
        for s_off in (-0.95, 0.0, 0.95):
            add_box(bm, sgn * 0.972, cy + s_off, base_z + h * 0.48, 0.022, 0.045, h * 0.46, mi["hvac_shroud"], rot_y=sgn * 0.44)


def add_roof_equipment(bm, is_cab: bool, mi):
    """2 streamlined HVAC shrouds, aero front brow fairing, side fairings, ducts, walkway & CBTC antennas."""
    if is_cab:
        y0, y1 = CAB_NOSE_JOIN_Y + 0.15, CAB_REAR_Y - 0.22
        hvac_centers = (-3.65, 5.15)
        # Sleek aerodynamic tapered front roof brow fairing leading smoothly into forward HVAC unit
        add_chamfer_box(
            bm, 0.0, -7.80, 3.475,
            1.96, 2.85, 0.23,
            bevel_w=0.055,
            mat_idx=mi["roof_fairing"],
            smooth=False,
            top_taper_x=0.34,
            top_taper_y=0.90,
        )
        # Compact low-profile white/silver CBTC & Tetra radio fin antennas + GPS puck on cab brow (all <= 3.68 m)
        for sx in (-0.42, 0.42):
            add_chamfer_box(bm, sx, -8.35, 3.61, 0.08, 0.34, 0.13, 0.016, mi["chin_silver"], top_taper_x=0.02, top_taper_y=0.08)
        add_cylinder(bm, (0.0, -8.78, 3.53), (0.0, -8.78, 3.625), 0.13, 0.10, 12, mi["body_white"], smooth=True)
        add_cylinder(bm, (0.0, -6.55, 3.43), (0.0, -6.55, 3.55), 0.09, 0.07, 10, mi["roof_fairing"], smooth=True)
    else:
        y0, y1 = -MID_END_Y + 0.22, MID_END_Y - 0.22
        hvac_centers = (-4.70, 4.70)

    # Low-profile streamlined side roof valance skirts framing the equipment bay cleanly
    skirt_len = y1 - y0
    skirt_cy = 0.5 * (y0 + y1)
    for sgn in (-1.0, 1.0):
        add_chamfer_box(
            bm, sgn * 1.18, skirt_cy, 3.395,
            0.13, skirt_len, 0.155,
            bevel_w=0.025,
            mat_idx=mi["roof_fairing"],
            smooth=False,
            top_taper_x=0.03,
            top_taper_y=0.20,
        )

    # Twin longitudinal HVAC air / cable trunking ducts running center-to-end
    for sx in (-0.54, 0.54):
        add_chamfer_box(bm, sx, skirt_cy, 3.462, 0.18, skirt_len - 0.80, 0.085, 0.016, mi["hvac_shroud"])
    # Anti-slip matte maintenance roof walkway down center spine
    add_box(bm, 0.0, skirt_cy, 3.438, 0.46, skirt_len - 0.60, 0.016, mi["walkway"])

    # Exact 2-unit streamlined HVAC shrouds crowning at Z = 3.700 m
    for hy in hvac_centers:
        add_hvac_pod(bm, hy, 4.35, mi)

    # Compact brake-resistor / fresh-air louver box between HVAC pods
    mid_y = 0.5 * (hvac_centers[0] + hvac_centers[1])
    add_chamfer_box(bm, 0.0, mid_y, 3.505, 1.32, 1.85, 0.155, 0.028, mi["roof_fairing"], top_taper_x=0.10, top_taper_y=0.14)
    add_box(bm, 0.0, mid_y, 3.583, 1.02, 1.38, 0.008, mi["hvac_grille"])

    # Compact inter-car roof jumper conduit blocks near gangway ends
    end_ys = [CAB_REAR_Y - 0.36] if is_cab else [-MID_END_Y + 0.36, MID_END_Y - 0.36]
    for ey in end_ys:
        for sx in (-0.42, 0.0, 0.42):
            add_chamfer_box(bm, sx, ey, 3.485, 0.16, 0.34, 0.10, 0.015, mi["coupler_metal"])


# ---------------------------------------------------------------------------
# Underbody VVVF Equipment Skirts & Twin Bogies (8 Beveled Steel Wheels)
# ---------------------------------------------------------------------------
def add_bogie(bm, cy: float, mi):
    """
    Authentic standard-gauge (1,435 mm) MRT bogie truck:
      - 4 cylindrical beveled steel wheels (R = 0.420 m, bottom exact Z = 0.000 m!)
      - 2 solid machined steel axles
      - Sculpted H-frame side frames, central bolster beam, secondary air-spring bellows
      - Primary axlebox suspension housings + bearing end-caps + third-rail collector shoes
    """
    wheel_r = 0.420
    axle_z = wheel_r       # Bottommost vertex exact Z = 0.000!
    half_wb = 1.150        # 2,300 mm real Movia bogie wheelbase
    gauge_half = 0.7175    # 1,435 mm standard gauge inner tread plane
    tread_w = 0.135

    for dy in (-half_wb, half_wb):
        ay = cy + dy
        # Solid steel axle shaft
        add_cylinder(bm, (-0.98, ay, axle_z), (0.98, ay, axle_z), 0.088, 0.088, 12, mi["bogie_frame"], smooth=True)
        for sgn in (-1.0, 1.0):
            x_in = sgn * gauge_half
            x_out = sgn * (gauge_half + tread_w)
            x_mid_out = sgn * (gauge_half + tread_w - 0.018)
            x_flange = sgn * (gauge_half - 0.024)
            # Subtle inner beveled wheel flange (keeps lowest point exact Z = 0.000!)
            add_cylinder(bm, (x_flange, ay, axle_z), (x_in, ay, axle_z), wheel_r - 0.016, wheel_r, 14, mi["wheel_steel"], smooth=True, cap=True)
            # Main cylindrical steel tread (slight chamfer at outer rim edge)
            add_cylinder(bm, (x_in, ay, axle_z), (x_mid_out, ay, axle_z), wheel_r, wheel_r - 0.008, 14, mi["wheel_steel"], smooth=True, cap=False)
            add_cylinder(bm, (x_mid_out, ay, axle_z), (x_out, ay, axle_z), wheel_r - 0.008, wheel_r - 0.026, 14, mi["wheel_steel"], smooth=True, cap=True)
            # Recessed wheel web disc + brake disc hub
            add_cylinder(bm, (sgn * (gauge_half + tread_w - 0.01), ay, axle_z), (sgn * (gauge_half + tread_w + 0.014), ay, axle_z), wheel_r * 0.60, wheel_r * 0.54, 10, mi["coupler_metal"], smooth=True)
            # Primary axlebox bearing housing & circular end-cap outside wheel
            add_box(bm, sgn * 1.00, ay, axle_z + 0.02, 0.24, 0.34, 0.28, mi["bogie_frame"])
            add_cylinder(bm, (sgn * 1.11, ay, axle_z), (sgn * 1.17, ay, axle_z), 0.105, 0.095, 8, mi["coupler_metal"], smooth=True)
            # Primary chevron/coil rubber spring pad above axlebox
            add_cylinder(bm, (sgn * 1.00, ay, axle_z + 0.14), (sgn * 1.00, ay, axle_z + 0.26), 0.10, 0.10, 6, mi["seam_rubber"], smooth=True)

    # Twin bogie longitudinal side frame beams (swan-neck contour)
    for sgn in (-1.0, 1.0):
        add_box(bm, sgn * 1.00, cy, 0.565, 0.19, 2.78, 0.22, mi["bogie_frame"])
        # Secondary pneumatic airbag suspension spring + yaw damper at bogie center
        add_cylinder(bm, (sgn * 0.98, cy, 0.64), (sgn * 0.98, cy, 0.86), 0.25, 0.23, 10, mi["seam_rubber"], smooth=True)
        add_cylinder(bm, (sgn * 1.16, cy - 0.42, 0.59), (sgn * 1.16, cy + 0.42, 0.59), 0.045, 0.045, 6, mi["coupler_metal"], smooth=True)
        # Authentic NSEWL 750V DC third-rail collector shoe beam & amber insulated paddle!
        add_box(bm, sgn * 1.16, cy, 0.34, 0.08, 1.12, 0.09, mi["bogie_frame"])
        add_box(bm, sgn * 1.24, cy, 0.30, 0.11, 0.42, 0.07, mi["shoe_amber"])

    # Central bolster & twin traction motor blocks inside H-frame
    add_box(bm, 0.0, cy, 0.60, 1.96, 0.56, 0.28, mi["bogie_frame"])
    for dy_m in (-0.62, 0.62):
        add_cylinder(bm, (-0.52, cy + dy_m, 0.46), (0.52, cy + dy_m, 0.46), 0.22, 0.22, 8, mi["coupler_metal"], smooth=True)


def add_underbody_and_bogies(bm, is_cab: bool, mi):
    """Dark modular VVVF underbody equipment skirts + recessed wheel-well aprons + twin bogies."""
    bogie_ys = (-7.55, 7.90) if is_cab else (-7.65, 7.65)

    # Central continuous dark underframe spine beam
    spine_y0 = -10.50 if is_cab else -MID_END_Y + 0.18
    spine_y1 = CAB_REAR_Y - 0.18 if is_cab else MID_END_Y - 0.18
    add_box(bm, 0.0, 0.5 * (spine_y0 + spine_y1), 0.77, 2.38, spine_y1 - spine_y0, 0.18, mi["skirt_under"])

    # Center modular VVVF inverter / auxiliary converter / battery equipment skirts between bogies
    eq_y0 = bogie_ys[0] + 1.98
    eq_y1 = bogie_ys[1] - 1.98
    eq_len = eq_y1 - eq_y0
    bay_count = 5
    bay_len = (eq_len - (bay_count - 1) * 0.09) / bay_count
    # Also remove tiny duplicate back-extrusion on flush decal polygons & swap roof conduit chamfers
    for b_idx in range(bay_count):
        by = eq_y0 + b_idx * (bay_len + 0.09) + bay_len * 0.5
        add_box(bm, 0.0, by, 0.645, 2.74, bay_len, 0.42, mi["skirt_under"])
        # Subtle recessed cooling louver grilles on VVVF inverter bays & flush panel outlines
        for sgn in (-1.0, 1.0):
            if b_idx in (1, 3):
                add_box(bm, sgn * 1.385, by, 0.635, 0.025, bay_len * 0.72, 0.24, mi["hvac_grille"])
                for r in range(3):
                    rz = 0.565 + r * 0.07
                    add_box(bm, sgn * 1.398, by, rz, 0.015, bay_len * 0.68, 0.018, mi["coupler_metal"])
            else:
                add_box(bm, sgn * 1.382, by, 0.645, 0.018, bay_len * 0.82, 0.28, mi["bogie_frame"])

    # Compact end underbody equipment cabinets near rear (and front on mid car)
    if is_cab:
        add_chamfer_box(bm, 0.0, 10.62, 0.67, 2.66, 1.38, 0.36, 0.025, mi["skirt_under"])
        # Smooth upper bogie arch valence lip
        add_chamfer_box(bm, 0.0, -9.90, 0.68, 2.48, 0.92, 0.32, 0.025, mi["skirt_under"])
    else:
        for ey in (-10.22, 10.22):
            add_chamfer_box(bm, 0.0, ey, 0.67, 2.66, 1.24, 0.36, 0.025, mi["skirt_under"])

    # Build twin bogie trucks (8 wheels total per car)
    for by in bogie_ys:
        add_bogie(bm, by, mi)


# ---------------------------------------------------------------------------
# Arched Multi-Pleat Rubber Accordion Gangway Bellows
# ---------------------------------------------------------------------------
def gangway_ring_pts(scale_xy: float, y_pos: float):
    """Arched rounded-top Singapore MRT wide gangway bellows cross-section (16 pts CCW)."""
    hw = 1.04 * scale_xy
    z_bot = 0.96 + (1.0 - scale_xy) * 0.08
    z_spring = 2.44
    z_top = 2.98 - (1.0 - scale_xy) * 0.08
    arch_h = z_top - z_spring
    pts = [
        (-hw, y_pos, z_bot),
        (hw, y_pos, z_bot),
        (hw, y_pos, z_spring),
    ]
    arch_segs = 10
    for k in range(1, arch_segs):
        ang = math.pi * k / arch_segs
        pts.append((hw * math.cos(ang), y_pos, z_spring + arch_h * math.sin(ang)))
    pts.append((-hw, y_pos, z_spring))
    return pts


def add_pleated_gangway(bm, y_base: float, dir_y: float, mi):
    """
    Build a 6-pleat arched rubber accordion gangway extending `GANGWAY_EXT` (0.410 m)
    along `dir_y` (+1 for +Y rear end, -1 for -Y front mid end), reaching exact car end!
    Includes brushed mounting bezel & authentic inter-car side rubber safety barrier panels.
    """
    n_pleats = 6
    y_tip = y_base + dir_y * GANGWAY_EXT
    # Slight brushed mounting collar against carbody bulkhead
    collar_len = 0.035
    y_start = y_base + dir_y * collar_len
    pleat_span = GANGWAY_EXT - collar_len - 0.020  # reserve 2 cm end mating frame

    rings = []
    # Base collar
    rings.append((y_base, 1.03, "chin_silver"))
    rings.append((y_start, 1.03, "gang_out"))
    # Alternating ridge (1.00) and recessed valley (0.915) pleats
    total_steps = n_pleats * 2
    for s in range(total_steps + 1):
        t = s / total_steps
        yp = y_start + dir_y * (t * pleat_span)
        sc = 1.00 if (s % 2 == 0) else 0.918
        mkey = "gang_out" if (s % 2 == 0) else "gang_in"
        rings.append((yp, sc, mkey))
    # Crisp flat rubber mating seal face reaching EXACT y_tip (+11.945 or +-11.430)
    rings.append((y_tip, 0.995, "gang_out"))

    bm_rings = [[bm.verts.new(p) for p in gangway_ring_pts(sc, yp)] for (yp, sc, _m) in rings]
    np = len(bm_rings[0])
    for ri in range(len(bm_rings) - 1):
        r0, r1 = bm_rings[ri], bm_rings[ri + 1]
        mkey = rings[ri][2]
        for i in range(np):
            ni = (i + 1) % np
            if dir_y > 0:
                add_face(bm, (r0[i], r0[ni], r1[ni], r1[i]), mi[mkey], smooth=(i >= 2 and i < np - 1))
            else:
                add_face(bm, (r0[ni], r0[i], r1[i], r1[ni]), mi[mkey], smooth=(i >= 2 and i < np - 1))
    # Cap inner dark diaphragm face flush at mating end
    end_ring = bm_rings[-1]
    add_face(bm, end_ring if dir_y > 0 else list(reversed(end_ring)), mi["gang_in"], smooth=False)

    # Authentic Singapore MRT inter-car vertical side rubber anti-fall safety barrier flaps
    flap_cy = y_base + dir_y * (GANGWAY_EXT * 0.44)
    for sgn in (-1.0, 1.0):
        add_box(bm, sgn * 1.43, flap_cy, 1.78, 0.045, GANGWAY_EXT * 0.72, 1.38, mi["gang_out"])
        # Semi-permanent drawbar coupling bar underneath gangway
        add_box(bm, sgn * 0.22, y_base + dir_y * 0.19, 0.69, 0.09, 0.36, 0.09, mi["coupler_metal"])


# ---------------------------------------------------------------------------
# Assemble, Calibrate, Validate & Export Binary glTF 2.0 (.glb)
# ---------------------------------------------------------------------------
def build_and_export(is_cab: bool, out_path: str):
    bpy.ops.wm.read_factory_settings(use_empty=True)

    mesh = bpy.data.meshes.new("R151_Cab_Mesh" if is_cab else "R151_Mid_Mesh")
    obj = bpy.data.objects.new("R151_Cab" if is_cab else "R151_Mid", mesh)
    bpy.context.collection.objects.link(obj)

    mats = create_materials()
    mat_idx = {}
    for key, mat in mats.items():
        mat_idx[key] = len(obj.data.materials)
        obj.data.materials.append(mat)

    bm = bmesh.new()

    if is_cab:
        body_ys = [CAB_NOSE_JOIN_Y, -4.5, 0.0, 4.5, CAB_REAR_Y - 0.12, CAB_REAR_Y]
        rings = build_straight_shell(bm, body_ys, mat_idx, cap_front=False, cap_rear=True)
        build_sculpted_r151_nose(bm, rings[0], mat_idx)
        add_r151_cab_front_details(bm, mat_idx)
        add_pleated_gangway(bm, CAB_REAR_Y - 0.005, +1.0, mat_idx)
    else:
        body_ys = [-MID_END_Y, -MID_END_Y + 0.12, -5.0, 0.0, 5.0, MID_END_Y - 0.12, MID_END_Y]
        build_straight_shell(bm, body_ys, mat_idx, cap_front=True, cap_rear=True)
        add_pleated_gangway(bm, -MID_END_Y + 0.005, -1.0, mat_idx)
        add_pleated_gangway(bm, MID_END_Y - 0.005, +1.0, mat_idx)

    add_sides(bm, is_cab, mat_idx)
    add_roof_equipment(bm, is_cab, mat_idx)
    add_underbody_and_bogies(bm, is_cab, mat_idx)

    # Micro-verify exact Y centering & Z ground/crown calibration (already exact ~1:1!)
    ys = [v.co.y for v in bm.verts]
    zs = [v.co.z for v in bm.verts]
    min_y, max_y = min(ys), max(ys)
    min_z, max_z = min(zs), max(zs)
    target_len = CAB_TARGET_LEN if is_cab else MID_TARGET_LEN
    cy = 0.5 * (min_y + max_y)
    sy = target_len / max(0.01, max_y - min_y)
    sz = TARGET_HEIGHT / max(0.01, max_z - min_z)
    for v in bm.verts:
        v.co.y = (v.co.y - cy) * sy
        v.co.z = (v.co.z - min_z) * sz

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()

    # Smooth curved noses/roofs + crisp 42-deg EdgeSplit creases for sharp WebGL/Cycles panels
    mod = obj.modifiers.new(name="EdgeSplit", type="EDGE_SPLIT")
    mod.split_angle = math.radians(42.0)
    mod.use_edge_angle = True

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        use_selection=True,
        export_yup=False,
        export_apply=True,
        export_materials="EXPORT",
        export_normals=True,
    )

    # Exact post-modifier evaluation stats
    deps = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(deps).to_mesh()
    tri_count = sum(max(1, len(p.vertices) - 2) for p in ev.polygons)
    exs = [v.co.x for v in ev.vertices]
    eys = [v.co.y for v in ev.vertices]
    ezs = [v.co.z for v in ev.vertices]
    obj.evaluated_get(deps).to_mesh_clear()

    size_kb = os.path.getsize(out_path) / 1024.0
    fname = os.path.basename(out_path)
    print(
        f"EXPORT {fname:<24} | {tri_count:5d} tris | {size_kb:6.1f} KB | "
        f"X[{min(exs):+.3f}..{max(exs):+.3f}] "
        f"Y[{min(eys):+.3f}..{max(eys):+.3f}] (L={max(eys)-min(eys):.3f}) "
        f"Z[{min(ezs):+.3f}..{max(ezs):+.3f}]"
    )
    return tri_count, size_kb


# ---------------------------------------------------------------------------
# Blender Cycles Studio Preview Renderer (re-imports Z-up .glb accurately!)
# ---------------------------------------------------------------------------
def import_zup_glb(filepath: str, loc_y: float):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=filepath)
    added = [o for o in bpy.data.objects if o not in before]
    roots = [o for o in added if o.parent is None]
    for r in roots:
        # glTF importer assumes Y-up and rotates +90 deg X; reverse with -pi/2 for Z-up GLB!
        r.rotation_mode = "XYZ"
        r.rotation_euler = (-math.pi * 0.5, 0.0, 0.0)
        r.location = (0.0, loc_y, 0.0)
    bpy.context.view_layer.update()
    return added


def point_camera(cam_obj, target):
    direction = Vector(target) - cam_obj.location
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def render_studio_preview(out_png: str, cam_loc=(9.8, -21.5, 4.4), target=(-0.2, 1.2, 1.85), lens=38.0, samples=48):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 3
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"

    # Balanced photographic daylight exposure so glossy black visor, vivid EWL green & NSL red,
    # pure crisp white body, sky-reflecting tinted glass & emissive LEDs pop richly!
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - High Contrast"
    except Exception:
        pass
    scene.view_settings.exposure = -0.85

    world = bpy.data.worlds.new("StudioSky")
    scene.world = world
    world.use_nodes = True
    wn = world.node_tree.nodes
    wl = world.node_tree.links
    wn.clear()
    out_w = wn.new("ShaderNodeOutputWorld")
    bg = wn.new("ShaderNodeBackground")
    sky = wn.new("ShaderNodeTexSky")
    for candidate in ("MULTIPLE_SCATTERING", "SINGLE_SCATTERING", "NISHITA", "HOSEK_WILKIE"):
        try:
            sky.sky_type = candidate
            break
        except TypeError:
            continue
    if hasattr(sky, "sun_disc"):
        sky.sun_disc = False
    if hasattr(sky, "sun_elevation"):
        sky.sun_elevation = math.radians(38.0)
    if hasattr(sky, "sun_rotation"):
        sky.sun_rotation = math.radians(40.0)
    bg.inputs["Strength"].default_value = 0.24
    wl.new(sky.outputs["Color"], bg.inputs["Color"])
    wl.new(bg.outputs["Background"], out_w.inputs["Surface"])

    # Dedicated crisp directional daylight sun lamp (front-3/4 angle)
    sun_data = bpy.data.lights.new("DaySun", type="SUN")
    sun_data.energy = 2.6
    sun_data.angle = math.radians(1.4)
    sun_data.color = (1.0, 0.98, 0.95)
    sun_obj = bpy.data.objects.new("DaySun", sun_data)
    sun_obj.location = (18.0, -24.0, 22.0)
    point_camera(sun_obj, (0.0, 2.0, 1.5))
    bpy.context.collection.objects.link(sun_obj)

    # Clean mid-grey studio concrete ground + viaduct ballast slab + 2 steel standard-gauge rails!
    bpy.ops.mesh.primitive_plane_add(size=180.0, location=(0.0, 10.0, -0.09))
    ground = bpy.context.active_object
    gmat = bpy.data.materials.new("StudioGround")
    gmat.use_nodes = True
    gmat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.28, 0.30, 0.33, 1.0)
    gmat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.85
    ground.data.materials.append(gmat)

    # Raised viaduct track bed slab + 2 steel rails at Z=0.00 (1,435 mm gauge)
    rmat = bpy.data.materials.new("RailSteel")
    rmat.use_nodes = True
    rmat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.48, 0.50, 0.54, 1.0)
    rmat.node_tree.nodes["Principled BSDF"].inputs["Metallic"].default_value = 0.85
    rmat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.26
    for sx in (-0.752, 0.752):
        bpy.ops.mesh.primitive_cube_add(size=1.0, location=(sx, 10.0, -0.045), scale=(0.072, 95.0, 0.090))
        bpy.context.active_object.data.materials.append(rmat)

    tmat = bpy.data.materials.new("SleeperConcrete")
    tmat.use_nodes = True
    tmat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.20, 0.22, 0.24, 1.0)
    tmat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.88
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, 10.0, -0.088), scale=(4.4, 95.0, 0.015))
    bpy.context.active_object.data.materials.append(tmat)

    # Import coupled R151 cab (Y=0) + mid (Y=23.315)
    import_zup_glb(CAB_OUT, 0.0)
    import_zup_glb(MID_OUT, 23.315)

    # Subtle cool sky-side fill card so opposite cheek, bogies & louvers stay cleanly modeled
    fill_data = bpy.data.lights.new("SoftFill", type="AREA")
    fill_data.energy = 2400.0
    fill_data.size = 14.0
    fill_data.color = (0.90, 0.95, 1.0)
    fill_obj = bpy.data.objects.new("SoftFill", fill_data)
    fill_obj.location = (-14.0, -18.0, 9.0)
    point_camera(fill_obj, (0.0, 0.0, 1.8))
    bpy.context.collection.objects.link(fill_obj)

    cam_data = bpy.data.cameras.new("HeroCam")
    cam_data.lens = lens
    cam_data.clip_end = 500.0
    cam_obj = bpy.data.objects.new("HeroCam", cam_data)
    cam_obj.location = Vector(cam_loc)
    point_camera(cam_obj, target)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    os.makedirs(os.path.dirname(os.path.abspath(out_png)), exist_ok=True)
    scene.render.filepath = out_png
    bpy.ops.render.render(write_still=True)
    print(f"RENDERED {out_png}")


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    render_path = None
    render_front = None
    render_left = None
    i = 0
    while i < len(argv):
        if argv[i] == "--render" and i + 1 < len(argv):
            render_path = argv[i + 1]
            i += 2
        elif argv[i] == "--render-front" and i + 1 < len(argv):
            render_front = argv[i + 1]
            i += 2
        elif argv[i] == "--render-left" and i + 1 < len(argv):
            render_left = argv[i + 1]
            i += 2
        else:
            i += 1

    build_and_export(True, CAB_OUT)
    build_and_export(False, MID_OUT)

    if render_path:
        render_studio_preview(
            render_path,
            cam_loc=(8.2, -19.8, 3.85),
            target=(0.0, -0.3, 1.82),
            lens=38.0,
            samples=56,
        )
    if render_front:
        render_studio_preview(
            render_front,
            cam_loc=(0.0, -17.8, 2.05),
            target=(0.0, -10.5, 1.85),
            lens=50.0,
            samples=32,
        )
    if render_left:
        render_studio_preview(
            render_left,
            cam_loc=(-9.2, -21.2, 4.1),
            target=(0.1, 0.5, 1.85),
            lens=36.0,
            samples=28,
        )


if __name__ == "__main__":
    main()
