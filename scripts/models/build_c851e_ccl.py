r"""
Standalone Blender 5.3 procedural modeler for the authentic Singapore MRT
Alstom Metropolis C851E — Circle Line (CCL / CCE, sets 865-887, Barcelona).
Reference: https://www.sgtrains.com/train-c851e.html

Outputs ONLY:
  - public/models/mrt-c851e-ccl-cab-v4.glb  (23.71 m, -Y front nose, +Y gangway)
  - public/models/mrt-c851e-ccl-mid-v4.glb  (22.86 m, -Y and +Y gangways)

Coordinate convention (MANDATORY shared spec — Z-up, right-handed, export_yup=False):
  - X: 1:1 width 3.20 m (body [-1.60..+1.60], flush door relief <= +-1.62 m)
  - Y: 1:1 length centered at 0 (+0.06 m gangway seal overlap)
       Cab car: [-11.855 .. +11.855] (23.71 m)
       Mid car: [-11.430 .. +11.430] (22.86 m)
  - Z: 1:1 height 0.00 m (wheel tread) to 3.70 m (HVAC crown)

NEVER modifies existing *-v3.glb files or "mrt model.blend".

Usage:
  blender --background --python scripts/models/build_c851e_ccl.py
  blender --background --python scripts/models/build_c851e_ccl.py -- --render <preview.png> [--check <check.png>]
"""

import math
import os
import sys
import bmesh
import bpy
from mathutils import Vector

# ---------------------------------------------------------------------------
# Paths & CLI arguments
# ---------------------------------------------------------------------------
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
OUT_DIR = os.path.join(REPO_ROOT, "public", "models")
os.makedirs(OUT_DIR, exist_ok=True)

CAB_PATH = os.path.join(OUT_DIR, "mrt-c851e-ccl-cab-v4.glb")
MID_PATH = os.path.join(OUT_DIR, "mrt-c851e-ccl-mid-v4.glb")

RENDER_PATH = None
CHECK_PATH = None
if "--" in sys.argv:
    extra = sys.argv[sys.argv.index("--") + 1 :]
    i = 0
    while i < len(extra):
        if extra[i] == "--render" and i + 1 < len(extra):
            RENDER_PATH = extra[i + 1]
            i += 2
        elif extra[i] == "--check" and i + 1 < len(extra):
            CHECK_PATH = extra[i + 1]
            i += 2
        else:
            i += 1

# ---------------------------------------------------------------------------
# Real-world 1:1 C851E (CCL) Envelope Constants (meters)
# ---------------------------------------------------------------------------
CAB_LEN = 23.710
MID_LEN = 22.860
HALF_CAB = CAB_LEN * 0.5   # 11.855 m
HALF_MID = MID_LEN * 0.5   # 11.430 m
GANGWAY_LEN = 0.540        # pleated rubber bellows protrusion from bulkhead
ROOF_MAX_Z = 3.700         # rail-to-HVAC shroud crown

# Cab longitudinal zones (Y: -11.855 coupler tip -> +11.855 rear gangway seal)
CAB_COUPLER_TIP = -HALF_CAB            # -11.855
CAB_NOSE_APEX = -11.665                # forward-most bulbous Metropolis bumper point
CAB_NOSE_JOIN = -8.850                 # C1-tangent join from rounded nose to straight flank
CAB_REAR_BULK = HALF_CAB - GANGWAY_LEN # +11.315

# Mid car longitudinal zones (Y: -11.430 -> +11.430)
MID_FRONT_BULK = -HALF_MID + GANGWAY_LEN  # -10.890
MID_REAR_BULK = HALF_MID - GANGWAY_LEN    # +10.890

# Smooth Alstom Metropolis right-side cross-section (z, x_half_width, mat_band_above)
# Distinctively curved tumblehome skirt, waist fullness at 1.42 m (X=1.600),
# subtle inward-tapered upper body (signature Metropolis shape), rounded cantrail shoulder,
# and vaulted barrel roof crown.
SIDE_WALL = [
    (0.780, 1.380, "skirt"),       # 0: underframe floor edge
    (0.840, 1.468, "skirt"),       # 1: tumblehome lower curve
    (0.920, 1.528, "ccl_orange"),  # 2: skirt -> bold CCL vibrant orange lower band
    (1.060, 1.572, "ccl_orange"),  # 3: curved lower belly
    (1.240, 1.595, "ccl_orange"),  # 4: mid orange band
    (1.420, 1.600, "ccl_accent"),  # 5: waist max width -> slim red-orange pinstripe
    (1.462, 1.599, "body_white"),  # 6: accent top -> crisp white framing band
    (1.620, 1.590, "obsidian"),    # 7: white band -> continuous glossy black window ribbon
    (1.880, 1.568, "obsidian"),    # 8: lower window wall (gentle inward taper)
    (2.150, 1.542, "obsidian"),    # 9: mid window wall
    (2.420, 1.512, "obsidian"),    # 10: upper window wall
    (2.680, 1.478, "body_white"),  # 11: window ribbon top -> glossy white cantrail header
    (2.850, 1.426, "body_white"),  # 12: lower cantrail curve
    (3.010, 1.342, "body_white"),  # 13: broad rounded Metropolis shoulder
    (3.150, 1.210, "roof_grey"),   # 14: white header top -> cool metallic roof deck
    (3.270, 1.005, "roof_grey"),   # 15: roof haunch
    (3.360, 0.705, "roof_grey"),   # 16: upper roof vault
    (3.412, 0.355, "roof_grey"),   # 17: near-crown vault
    (3.430, 0.000, "roof_grey"),   # 18: roof crown centerline
]

Z_MIN_BODY = SIDE_WALL[0][0]   # 0.780
Z_MAX_ROOF = SIDE_WALL[-1][0]  # 3.430


def half_width_at_z(z: float) -> float:
    """Linearly interpolate exact carbody half-width X(z) along SIDE_WALL."""
    if z <= SIDE_WALL[0][0]:
        return SIDE_WALL[0][1]
    if z >= SIDE_WALL[-1][0]:
        return SIDE_WALL[-1][1]
    for k in range(len(SIDE_WALL) - 1):
        z0, x0, _ = SIDE_WALL[k]
        z1, x1, _ = SIDE_WALL[k + 1]
        if z0 <= z <= z1:
            t = (z - z0) / (z1 - z0)
            return x0 + (x1 - x0) * t
    return 0.0


def side_normal_xz(z: float, side: float):
    """Outward unit normal (nx, nz) on straight carbody flank at height z."""
    dz = 0.015
    x0 = half_width_at_z(max(Z_MIN_BODY, z - dz))
    x1 = half_width_at_z(min(Z_MAX_ROOF, z + dz))
    dx = x1 - x0
    span = min(Z_MAX_ROOF, z + dz) - max(Z_MIN_BODY, z - dz)
    # tangent along +z is (side * dx, span); outward normal rotates right for side=+1
    nx = side * span
    nz = -dx
    ln = math.hypot(nx, nz)
    return (nx / ln, nz / ln) if ln > 1e-8 else (side, 0.0)


def nose_spine_y(z: float) -> float:
    """
    Signature Alstom Metropolis C851E bulbous aerodynamic teardrop centerline profile.
    Softly rounded, convex, and steeper/curvier than R151/C951/T251.
    """
    if z <= 0.78:
        return CAB_NOSE_APEX + 0.25
    if z < 1.18:
        # Smooth aerodynamic chin undercut rising forward to rounded bumper apex
        u = (1.18 - z) / (1.18 - 0.78)
        return CAB_NOSE_APEX + 0.25 * (u ** 1.85)
    if z < 1.66:
        # Full convex bulbous lower nose shield between bumper and windscreen sill
        u = (z - 1.18) / (1.66 - 1.18)
        return CAB_NOSE_APEX + 0.165 * (u ** 1.65)
    if z < 2.86:
        # Steep, gracefully arched panoramic windscreen dome sweep
        u = (z - 1.66) / (2.86 - 1.66)
        return (CAB_NOSE_APEX + 0.165) + 0.865 * (u ** 1.32)
    # Smooth vaulted Metropolis forehead/brow dome rolling back into barrel roof
    u = min(1.0, (z - 2.86) / (Z_MAX_ROOF - 2.86))
    return (CAB_NOSE_APEX + 1.030) + 1.040 * (u ** 1.48)


def eval_nose(phi: float, z: float, normal_offset: float = 0.0) -> Vector:
    """
    C1-smooth super-elliptical 3D Alstom Metropolis cab nose surface.
      phi in [-pi/2, +pi/2]: -pi/2 = left flank join (-X), 0 = nose center, +pi/2 = right flank join (+X)
      z   in [0.78, 3.43]:   body cross-section height parameter
    """
    s = math.sin(phi)
    c = max(0.0, math.cos(phi))
    # Super-ellipse exponent: slightly fuller at bumper/waist (p=2.45), rounder/softer at brow (p=2.10)
    z_frac = max(0.0, min(1.0, (z - Z_MIN_BODY) / (Z_MAX_ROOF - Z_MIN_BODY)))
    p = 2.48 - 0.42 * (z_frac ** 1.4)
    inv_p = 2.0 / p

    w = half_width_at_z(z)
    ax = (abs(s) ** inv_p) if abs(s) > 1e-12 else 0.0
    ay = (c ** inv_p) if c > 1e-12 else 0.0

    # Gentle front cheek narrowing toward nose tip for authentic teardrop plan-view taper
    taper = 1.0 - 0.045 * (ay ** 1.2)
    x = math.copysign(w * ax * taper, s)
    ys = nose_spine_y(z)
    y = CAB_NOSE_JOIN + (ys - CAB_NOSE_JOIN) * ay

    # Graceful aerodynamic roof-brow drop near the very front of the dome
    brow_u = max(0.0, (z - 2.72) / (Z_MAX_ROOF - 2.72))
    z_out = z - 0.105 * (brow_u ** 1.55) * (ay ** 1.25)

    pt = Vector((x, y, z_out))
    if abs(normal_offset) < 1e-7:
        return pt

    # Finite-difference outward normal (robust away from exact z=Z_MAX_ROOF ridge)
    ep = 0.012
    ez = 0.012
    p0 = max(-math.pi * 0.5, phi - ep)
    p1 = min(math.pi * 0.5, phi + ep)
    z0 = max(Z_MIN_BODY, z - ez)
    z1 = min(Z_MAX_ROOF - 0.002, z + ez)
    dp = eval_nose(p1, z, 0.0) - eval_nose(p0, z, 0.0)
    dz = eval_nose(phi, z1, 0.0) - eval_nose(phi, z0, 0.0)
    # dp points +X (right along nose), dz points +Z (up); dp x dz points -Y (outward front!)
    n = dp.cross(dz)
    if n.length > 1e-8:
        n.normalize()
        # Sanity check outward direction
        if n.y > 0.15 and abs(phi) < 1.1:
            n = -n
        return pt + n * normal_offset
    return pt + Vector((0.0, -normal_offset, 0.0))


# ---------------------------------------------------------------------------
# PBR Material Bank (tuned for Google Real 3D + MapLibre sunlit readability)
# Linear RGB values — zero dead #000 voids!
# ---------------------------------------------------------------------------
def make_pbr_mat(name: str, rgb, rough=0.34, metal=0.06, emit_scale=0.16, emit_rgb=None, spec=0.55):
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
                node.inputs["Emission Strength"].default_value = emit_scale
    return mat


def create_materials():
    """Authentic LTA Circle Line Alstom Metropolis C851E material bank (tuned for sunlit MapLibre/Google 3D)."""
    return {
        # Crisp glossy satin white body framing (roof cantrail, nose cheek arch, waist frame)
        "body_white": make_pbr_mat("C851E_CCL_BodyWhite", (0.86, 0.89, 0.92), rough=0.24, metal=0.05, emit_scale=0.14),
        # Subtle brushed pearl-white flush plug passenger doors (verified white doors on C851E CCL!)
        "door_white": make_pbr_mat("C851E_CCL_DoorWhite", (0.78, 0.82, 0.86), rough=0.26, metal=0.11, emit_scale=0.14),
        # Official LTA Circle Line vibrant ORANGE ("orange, not yellow" — rich punchy #FA8A05 under AgX & WebGL!)
        "ccl_orange": make_pbr_mat("C851E_CCL_Orange", (0.95, 0.215, 0.003), rough=0.22, metal=0.04, emit_scale=0.14, spec=0.62),
        # Crisp energetic red-orange hairline accent along beltline & door safety stripes
        "ccl_accent": make_pbr_mat("C851E_CCL_AccentRed", (0.72, 0.045, 0.012), rough=0.25, metal=0.05, emit_scale=0.15),
        # LTA badge accent blue
        "lta_blue": make_pbr_mat("C851E_CCL_LtaBlue", (0.03, 0.14, 0.54), rough=0.26, metal=0.10, emit_scale=0.16),
        # Full-height satin obsidian front shield & continuous window band (>= 0.048 linear!)
        "obsidian": make_pbr_mat("C851E_CCL_Obsidian", (0.050, 0.056, 0.068), rough=0.22, metal=0.08, emit_scale=0.15, spec=0.68),
        # Door/emergency ramp rubber gaskets & crisp recessed seams
        "seam": make_pbr_mat("C851E_CCL_Seam", (0.048, 0.052, 0.060), rough=0.72, metal=0.03, emit_scale=0.14),
        # Sleek metallic slate-grey curved Metropolis roof deck
        "roof_grey": make_pbr_mat("C851E_CCL_RoofGrey", (0.30, 0.33, 0.38), rough=0.36, metal=0.22, emit_scale=0.15),
        # Darker recessed roof equipment well
        "roof_well": make_pbr_mat("C851E_CCL_RoofWell", (0.095, 0.108, 0.128), rough=0.52, metal=0.14, emit_scale=0.14),
        # Bright contoured satin silver-grey streamlined HVAC shrouds
        "hvac": make_pbr_mat("C851E_CCL_Hvac", (0.60, 0.64, 0.70), rough=0.30, metal=0.24, emit_scale=0.15),
        # Dark louvered HVAC intake bays & fan grilles
        "grille": make_pbr_mat("C851E_CCL_Grille", (0.052, 0.058, 0.068), rough=0.68, metal=0.15, emit_scale=0.14),
        # Metallic chrome / brushed aluminum trim (headlight rings, drip strips, badges, sills)
        "chrome": make_pbr_mat("C851E_CCL_Chrome", (0.70, 0.74, 0.80), rough=0.18, metal=0.65, emit_scale=0.15, spec=0.78),
        # Glossy sky-reflective dark tinted panoramic saloon glass
        "side_glass": make_pbr_mat("C851E_CCL_SideGlass", (0.056, 0.142, 0.212), rough=0.07, metal=0.26, emit_scale=0.15, spec=0.85),
        # Deeper curved aerodynamic front windscreen glass
        "windshield": make_pbr_mat("C851E_CCL_Windshield", (0.046, 0.118, 0.182), rough=0.05, metal=0.30, emit_scale=0.14, spec=0.90),
        # Lower tumblehome skirt & dark bumper valence lip
        "skirt": make_pbr_mat("C851E_CCL_Skirt", (0.088, 0.098, 0.115), rough=0.44, metal=0.10, emit_scale=0.14),
        # Recessed underbody equipment racks, chassis floor & coupler housing
        "underbody": make_pbr_mat("C851E_CCL_Underbody", (0.062, 0.070, 0.082), rough=0.58, metal=0.18, emit_scale=0.14),
        # Bogie side frames, bolsters, traction motors, brake calipers
        "bogie": make_pbr_mat("C851E_CCL_Bogie", (0.058, 0.065, 0.078), rough=0.62, metal=0.26, emit_scale=0.14),
        # Machined beveled steel wheels (1,435 mm standard gauge)
        "wheel": make_pbr_mat("C851E_CCL_Wheel", (0.34, 0.37, 0.42), rough=0.28, metal=0.58, emit_scale=0.15),
        # 3rd-rail collector shoe fiberglass insulator paddle (warm safety amber)
        "shoe_ins": make_pbr_mat("C851E_CCL_ShoeIns", (0.82, 0.36, 0.02), rough=0.38, metal=0.04, emit_scale=0.15),
        # Accordion gangway rubber bellows (outer crest vs inner trough contrast)
        "gang_out": make_pbr_mat("C851E_CCL_GangOut", (0.078, 0.086, 0.098), rough=0.78, metal=0.03, emit_scale=0.15),
        "gang_in": make_pbr_mat("C851E_CCL_GangIn", (0.048, 0.052, 0.060), rough=0.88, metal=0.02, emit_scale=0.14),
        # Glowing emissive front LEDs
        "headlight": make_pbr_mat("C851E_CCL_Headlight", (1.0, 0.96, 0.85), rough=0.08, metal=0.02, emit_scale=3.4, emit_rgb=(1.0, 0.95, 0.80)),
        "taillight": make_pbr_mat("C851E_CCL_Taillight", (0.98, 0.05, 0.04), rough=0.12, metal=0.02, emit_scale=2.5, emit_rgb=(1.0, 0.07, 0.04)),
        "led_amber": make_pbr_mat("C851E_CCL_LedAmber", (1.0, 0.56, 0.04), rough=0.14, metal=0.02, emit_scale=2.2, emit_rgb=(1.0, 0.55, 0.04)),
        "door_led": make_pbr_mat("C851E_CCL_DoorLed", (0.96, 0.22, 0.08), rough=0.18, metal=0.02, emit_scale=1.3, emit_rgb=(1.0, 0.26, 0.10)),
    }


# ---------------------------------------------------------------------------
# Clean BMesh Geometry Helpers
# ---------------------------------------------------------------------------
def safe_face(bm, verts, mat_idx: int, smooth: bool = False):
    uniq = []
    for v in verts:
        if v not in uniq:
            uniq.append(v)
    if len(uniq) < 3:
        return None
    try:
        f = bm.faces.new(uniq)
        f.material_index = mat_idx
        f.smooth = smooth
        return f
    except ValueError:
        return None


def add_box(bm, cx, cy, cz, sx, sy, sz, mat_idx: int, smooth: bool = False):
    """Add an axis-aligned box centered at (cx, cy, cz) with full extents (sx, sy, sz)."""
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    v = [
        bm.verts.new((cx - hx, cy - hy, cz - hz)),
        bm.verts.new((cx + hx, cy - hy, cz - hz)),
        bm.verts.new((cx + hx, cy + hy, cz - hz)),
        bm.verts.new((cx - hx, cy + hy, cz - hz)),
        bm.verts.new((cx - hx, cy - hy, cz + hz)),
        bm.verts.new((cx + hx, cy - hy, cz + hz)),
        bm.verts.new((cx + hx, cy + hy, cz + hz)),
        bm.verts.new((cx - hx, cy + hy, cz + hz)),
    ]
    quads = [
        (0, 3, 2, 1),  # bottom -Z
        (4, 5, 6, 7),  # top +Z
        (0, 1, 5, 4),  # front -Y
        (2, 3, 7, 6),  # rear +Y
        (0, 4, 7, 3),  # left -X
        (1, 2, 6, 5),  # right +X
    ]
    for a, b, c, d in quads:
        safe_face(bm, (v[a], v[b], v[c], v[d]), mat_idx, smooth=smooth)


def add_cylinder_x(bm, x0, x1, cy, cz, r0, r1, segs, mat_idx: int, cap0=True, cap1=True, smooth=True):
    """Add a cylinder/frustum aligned along the X axis (ideal for wheels, axles, reservoirs)."""
    ring0 = []
    ring1 = []
    for i in range(segs):
        ang = 2.0 * math.pi * i / segs
        ca, sa = math.cos(ang), math.sin(ang)
        ring0.append(bm.verts.new((x0, cy + r0 * ca, cz + r0 * sa)))
        ring1.append(bm.verts.new((x1, cy + r1 * ca, cz + r1 * sa)))
    for i in range(segs):
        ni = (i + 1) % segs
        safe_face(bm, (ring0[i], ring1[i], ring1[ni], ring0[ni]), mat_idx, smooth=smooth)
    if cap0:
        safe_face(bm, list(reversed(ring0)), mat_idx, smooth=False)
    if cap1:
        safe_face(bm, ring1, mat_idx, smooth=False)


def add_cylinder_y(bm, cx, y0, y1, cz, r0, r1, segs, mat_idx: int, cap0=True, cap1=True, smooth=True):
    """Add a cylinder/frustum aligned along the Y axis (ideal for coupler tube, air tanks)."""
    ring0 = []
    ring1 = []
    for i in range(segs):
        ang = 2.0 * math.pi * i / segs
        ca, sa = math.cos(ang), math.sin(ang)
        ring0.append(bm.verts.new((cx + r0 * ca, y0, cz + r0 * sa)))
        ring1.append(bm.verts.new((cx + r1 * ca, y1, cz + r1 * sa)))
    for i in range(segs):
        ni = (i + 1) % segs
        safe_face(bm, (ring0[i], ring0[ni], ring1[ni], ring1[i]), mat_idx, smooth=smooth)
    if cap0:
        safe_face(bm, list(reversed(ring0)), mat_idx, smooth=False)
    if cap1:
        safe_face(bm, ring1, mat_idx, smooth=False)


def add_cylinder_z(bm, cx, cy, z0, z1, r0, r1, segs, mat_idx: int, cap0=True, cap1=True, smooth=True):
    """Add a cylinder aligned along Z (coil springs, air-spring bellows)."""
    ring0 = []
    ring1 = []
    for i in range(segs):
        ang = 2.0 * math.pi * i / segs
        ca, sa = math.cos(ang), math.sin(ang)
        ring0.append(bm.verts.new((cx + r0 * ca, cy + r0 * sa, z0)))
        ring1.append(bm.verts.new((cx + r1 * ca, cy + r1 * sa, z1)))
    for i in range(segs):
        ni = (i + 1) % segs
        safe_face(bm, (ring0[i], ring0[ni], ring1[ni], ring1[i]), mat_idx, smooth=smooth)
    if cap0:
        safe_face(bm, list(reversed(ring0)), mat_idx, smooth=False)
    if cap1:
        safe_face(bm, ring1, mat_idx, smooth=False)


def add_curved_side_panel(
    bm,
    side: float,
    y0: float,
    y1: float,
    z0: float,
    z1: float,
    offset: float,
    depth: float,
    mat_idx: int,
    side_mat_idx: int = None,
    nz: int = 4,
    corner_r: float = 0.0,
    smooth: bool = False,
):
    """
    Build a thin solid panel conforming strictly to the curved carbody side profile X(z).
    Optional rounded corners (chamfered with 2 segments per corner) for authentic Metropolis
    windows & flush plug doors!
    """
    if side_mat_idx is None:
        side_mat_idx = mat_idx

    def pt_on_side(y_val, z_val, off):
        x_base = half_width_at_z(z_val) * side
        nx, nzv = side_normal_xz(z_val, side)
        return (x_base + nx * off, y_val, z_val + nzv * off)

    if corner_r <= 1e-4:
        zs = [z0 + (z1 - z0) * k / nz for k in range(nz + 1)]
        outer_0 = [bm.verts.new(pt_on_side(y0, z, offset)) for z in zs]
        outer_1 = [bm.verts.new(pt_on_side(y1, z, offset)) for z in zs]
        inner_0 = [bm.verts.new(pt_on_side(y0, z, offset - depth)) for z in zs]
        inner_1 = [bm.verts.new(pt_on_side(y1, z, offset - depth)) for z in zs]

        for k in range(nz):
            if side > 0:
                safe_face(bm, (outer_0[k], outer_1[k], outer_1[k + 1], outer_0[k + 1]), mat_idx, smooth=smooth)
                safe_face(bm, (inner_0[k], outer_0[k], outer_0[k + 1], inner_0[k + 1]), side_mat_idx)
                safe_face(bm, (outer_1[k], inner_1[k], inner_1[k + 1], outer_1[k + 1]), side_mat_idx)
            else:
                safe_face(bm, (outer_1[k], outer_0[k], outer_0[k + 1], outer_1[k + 1]), mat_idx, smooth=smooth)
                safe_face(bm, (outer_0[k], inner_0[k], inner_0[k + 1], outer_0[k + 1]), side_mat_idx)
                safe_face(bm, (inner_1[k], outer_1[k], outer_1[k + 1], inner_1[k + 1]), side_mat_idx)
        # Bottom & top rims
        if side > 0:
            safe_face(bm, (inner_0[0], inner_1[0], outer_1[0], outer_0[0]), side_mat_idx)
            safe_face(bm, (outer_0[-1], outer_1[-1], inner_1[-1], inner_0[-1]), side_mat_idx)
        else:
            safe_face(bm, (outer_0[0], outer_1[0], inner_1[0], inner_0[0]), side_mat_idx)
            safe_face(bm, (inner_0[-1], inner_1[-1], outer_1[-1], outer_0[-1]), side_mat_idx)
        return

    # Rounded-corner horizontal strips conforming cleanly to X(z) (lean 3-point bevel per corner!)
    r = min(corner_r, (y1 - y0) * 0.35, (z1 - z0) * 0.35)
    c_angs = [0.0, math.pi * 0.25, math.pi * 0.5]
    rows = []  # (z, y_left, y_right)
    # Bottom rounded corners
    for a in c_angs:
        zz = z0 + r - r * math.cos(a)
        dy = r - r * math.sin(a)
        rows.append((zz, y0 + dy, y1 - dy))
    # Mid straight-edge strips following curvature of X(z) (includes waist peak 1.42 when spanned)
    z_mid_0, z_mid_1 = z0 + r, z1 - r
    if z_mid_1 > z_mid_0 + 0.08:
        if z_mid_0 < 1.35 and z_mid_1 > 1.50:
            # Door-height panel crossing the curved waist crest at Z=1.42 m
            for zz in (1.22, 1.42, 1.62):
                if z_mid_0 + 0.04 < zz < z_mid_1 - 0.04:
                    rows.append((zz, y0, y1))
        elif nz > 2:
            for k in range(1, nz - 1):
                zz = z_mid_0 + (z_mid_1 - z_mid_0) * k / (nz - 1)
                rows.append((zz, y0, y1))
    # Top rounded corners
    for a in reversed(c_angs):
        zz = z1 - r + r * math.cos(a)
        dy = r - r * math.sin(a)
        rows.append((zz, y0 + dy, y1 - dy))

    out_l = [bm.verts.new(pt_on_side(yl, zz, offset)) for zz, yl, yr in rows]
    out_r = [bm.verts.new(pt_on_side(yr, zz, offset)) for zz, yl, yr in rows]
    in_l = [bm.verts.new(pt_on_side(yl, zz, offset - depth)) for zz, yl, yr in rows]
    in_r = [bm.verts.new(pt_on_side(yr, zz, offset - depth)) for zz, yl, yr in rows]

    for k in range(len(rows) - 1):
        if side > 0:
            safe_face(bm, (out_l[k], out_r[k], out_r[k + 1], out_l[k + 1]), mat_idx, smooth=smooth)
            safe_face(bm, (in_l[k], out_l[k], out_l[k + 1], in_l[k + 1]), side_mat_idx)
            safe_face(bm, (out_r[k], in_r[k], in_r[k + 1], out_r[k + 1]), side_mat_idx)
        else:
            safe_face(bm, (out_r[k], out_l[k], out_l[k + 1], out_r[k + 1]), mat_idx, smooth=smooth)
            safe_face(bm, (out_l[k], in_l[k], in_l[k + 1], out_l[k + 1]), side_mat_idx)
            safe_face(bm, (in_r[k], out_r[k], out_r[k + 1], in_r[k + 1]), side_mat_idx)
    if side > 0:
        safe_face(bm, (in_l[0], in_r[0], out_r[0], out_l[0]), side_mat_idx)
        safe_face(bm, (out_l[-1], out_r[-1], in_r[-1], in_l[-1]), side_mat_idx)
    else:
        safe_face(bm, (out_l[0], out_r[0], in_r[0], in_l[0]), side_mat_idx)
        safe_face(bm, (in_l[-1], in_r[-1], out_r[-1], out_l[-1]), side_mat_idx)


def add_nose_patch(
    bm,
    phi_bounds_fn,
    z0: float,
    z1: float,
    n_phi: int,
    n_z: int,
    offset: float,
    depth: float,
    mat_idx: int,
    rim_mat_idx: int = None,
    smooth: bool = True,
    z_arch_fn=None,
):
    """
    Build a watertight thin curved patch locked onto the exact 3D Alstom Metropolis
    nose surface `eval_nose(phi, z, offset)`.
      phi_bounds_fn(u_z) -> (phi_left, phi_right) for u_z in [0..1]
      z_arch_fn(u_phi, u_z) -> delta_z optional top/bottom arch curve
    """
    if rim_mat_idx is None:
        rim_mat_idx = mat_idx

    out_grid = []
    in_grid = []
    for iz in range(n_z + 1):
        uz = iz / n_z
        z_base = z0 + (z1 - z0) * uz
        pl, pr = phi_bounds_fn(uz)
        row_o = []
        row_i = []
        for ip in range(n_phi + 1):
            up = ip / n_phi
            phi = pl + (pr - pl) * up
            dz = z_arch_fn(up, uz) if z_arch_fn is not None else 0.0
            zz = max(Z_MIN_BODY + 0.002, min(Z_MAX_ROOF - 0.006, z_base + dz))
            row_o.append(bm.verts.new(eval_nose(phi, zz, offset)))
            row_i.append(bm.verts.new(eval_nose(phi, zz, offset - depth)))
        out_grid.append(row_o)
        in_grid.append(row_i)

    # Outer glossy face
    for iz in range(n_z):
        for ip in range(n_phi):
            safe_face(
                bm,
                (out_grid[iz][ip], out_grid[iz][ip + 1], out_grid[iz + 1][ip + 1], out_grid[iz + 1][ip]),
                mat_idx,
                smooth=smooth,
            )
    # Beveled perimeter edge walls for clean thickness (no paper-thin leaks!)
    if depth > 1e-4:
        for ip in range(n_phi):
            safe_face(bm, (in_grid[0][ip], in_grid[0][ip + 1], out_grid[0][ip + 1], out_grid[0][ip]), rim_mat_idx)
            safe_face(bm, (out_grid[-1][ip], out_grid[-1][ip + 1], in_grid[-1][ip + 1], in_grid[-1][ip]), rim_mat_idx)
        for iz in range(n_z):
            safe_face(bm, (in_grid[iz][0], out_grid[iz][0], out_grid[iz + 1][0], in_grid[iz + 1][0]), rim_mat_idx)
            safe_face(bm, (out_grid[iz][-1], in_grid[iz][-1], in_grid[iz + 1][-1], out_grid[iz + 1][-1]), rim_mat_idx)


# ---------------------------------------------------------------------------
# Carbody Shell + Seamless Bulbous Alstom Metropolis Nose
# ---------------------------------------------------------------------------
def build_straight_profile_loop():
    """Full CCW loop of (x, z, band_above) starting at bottom center, up right side, down left."""
    pts = [(0.0, Z_MIN_BODY, "underbody")]
    for z, x, band in SIDE_WALL[:-1]:
        pts.append((x, z, band))
    # Top crown center
    pts.append((0.0, Z_MAX_ROOF, "roof_grey"))
    # Mirror down left side (-X)
    for k in range(len(SIDE_WALL) - 2, -1, -1):
        z, x, _ = SIDE_WALL[k]
        # Segment goes from SIDE_WALL[k] down to SIDE_WALL[k-1]
        band_down = SIDE_WALL[k - 1][2] if k > 0 else "underbody"
        pts.append((-x, z, band_down))
    return pts


def build_body_shell(bm, is_cab: bool, mi: dict):
    """Build main curved-section carbody shell + seamless sculpted Metropolis nose."""
    prof = build_straight_profile_loop()
    n_prof = len(prof)

    if is_cab:
        y_stations = [CAB_NOSE_JOIN, -4.5, 0.0, 4.5, 9.5, CAB_REAR_BULK - 0.09, CAB_REAR_BULK]
        end_bevel_indices = {len(y_stations) - 1}
    else:
        y_stations = [
            MID_FRONT_BULK,
            MID_FRONT_BULK + 0.09,
            -6.0,
            0.0,
            6.0,
            MID_REAR_BULK - 0.09,
            MID_REAR_BULK,
        ]
        end_bevel_indices = {0, len(y_stations) - 1}

    rings = []
    for idx, y_pos in enumerate(y_stations):
        sc = 0.990 if idx in end_bevel_indices else 1.0
        dz_roof = -0.028 if idx in end_bevel_indices else 0.0
        ring = []
        for x, z, band in prof:
            z_adj = z + (dz_roof if z > 3.12 else 0.0)
            ring.append(bm.verts.new((x * sc, y_pos, z_adj)))
        rings.append(ring)

    # Connect straight body rings
    for r_i in range(len(rings) - 1):
        r0, r1 = rings[r_i], rings[r_i + 1]
        for i in range(n_prof):
            ni = (i + 1) % n_prof
            za = prof[i][1]
            zb = prof[ni][1]
            band = prof[i][2]
            z_mid = 0.5 * (za + zb)
            # Smooth-shade curved tumblehome, subtle Metropolis side curves, cantrail, & roof
            is_smooth = (z_mid > 0.785) and (band != "underbody")
            safe_face(bm, (r0[i], r0[ni], r1[ni], r1[i]), mi[band], smooth=is_smooth)

    # Cap coupling end bulkheads cleanly
    safe_face(bm, rings[-1], mi["underbody"], smooth=False)
    if not is_cab:
        safe_face(bm, list(reversed(rings[0])), mi["underbody"], smooth=False)
        return

    # -----------------------------------------------------------------------
    # Sculpted Seamless Bulbous Alstom Metropolis Cab Nose (Y: -8.85 -> -11.665)
    # -----------------------------------------------------------------------
    # 20 symmetric plan-view angular segments from phi=-pi/2 (left) to +pi/2 (right)
    n_half_phi = 10
    phis = [-math.pi * 0.5 + math.pi * i / (2 * n_half_phi) for i in range(2 * n_half_phi + 1)]
    n_z = len(SIDE_WALL) - 1  # 18 strips (0..18)

    # Reuse the exact straight-body join ring vertices at phi = -pi/2 and phi = +pi/2
    join_ring = rings[0]
    nose_grid = []  # [iz][ip]
    for iz in range(n_z):  # iz = 0..17 (below roof crown centerline)
        z_val = SIDE_WALL[iz][0]
        row = []
        for ip, phi in enumerate(phis):
            if ip == 0:
                row.append(join_ring[len(prof) - 1 - iz])
            elif ip == len(phis) - 1:
                row.append(join_ring[1 + iz])
            else:
                row.append(bm.verts.new(eval_nose(phi, z_val, 0.0)))
        nose_grid.append(row)

    # Roof crown centerline ridge (iz = n_z = 18, shared symmetrically between left & right!)
    ridge_verts = {}
    for k in range(n_half_phi + 1):
        if k == 0:
            ridge_verts[0] = join_ring[len(SIDE_WALL)]
        else:
            phi_abs = math.pi * 0.5 * (1.0 - k / n_half_phi)
            pt = eval_nose(phi_abs, Z_MAX_ROOF, 0.0)
            ridge_verts[k] = bm.verts.new((0.0, pt.y, pt.z))

    ridge_row = []
    for ip in range(len(phis)):
        k = ip if ip <= n_half_phi else (2 * n_half_phi - ip)
        ridge_row.append(ridge_verts[k])
    nose_grid.append(ridge_row)

    # Connect nose surface quads with clean base colors (NO stray dark triangles outside arched shield!)
    for iz in range(n_z):
        z_lo = SIDE_WALL[iz][0]
        z_hi = SIDE_WALL[iz + 1][0]
        z_mid = 0.5 * (z_lo + z_hi)
        base_band = SIDE_WALL[iz][2]
        for ip in range(len(phis) - 1):
            phi_mid = 0.5 * (phis[ip] + phis[ip + 1])
            aphi = abs(phi_mid)

            # Base nose shell stays crisp WHITE across the entire central front cheeks so the
            # precision arched obsidian front shield overlay defines a razor-clean curve!
            mkey = base_band
            if 1.62 <= z_mid <= 2.68:
                mkey = "body_white" if aphi < 0.95 else "obsidian"
            elif 1.462 <= z_mid < 1.62:
                mkey = "body_white"
            elif 1.42 <= z_mid < 1.462:
                mkey = "ccl_accent"
            elif 0.92 <= z_mid < 1.42:
                mkey = "ccl_orange"
            elif 2.68 <= z_mid < 3.15:
                mkey = "body_white"
            elif z_mid >= 3.15:
                mkey = "roof_grey"  # clean continuous horizontal white->grey roof seam (zero notch!)

            v00 = nose_grid[iz][ip]
            v10 = nose_grid[iz][ip + 1]
            v11 = nose_grid[iz + 1][ip + 1]
            v01 = nose_grid[iz + 1][ip]
            safe_face(bm, (v00, v10, v11, v01), mi[mkey], smooth=True)

    # Cap underframe bottom floor of nose smoothly
    floor_center = join_ring[0]  # (0, Y_JOIN, 0.78)
    for ip in range(len(phis) - 1):
        safe_face(bm, (floor_center, nose_grid[0][ip + 1], nose_grid[0][ip]), mi["underbody"], smooth=False)


# ---------------------------------------------------------------------------
# Authentic Alstom Metropolis C851E (CCL) Sculpted Front Nose Details
# ---------------------------------------------------------------------------
def add_c851e_front_details(bm, mi: dict):
    """
    Precision-fitted 3D front face details locked onto the curved Metropolis dome:
      - Full-height arched satin-obsidian central shield (zero stair-stepping!)
      - Crisp vibrant orange lower bumper wrap + thin red-orange accent chin bar
      - Curved teardrop/arched wrap-around dark panoramic windscreen
      - Subtle driverless emergency detrainment exit door seam & handle recess
      - Single articulated windscreen wiper parked cleanly at lower right
      - Compact authentic corner amber LED run-number module (NOT a giant bar!)
      - Crisp front LTA + SMRT emblems & car number plaque
      - Sleek recessed angled Metropolis dual-projector LED headlight + taillight pods
      - Front driverless wrap-around corner quarter observation windows
      - Recessed dark coupler pocket, anti-climbers, Scharfenberg coupler & obstacle deflector
    """
    # 1. Sleek full-height arched satin-obsidian central front shield overlay
    #    Clean Metropolis teardrop arch curving over the windscreen brow and tapering
    #    smoothly down into the vibrant orange lower bumper cheek!
    def shield_phi(uz):
        if uz > 0.74:
            t = (uz - 0.74) / 0.26
            half_p = 0.72 * math.sqrt(max(0.06, 1.0 - 0.86 * (t ** 1.75)))
        elif uz < 0.16:
            t = (0.16 - uz) / 0.16
            half_p = 0.73 - 0.08 * (t ** 1.5)
        else:
            half_p = 0.72 + 0.035 * math.sin(math.pi * (uz - 0.16) / 0.58)
        return (-half_p, half_p)

    def shield_arch(up, uz):
        cx = (up - 0.5) * 2.0
        top_drop = -0.065 * (cx ** 2) * (uz ** 2.0)
        bot_dip = -0.042 * (1.0 - cx ** 2) * ((1.0 - uz) ** 2.2)
        return top_drop + bot_dip

    add_nose_patch(
        bm,
        shield_phi,
        z0=1.22,
        z1=2.98,
        n_phi=12,
        n_z=9,
        offset=0.020,
        depth=0.022,
        mat_idx=mi["obsidian"],
        rim_mat_idx=mi["seam"],
        smooth=True,
        z_arch_fn=shield_arch,
    )

    # 2. Sleek chrome hairline accent framing outer edge of the obsidian shield (matched arch!)
    for side in (-1.0, 1.0):
        def brow_trim_phi(uz, s=side):
            _, hp = shield_phi(0.14 + 0.74 * uz)
            if s > 0:
                return (hp - 0.002, hp + 0.016)
            return (-hp - 0.016, -hp + 0.002)

        def brow_trim_arch(up, uz):
            u_full = 0.14 + 0.74 * uz
            return -0.065 * (u_full ** 2.0)

        add_nose_patch(
            bm,
            brow_trim_phi,
            z0=1.22 + (2.98 - 1.22) * 0.14,
            z1=1.22 + (2.98 - 1.22) * 0.88,
            n_phi=1,
            n_z=7,
            offset=0.023,
            depth=0.018,
            mat_idx=mi["chrome"],
            smooth=True,
            z_arch_fn=brow_trim_arch,
        )

    # 3. Sleek lower-nose vibrant CCL orange bumper fascia bar + slim red-orange accent pinstripe
    add_nose_patch(
        bm,
        lambda uz: (-0.82 + 0.06 * uz, 0.82 - 0.06 * uz),
        z0=0.955,
        z1=1.220,
        n_phi=12,
        n_z=2,
        offset=0.022,
        depth=0.024,
        mat_idx=mi["ccl_orange"],
        rim_mat_idx=mi["ccl_orange"],
        smooth=True,
        z_arch_fn=lambda up, uz: -0.032 * (1.0 - ((up - 0.5) * 2.0) ** 2) * uz,
    )
    # Crisp thin fiery red-orange accent ribbon dividing the orange bumper from the black shield
    add_nose_patch(
        bm,
        lambda uz: (-0.77, 0.77),
        z0=1.208,
        z1=1.246,
        n_phi=12,
        n_z=1,
        offset=0.025,
        depth=0.018,
        mat_idx=mi["ccl_accent"],
        smooth=True,
        z_arch_fn=lambda up, uz: -0.032 * (1.0 - ((up - 0.5) * 2.0) ** 2),
    )

    # 4. Signature Curved Arched Panoramic Metropolis Windscreen Glass
    def glass_phi(uz):
        if uz > 0.76:
            t = (uz - 0.76) / 0.24
            hp = 0.61 * math.sqrt(max(0.14, 1.0 - 0.70 * (t ** 1.75)))
        elif uz < 0.14:
            t = (0.14 - uz) / 0.14
            hp = 0.62 - 0.05 * (t ** 1.6)
        else:
            hp = 0.61 + 0.02 * math.sin(math.pi * (uz - 0.14) / 0.62)
        return (-hp, hp)

    def glass_arch(up, uz):
        cx = (up - 0.5) * 2.0
        top_a = -0.058 * (cx ** 2) * (uz ** 1.9)
        bot_a = -0.030 * (1.0 - cx ** 2) * ((1.0 - uz) ** 1.9)
        return top_a + bot_a

    # Thin black rubber gasket frame around windscreen
    add_nose_patch(
        bm,
        lambda uz: (glass_phi(uz)[0] - 0.022, glass_phi(uz)[1] + 0.022),
        z0=1.675,
        z1=2.845,
        n_phi=10,
        n_z=7,
        offset=0.026,
        depth=0.012,
        mat_idx=mi["seam"],
        smooth=True,
        z_arch_fn=glass_arch,
    )
    # Glossy deep-tinted curved panoramic glass pane
    add_nose_patch(
        bm,
        glass_phi,
        z0=1.700,
        z1=2.815,
        n_phi=10,
        n_z=7,
        offset=0.031,
        depth=0.009,
        mat_idx=mi["windshield"],
        rim_mat_idx=mi["seam"],
        smooth=True,
        z_arch_fn=glass_arch,
    )

    # 5. Authentic Central Emergency Detrainment Exit Door Outline (driverless GoA 4 C851E!)
    #    Terminates cleanly flush inside the curved top windscreen arch!
    door_phi = 0.275
    top_hp_glass = glass_phi(1.0)[1]
    cx_door = min(1.0, door_phi / max(0.05, top_hp_glass))
    z_door_top = 2.805 - 0.058 * (cx_door ** 2) * 0.65
    for s in (-1.0, 1.0):
        add_nose_patch(
            bm,
            lambda uz, ss=s: (ss * door_phi - 0.008, ss * door_phi + 0.008),
            z0=1.015,
            z1=z_door_top,
            n_phi=1,
            n_z=8,
            offset=0.036,
            depth=0.016,
            mat_idx=mi["seam"],
            smooth=True,
        )
    # Bottom hinge seam, windscreen-sill split, and gently arched top door gasket seam
    for z_line, arch_drop in ((1.022, 0.0), (1.685, 0.014), (z_door_top, 0.026)):
        add_nose_patch(
            bm,
            lambda uz: (-door_phi - 0.007, door_phi + 0.007),
            z0=z_line - 0.008,
            z1=z_line + 0.008,
            n_phi=4,
            n_z=1,
            offset=0.036,
            depth=0.016,
            mat_idx=mi["seam"],
            smooth=True,
            z_arch_fn=lambda up, uz, ad=arch_drop: ad * (1.0 - ((up - 0.5) * 2.0) ** 2),
        )
    # Subtle emergency door release handle recess
    add_nose_patch(
        bm,
        lambda uz: (0.190, 0.248),
        z0=1.40,
        z1=1.47,
        n_phi=1,
        n_z=1,
        offset=0.030,
        depth=0.012,
        mat_idx=mi["chrome"],
        rim_mat_idx=mi["seam"],
        smooth=False,
    )

    # 6. Realistic Single Pantograph Windscreen Wiper (parked cleanly lower-right)
    add_nose_patch(
        bm,
        lambda uz: (0.04, 0.082),
        z0=1.655,
        z1=1.702,
        n_phi=1,
        n_z=1,
        offset=0.044,
        depth=0.016,
        mat_idx=mi["seam"],
        smooth=False,
    )
    add_nose_patch(
        bm,
        lambda uz: (0.06, 0.43),
        z0=1.712,
        z1=1.738,
        n_phi=4,
        n_z=1,
        offset=0.042,
        depth=0.011,
        mat_idx=mi["seam"],
        smooth=True,
        z_arch_fn=lambda up, uz: 0.072 * up,
    )

    # 7. Compact Authentic Run-Number LED Display (inside top-right windscreen corner —
    #    subtle & proportional, NOT a giant fake centered yellow block!)
    add_nose_patch(
        bm,
        lambda uz: (0.295, 0.485),
        z0=2.565,
        z1=2.675,
        n_phi=2,
        n_z=1,
        offset=0.036,
        depth=0.008,
        mat_idx=mi["obsidian"],
        rim_mat_idx=mi["seam"],
        smooth=True,
    )
    for p0, p1 in ((0.318, 0.360), (0.372, 0.414), (0.426, 0.464)):
        add_nose_patch(
            bm,
            lambda uz, a=p0, b=p1: (a, b),
            z0=2.590,
            z1=2.650,
            n_phi=1,
            n_z=1,
            offset=0.039,
            depth=0.006,
            mat_idx=mi["led_amber"],
            smooth=False,
        )

    # 8. Authentic Front LTA & SMRT Emblem Plaques + Small Car Number Strip (below windscreen)
    add_nose_patch(
        bm,
        lambda uz: (-0.086, 0.086),
        z0=1.455,
        z1=1.540,
        n_phi=2,
        n_z=1,
        offset=0.028,
        depth=0.010,
        mat_idx=mi["chrome"],
        rim_mat_idx=mi["seam"],
        smooth=True,
    )
    add_nose_patch(
        bm,
        lambda uz: (-0.068, -0.010),
        z0=1.472,
        z1=1.522,
        n_phi=1,
        n_z=1,
        offset=0.031,
        depth=0.006,
        mat_idx=mi["lta_blue"],
        smooth=False,
    )
    add_nose_patch(
        bm,
        lambda uz: (0.010, 0.068),
        z0=1.472,
        z1=1.522,
        n_phi=1,
        n_z=1,
        offset=0.031,
        depth=0.006,
        mat_idx=mi["ccl_accent"],
        smooth=False,
    )
    add_nose_patch(
        bm,
        lambda uz: (-0.230, -0.132),
        z0=1.312,
        z1=1.360,
        n_phi=1,
        n_z=1,
        offset=0.028,
        depth=0.009,
        mat_idx=mi["ccl_accent"],
        smooth=False,
    )
    add_nose_patch(
        bm,
        lambda uz: (0.115, 0.218),
        z0=1.316,
        z1=1.356,
        n_phi=1,
        n_z=1,
        offset=0.028,
        depth=0.009,
        mat_idx=mi["body_white"],
        smooth=False,
    )

    # 9. Signature Recessed Sleek Lower-Bumper Angled Metropolis Headlight + Taillight Clusters!
    for side in (-1.0, 1.0):
        def pod_arch(up, uz, s=side):
            outward = up if s > 0 else (1.0 - up)
            taper_h = -0.028 * (outward ** 1.3) * (uz - 0.5) * 2.0
            return 0.088 * (outward ** 1.12) + taper_h

        def pod_phi(uz, s=side):
            p_in = 0.355 + 0.022 * uz
            p_out = 0.720 + 0.036 * uz
            return (p_in, p_out) if s > 0 else (-p_out, -p_in)

        add_nose_patch(
            bm,
            pod_phi,
            z0=1.105,
            z1=1.275,
            n_phi=4,
            n_z=2,
            offset=0.033,
            depth=0.022,
            mat_idx=mi["obsidian"],
            rim_mat_idx=mi["chrome"],
            smooth=True,
            z_arch_fn=pod_arch,
        )
        add_nose_patch(
            bm,
            lambda uz, s=side: (0.368, 0.746) if s > 0 else (-0.746, -0.368),
            z0=1.256,
            z1=1.278,
            n_phi=4,
            n_z=1,
            offset=0.038,
            depth=0.010,
            mat_idx=mi["chrome"],
            smooth=True,
            z_arch_fn=lambda up, uz, s=side: 0.088 * ((up if s > 0 else 1.0 - up) ** 1.12),
        )
        for p_a, p_b in ((0.390, 0.495), (0.515, 0.608)):
            add_nose_patch(
                bm,
                lambda uz, a=p_a, b=p_b, s=side: (a, b) if s > 0 else (-b, -a),
                z0=1.148,
                z1=1.236,
                n_phi=2,
                n_z=1,
                offset=0.039,
                depth=0.009,
                mat_idx=mi["headlight"],
                rim_mat_idx=mi["chrome"],
                smooth=True,
                z_arch_fn=lambda up, uz, a=p_a, b=p_b, s=side: 0.088
                * ((((a + (b - a) * (up if s > 0 else 1.0 - up)) - 0.355) / 0.395) ** 1.12),
            )
        add_nose_patch(
            bm,
            lambda uz, s=side: (0.624, 0.710) if s > 0 else (-0.710, -0.624),
            z0=1.158,
            z1=1.230,
            n_phi=2,
            n_z=1,
            offset=0.038,
            depth=0.008,
            mat_idx=mi["taillight"],
            rim_mat_idx=mi["obsidian"],
            smooth=True,
            z_arch_fn=lambda up, uz, s=side: 0.088
            * ((((0.624 + 0.086 * (up if s > 0 else 1.0 - up)) - 0.355) / 0.395) ** 1.12),
        )

    # 10. Sleek Curved Side Corner Quarter Observation Windows (tighter white A-pillar frame!)
    for side in (-1.0, 1.0):
        def qw_phi(uz, s=side):
            p_front = 0.99 + 0.075 * (uz ** 1.1)
            p_rear = 1.54
            return (p_front, p_rear) if s > 0 else (-p_rear, -p_front)

        add_nose_patch(
            bm,
            qw_phi,
            z0=1.725,
            z1=2.570,
            n_phi=4,
            n_z=2,
            offset=0.011,
            depth=0.008,
            mat_idx=mi["side_glass"],
            rim_mat_idx=mi["seam"],
            smooth=True,
        )

    # 11. Sleek Curved Front Lower Chin Skirt, Recessed Coupler Pocket & Scharfenberg Coupler
    #     (Cleanly tucked & rounded — ZERO bulky sticking-out square bumper blocks!)
    # Subtle floor sill line: also lift bottom horizontal orange skirt seam slightly & bump glass/shield offset
    add_nose_patch(
        bm,
        lambda uz: (-0.58, 0.58),
        z0=0.785,
        z1=0.952,
        n_phi=8,
        n_z=1,
        offset=0.018,
        depth=0.018,
        mat_idx=mi["skirt"],
        rim_mat_idx=mi["underbody"],
        smooth=True,
    )
    # Tapered curved dark chin valence sweeping down softly beneath the orange nose belly
    chin_phis = [-1.18 + 2.36 * i / 10 for i in range(11)]
    r_chin_top = []
    r_chin_bot = []
    for p in chin_phis:
        pt = eval_nose(p, 0.785, -0.025)
        # Taper gently backward & inward toward Z=0.56 so underside flows seamlessly!
        r_chin_top.append(bm.verts.new((pt.x, pt.y, 0.785)))
        r_chin_bot.append(bm.verts.new((pt.x * 0.90, pt.y + 0.16, 0.565)))
    for i in range(len(chin_phis) - 1):
        # Leave central coupler cutout open cleanly (middle 2 quads)
        if 4 <= i <= 5:
            continue
        safe_face(bm, (r_chin_bot[i], r_chin_bot[i + 1], r_chin_top[i + 1], r_chin_top[i]), mi["skirt"], smooth=True)

    # Recessed compact dark coupler pocket + slim anti-climber ribs flanking pocket
    add_box(bm, 0.0, -11.12, 0.65, 0.72, 0.44, 0.28, mi["underbody"])
    for side in (-1.0, 1.0):
        for z_rib in (0.79, 0.84, 0.89):
            add_box(bm, side * 0.48, -11.39, z_rib, 0.22, 0.10, 0.022, mi["bogie"])

    # Scharfenberg automatic coupler (exact front tip at Y = CAB_COUPLER_TIP = -11.855 m!)
    add_cylinder_y(bm, 0.0, -11.68, -10.95, 0.61, 0.082, 0.098, 8, mi["bogie"])
    add_box(bm, 0.0, -11.735, 0.61, 0.30, 0.13, 0.20, mi["bogie"])
    add_cylinder_y(bm, 0.0, CAB_COUPLER_TIP, -11.795, 0.61, 0.050, 0.096, 8, mi["chrome"])
    add_cylinder_y(bm, -0.09, -11.822, -11.78, 0.61, 0.020, 0.038, 6, mi["chrome"])
    add_cylinder_y(bm, 0.09, -11.822, -11.78, 0.61, 0.038, 0.020, 6, mi["underbody"])
    add_box(bm, 0.0, -11.70, 0.48, 0.24, 0.15, 0.07, mi["underbody"])

    # Recessed under-nose swept rail-guard / obstacle deflector beam (well behind nose tip!)
    add_box(bm, 0.0, -10.35, 0.46, 1.88, 0.14, 0.34, mi["underbody"])
    for side in (-1.0, 1.0):
        add_box(bm, side * 0.76, -10.48, 0.27, 0.34, 0.10, 0.20, mi["bogie"])


# ---------------------------------------------------------------------------
# Side Doors (4 pairs of WHITE flush double plug doors) & Panoramic Windows
# ---------------------------------------------------------------------------
def add_side_doors_and_windows(bm, is_cab: bool, mi: dict):
    """
    Authentic C851E (CCL) side layout:
      - 4 pairs of flush WHITE double sliding plug doors per side (contrasting crisply
        against the continuous glossy black window ribbon AND vibrant orange lower band!)
      - Tall rounded-corner dual door windows with thin dark rubber frames
      - Subtle red-orange lower safety accent strip & brushed silver floor sill plate
      - Wide panoramic rounded-corner tinted saloon windows inside black ribbon
      - Tiny glowing door-status LED indicator bars above each doorway
    """
    if is_cab:
        door_centers = [-6.45, -1.35, 3.75, 8.70]
        body_y0, body_y1 = CAB_NOSE_JOIN, CAB_REAR_BULK
    else:
        door_centers = [-7.80, -2.60, 2.60, 7.80]
        body_y0, body_y1 = MID_FRONT_BULK, MID_REAR_BULK

    door_w = 1.56       # total double sliding plug door width (2 x 0.78 m leaves)
    half_dw = door_w * 0.5
    gap_mid = 0.018     # center rubber meeting seal width

    for side in (-1.0, 1.0):
        # Continuous subtle metallic cantrail rain drip molding above doors/windows
        add_curved_side_panel(
            bm, side, body_y0 + 0.08, body_y1 - 0.08, 2.715, 2.748,
            offset=0.012, depth=0.012, mat_idx=mi["chrome"], nz=1,
        )
        # Subtle platform-gap filler black rubber lip along very bottom edge of side skirt
        add_curved_side_panel(
            bm, side, body_y0 + 0.12, body_y1 - 0.12, 0.815, 0.855,
            offset=0.010, depth=0.010, mat_idx=mi["seam"], nz=1,
        )

        # 4 pairs of authentic WHITE exterior plug sliding doors
        for yc in door_centers:
            # Dark recessed perimeter door pocket frame shadow
            add_curved_side_panel(
                bm, side, yc - half_dw - 0.022, yc + half_dw + 0.022, 0.935, 2.695,
                offset=0.006, depth=0.008, mat_idx=mi["seam"], nz=6, corner_r=0.04,
            )
            # Left & right flush pearl-white door leaves (full height interrupting black & orange!)
            for leaf_s in (-1.0, 1.0):
                if leaf_s < 0:
                    ly0, ly1 = yc - half_dw, yc - gap_mid * 0.5
                else:
                    ly0, ly1 = yc + gap_mid * 0.5, yc + half_dw
                add_curved_side_panel(
                    bm, side, ly0, ly1, 0.955, 2.675,
                    offset=0.012, depth=0.010, mat_idx=mi["door_white"],
                    side_mat_idx=mi["seam"], nz=6, corner_r=0.025,
                )
                # Subtle vibrant CCL orange kickband strip right near bottom of white door leaf
                add_curved_side_panel(
                    bm, side, ly0 + 0.018, ly1 - 0.018, 0.995, 1.085,
                    offset=0.0145, depth=0.004, mat_idx=mi["ccl_orange"], nz=1,
                )
                # Subtle thin red-orange waist safety indicator stripe (matches beltline height!)
                add_curved_side_panel(
                    bm, side, ly0 + 0.018, ly1 - 0.018, 1.425, 1.460,
                    offset=0.0145, depth=0.004, mat_idx=mi["ccl_accent"], nz=1,
                )
                # Tall rounded-corner door window: thin black rubber bezel + tinted glass
                wy0, wy1 = ly0 + 0.105, ly1 - 0.105
                add_curved_side_panel(
                    bm, side, wy0 - 0.024, wy1 + 0.024, 1.715, 2.555,
                    offset=0.0155, depth=0.005, mat_idx=mi["obsidian"], nz=2, corner_r=0.095,
                )
                add_curved_side_panel(
                    bm, side, wy0, wy1, 1.740, 2.530,
                    offset=0.0180, depth=0.004, mat_idx=mi["side_glass"],
                    side_mat_idx=mi["seam"], nz=2, corner_r=0.080,
                )

            # Brushed aluminum threshold step sill at doorway base
            add_curved_side_panel(
                bm, side, yc - half_dw - 0.01, yc + half_dw + 0.01, 0.915, 0.955,
                offset=0.015, depth=0.012, mat_idx=mi["chrome"], nz=1,
            )
            # Compact glowing door-status LED indicator right above doorway on white cantrail
            add_curved_side_panel(
                bm, side, yc - 0.11, yc + 0.11, 2.755, 2.798,
                offset=0.015, depth=0.009, mat_idx=mi["obsidian"], nz=1,
            )
            add_curved_side_panel(
                bm, side, yc - 0.085, yc + 0.085, 2.764, 2.789,
                offset=0.018, depth=0.005, mat_idx=mi["door_led"], nz=1,
            )

        # Panoramic rounded-corner tinted saloon windows between doorways (twin/split mullions)
        bays = []
        # Leading bay
        if is_cab:
            bays.append((CAB_NOSE_JOIN + 0.16, door_centers[0] - half_dw - 0.18, 1))
        else:
            bays.append((MID_FRONT_BULK + 0.24, door_centers[0] - half_dw - 0.20, 1))
        # 3 wide central passenger bays (split into sleek twin-pane panoramic glass!)
        for k in range(len(door_centers) - 1):
            bays.append((door_centers[k] + half_dw + 0.20, door_centers[k + 1] - half_dw - 0.20, 2))
        # Trailing end bay
        bays.append((door_centers[-1] + half_dw + 0.20, body_y1 - 0.24, 1))

        for by0, by1, panes in bays:
            span = by1 - by0
            if span < 0.45:
                continue
            if panes == 1:
                add_curved_side_panel(
                    bm, side, by0, by1, 1.720, 2.570,
                    offset=0.009, depth=0.007, mat_idx=mi["side_glass"],
                    side_mat_idx=mi["seam"], nz=2, corner_r=0.085,
                )
            else:
                # Single continuous sleek dark-tinted panoramic window opening divided by
                # a crisp slim vertical satin-obsidian transom mullion
                mull = 0.045
                ym = 0.5 * (by0 + by1)
                add_curved_side_panel(
                    bm, side, by0, ym - mull, 1.720, 2.570,
                    offset=0.009, depth=0.007, mat_idx=mi["side_glass"],
                    side_mat_idx=mi["seam"], nz=2, corner_r=0.080,
                )
                add_curved_side_panel(
                    bm, side, ym + mull, by1, 1.720, 2.570,
                    offset=0.009, depth=0.007, mat_idx=mi["side_glass"],
                    side_mat_idx=mi["seam"], nz=2, corner_r=0.080,
                )

        # Subtle SMRT/LTA side carbody logo plaque on lower mid-body center bay (both sides symmetric!)
        mid_bay_y = 0.5 * (door_centers[1] + door_centers[2])
        add_curved_side_panel(
            bm, side, mid_bay_y - 0.34, mid_bay_y + 0.34, 1.488, 1.582,
            offset=0.007, depth=0.004, mat_idx=mi["ccl_accent"], nz=1,
        )
        add_curved_side_panel(
            bm, side, mid_bay_y - 0.18, mid_bay_y + 0.18, 1.505, 1.565,
            offset=0.009, depth=0.003, mat_idx=mi["chrome"], nz=1,
        )


# ---------------------------------------------------------------------------
# Authentic Metropolis Roof Layout (NO PANTOGRAPH — 3rd-rail CCL!)
# Side roof fairing skirts + twin streamlined HVAC shrouds + louvers + antennas
# ---------------------------------------------------------------------------
def add_streamlined_hvac_pod(bm, cy: float, length: float, mi: dict):
    """Sculpted aerodynamic Alstom Metropolis roof HVAC shroud peaking at exact Z = 3.700 m."""
    hl = length * 0.5
    taper = 0.58  # sloped aerodynamic front/rear nose ramps
    y_st = [cy - hl, cy - hl + taper, cy + hl - taper, cy + hl]
    z_base = 3.315
    z_top = ROOF_MAX_Z  # exact 3.700 m crown!

    # 8-point smooth rounded arched pod cross-section (symmetric L <-> R)
    def pod_ring(y_val, end_factor: float):
        # end_factor = 0 at main body, 1 at tapered leading/trailing edge
        hw = 0.94 - 0.16 * end_factor
        zt = z_top - 0.19 * end_factor
        zh = z_base + (zt - z_base) * 0.66
        pts = [
            (-hw, z_base),
            (-hw * 0.96, zh),
            (-hw * 0.72, zt - 0.028),
            (0.0, zt),
            (hw * 0.72, zt - 0.028),
            (hw * 0.96, zh),
            (hw, z_base),
        ]
        return [bm.verts.new((px, y_val, pz)) for px, pz in pts]

    rings = [
        pod_ring(y_st[0], 1.0),
        pod_ring(y_st[1], 0.0),
        pod_ring(y_st[2], 0.0),
        pod_ring(y_st[3], 1.0),
    ]
    n_p = len(rings[0])
    for ri in range(3):
        r0, r1 = rings[ri], rings[ri + 1]
        for i in range(n_p - 1):
            safe_face(bm, (r0[i], r0[i + 1], r1[i + 1], r1[i]), mi["hvac"], smooth=True)
    safe_face(bm, list(reversed(rings[0])), mi["hvac"], smooth=False)
    safe_face(bm, rings[-1], mi["hvac"], smooth=False)

    # Dark recessed side louvered intake bays (left & right symmetric!)
    louver_len = length - 2.0 * taper - 0.36
    for side in (-1.0, 1.0):
        add_box(bm, side * 0.925, cy, 3.475, 0.045, louver_len, 0.155, mi["grille"])
        # Horizontal metallic louver vane slats
        for z_slat in (3.425, 3.475, 3.525):
            add_box(bm, side * 0.948, cy, z_slat, 0.018, louver_len - 0.08, 0.014, mi["hvac"])

    # Twin recessed circular/rectangular condenser exhaust fan grilles flush along top crown
    for dy in (-length * 0.20, length * 0.20):
        add_box(bm, 0.0, cy + dy, z_top - 0.014, 0.92, 0.96, 0.024, mi["grille"])
        # Subtle cross-bar fan guard ribs
        add_box(bm, 0.0, cy + dy, z_top - 0.004, 0.88, 0.045, 0.010, mi["hvac"])
        add_box(bm, 0.0, cy + dy, z_top - 0.004, 0.045, 0.92, 0.010, mi["hvac"])


def add_roof_equipment(bm, is_cab: bool, mi: dict):
    """
    Authentic C851E CCL roof (NO pantograph — 750 V DC third-rail powered!):
      - Swept white/silver side aerodynamic roof fairing skirts (valances) along cantrails
      - Dark recessed central roof equipment well tray
      - Twin streamlined rounded HVAC shrouds (Z = 3.700 m) with dark louvered bays
      - Longitudinal aluminum HV/aux conduit ducts & roof hatch inspection plates
      - Low-profile Urbalis 300 CBTC radio antennas & condition-monitoring sensor pod (Z <= 3.69 m)
    """
    y0 = -7.95 if is_cab else MID_FRONT_BULK + 0.55
    y1 = CAB_REAR_BULK - 0.45 if is_cab else MID_REAR_BULK - 0.55
    ym = 0.5 * (y0 + y1)
    span = y1 - y0

    # Sleek tapered longitudinal side roof fairing skirts (Alstom Metropolis crown fairing!)
    for side in (-1.0, 1.0):
        taper_f = 1.25 if is_cab else 0.48
        taper_r = 0.48
        ys = [y0, y0 + taper_f, y1 - taper_r, y1]
        rings = []
        for idx, yy in enumerate(ys):
            end = 1.0 if idx in (0, 3) else 0.0
            zt = 3.535 - 0.255 * end
            x_out_b = side * 1.155
            x_out_t = side * (1.035 - 0.04 * end)
            x_in_t = side * (0.955 - 0.02 * end)
            x_in_b = side * 0.965
            pts = [
                (x_out_b, 3.195),
                (x_out_t, zt),
                (x_in_t, zt),
                (x_in_b, 3.270),
            ]
            if side < 0:
                pts = list(reversed(pts))
            rings.append([bm.verts.new((px, yy, pz)) for px, pz in pts])
        for ri in range(3):
            r0, r1 = rings[ri], rings[ri + 1]
            for i in range(4):
                ni = (i + 1) % 4
                safe_face(bm, (r0[i], r0[ni], r1[ni], r1[i]), mi["body_white"], smooth=(i == 0))
        safe_face(bm, list(reversed(rings[0])), mi["body_white"])
        safe_face(bm, rings[-1], mi["body_white"])

    # Dark recessed central equipment well runner tray
    add_box(bm, 0.0, ym, 3.395, 1.72, span - 1.10, 0.08, mi["roof_well"])

    # Twin streamlined Metropolis HVAC shrouds (exact Z = 3.700 m crown!)
    hvac_ys = (-3.25, 4.95) if is_cab else (-4.75, 4.75)
    for hy in hvac_ys:
        add_streamlined_hvac_pod(bm, hy, 4.85, mi)

    # Central low-profile inter-HVAC ducting & braking resistor fairing grille
    mid_hvac_y = 0.5 * (hvac_ys[0] + hvac_ys[1])
    add_box(bm, 0.0, mid_hvac_y, 3.495, 1.18, 2.15, 0.14, mi["hvac"])
    add_box(bm, 0.0, mid_hvac_y, 3.568, 0.92, 1.72, 0.022, mi["grille"])

    # Twin longitudinal brushed-metal cable conduit ducts flanking centerline
    for side in (-1.0, 1.0):
        add_box(bm, side * 0.62, ym, 3.455, 0.09, span - 1.6, 0.045, mi["chrome"])

    # Sleek low-profile tapered Urbalis 300 CBTC shark-fin radio antennas (Z <= 3.58 m!)
    ant_ys = (-8.25, -7.25, 9.65) if is_cab else (-9.20, 0.0, 9.20)
    for ay in ant_ys:
        add_box(bm, 0.0, ay, 3.445, 0.18, 0.34, 0.030, mi["obsidian"])
        # Swept aerodynamic shark-fin wedge prism
        hw, zb, zt = 0.022, 3.458, 3.568
        fb = [
            bm.verts.new((-hw, ay - 0.13, zb)),
            bm.verts.new((hw, ay - 0.13, zb)),
            bm.verts.new((hw, ay + 0.12, zb)),
            bm.verts.new((-hw, ay + 0.12, zb)),
            bm.verts.new((-hw * 0.55, ay + 0.01, zt)),
            bm.verts.new((hw * 0.55, ay + 0.01, zt)),
            bm.verts.new((hw * 0.55, ay + 0.10, zt)),
            bm.verts.new((-hw * 0.55, ay + 0.10, zt)),
        ]
        for q in ((4, 5, 6, 7), (0, 1, 5, 4), (2, 3, 7, 6), (0, 4, 7, 3), (1, 2, 6, 5)):
            safe_face(bm, [fb[k] for k in q], mi["hvac"])

    # Subtle cab roof condition-monitoring dome fairing just behind curved brow
    if is_cab:
        add_box(bm, 0.0, -7.78, 3.465, 0.64, 0.56, 0.075, mi["hvac"])


# ---------------------------------------------------------------------------
# Bogies, 8 Beveled Steel Wheels (1,435 mm gauge), 3rd-Rail Collector Shoes
# & Underbody Equipment Boxes
# ---------------------------------------------------------------------------
def add_bogie(bm, cy: float, mi: dict):
    """
    Twin-axle Alstom Metropolis bogie:
      - 4 machined beveled steel wheels (8 per car!), 1,435 mm standard gauge,
        wheel tread bottom at EXACT Z = 0.000 m!
      - H-frame sidebeams, axleboxes, primary coil springs, secondary air-spring bolsters
      - Subtle authentic CCL 750 V DC third-rail collector shoegear brackets on outer sideframes!
    """
    r_tread = 0.420      # 840 mm nominal MRT wheel diameter -> bottom at Z = 0.000!
    r_flange = 0.448     # inner safety flange lip (lifted slightly above z=0? Wait: keep min Z >= 0.000!)
    # Shift wheel center to r_tread so tread sits at Z = 0.000, and cap flange cleanly at r_tread + 0.018
    # Actually, to ensure strict bounding box Z min == 0.000 m, set wheel center z_ax = 0.420 and
    # use subtle inner flange bevel radius 0.420 with stepped tread profile (outer chamfer 0.406, tread 0.420)!
    z_ax = r_tread
    axle_offsets = (-1.15, 1.15)  # 2.30 m bogie wheelbase

    for dy in axle_offsets:
        ay = cy + dy
        # Solid steel axle shaft connecting left & right wheels
        add_cylinder_x(bm, -0.84, 0.84, ay, z_ax, 0.082, 0.082, 8, mi["bogie"], cap0=False, cap1=False)
        # Traction motor casing & gearbox tucked alongside axle
        add_cylinder_x(bm, -0.44, 0.44, ay - 0.22 * math.copysign(1.0, dy), z_ax + 0.03, 0.17, 0.17, 8, mi["underbody"])

        for side in (-1.0, 1.0):
            # 1,435 mm standard gauge: inner flange face at +-0.7175 m, tread centered at +-0.765 m
            x_fl_in = side * 0.708
            x_fl_out = side * 0.730
            x_tr_out = side * 0.822
            x_rim_out = side * 0.838
            if side > 0:
                add_cylinder_x(bm, x_fl_in, x_fl_out, ay, z_ax, r_tread, r_tread, 12, mi["wheel"], cap0=True, cap1=False)
                add_cylinder_x(bm, x_fl_out, x_tr_out, ay, z_ax, r_tread - 0.006, r_tread - 0.012, 12, mi["wheel"], cap0=False, cap1=False)
                add_cylinder_x(bm, x_tr_out, x_rim_out, ay, z_ax, r_tread - 0.012, r_tread - 0.032, 12, mi["wheel"], cap0=False, cap1=True)
                add_cylinder_x(bm, x_rim_out, x_rim_out + 0.03, ay, z_ax, 0.19, 0.15, 8, mi["bogie"], cap0=False, cap1=True)
            else:
                add_cylinder_x(bm, x_fl_out, x_fl_in, ay, z_ax, r_tread, r_tread, 12, mi["wheel"], cap0=False, cap1=True)
                add_cylinder_x(bm, x_tr_out, x_fl_out, ay, z_ax, r_tread - 0.012, r_tread - 0.006, 12, mi["wheel"], cap0=False, cap1=False)
                add_cylinder_x(bm, x_rim_out, x_tr_out, ay, z_ax, r_tread - 0.032, r_tread - 0.012, 12, mi["wheel"], cap0=True, cap1=False)
                add_cylinder_x(bm, x_rim_out - 0.03, x_rim_out, ay, z_ax, 0.15, 0.19, 8, mi["bogie"], cap0=True, cap1=False)

            # Axlebox housing + twin primary coil spring caps
            add_box(bm, side * 1.00, ay, z_ax + 0.02, 0.24, 0.34, 0.28, mi["bogie"])
            add_cylinder_z(bm, side * 1.01, ay, z_ax + 0.14, z_ax + 0.29, 0.095, 0.095, 6, mi["underbody"])

    # Bogie longitudinal H-frame sidebeams, cross transoms & secondary air-spring bellows
    for side in (-1.0, 1.0):
        add_box(bm, side * 1.04, cy, 0.56, 0.17, 2.92, 0.20, mi["bogie"])
        add_box(bm, side * 1.04, cy, 0.44, 0.15, 1.32, 0.16, mi["bogie"])
        add_cylinder_z(bm, side * 0.98, cy, 0.54, 0.78, 0.25, 0.27, 8, mi["gang_out"])
        add_cylinder_y(bm, side * 1.15, cy - 0.42, cy + 0.42, 0.52, 0.035, 0.035, 6, mi["chrome"])

        # Authentic CCL 750 V DC Third-Rail Current Collector Shoegear (subtle bogie side mount!)
        # Insulated fiberglass horizontal beam spanning axleboxes
        add_box(bm, side * 1.18, cy, 0.34, 0.075, 1.48, 0.095, mi["underbody"])
        # Central bright safety-amber insulated paddle bracket & bottom-contact collector shoe
        add_box(bm, side * 1.29, cy, 0.32, 0.22, 0.46, 0.065, mi["shoe_ins"])
        add_box(bm, side * 1.38, cy, 0.26, 0.12, 0.38, 0.048, mi["chrome"])

    # Central bogie bolster & twin cross-transom beams
    add_box(bm, 0.0, cy, 0.62, 1.98, 0.48, 0.22, mi["bogie"])
    for dy in (-0.65, 0.65):
        add_box(bm, 0.0, cy + dy, 0.54, 1.92, 0.18, 0.16, mi["bogie"])


def add_bogies_and_underbody(bm, is_cab: bool, mi: dict):
    """Add twin bogies (8 wheels total + 3rd-rail shoes) & recessed underbody equipment racks."""
    bogie_ys = (-6.85, 7.65) if is_cab else (-7.20, 7.20)
    for by in bogie_ys:
        add_bogie(bm, by, mi)

    # Recessed underframe equipment modules cleanly centered between bogies (Z = 0.28..0.78 m)
    y_eq_mid = 0.5 * (bogie_ys[0] + bogie_ys[1])
    # Solid dark underframe spine sill preventing see-through daylight gaps
    add_box(bm, 0.0, y_eq_mid, 0.66, 2.38, 10.6, 0.24, mi["underbody"])

    # Equipment cabinets: VVVF propulsion inverters, auxiliary converter, battery chest, filters
    eq_boxes = [
        (-3.65, 2.40, 2.46, 0.44, mi["skirt"]),      # VVVF inverter bay 1
        (-0.85, 2.25, 2.42, 0.42, mi["underbody"]),  # line reactor / filter box
        (1.85, 2.35, 2.46, 0.44, mi["skirt"]),       # auxiliary static converter / VVVF bay 2
        (4.15, 1.55, 2.32, 0.40, mi["underbody"]),   # battery box & relay rack
    ]
    for dy, length, width, height, midx in eq_boxes:
        ey = y_eq_mid + dy
        cz = 0.78 - height * 0.5
        add_box(bm, 0.0, ey, cz, width, length, height, midx)
        # Side ventilation cooling louvers / access latches for close-up realism
        for side in (-1.0, 1.0):
            add_box(bm, side * (width * 0.5 + 0.012), ey, cz, 0.022, length * 0.72, height * 0.54, mi["grille"])

    # Twin cylindrical compressed-air brake reservoirs tucked along mid-underframe
    for side in (-1.0, 1.0):
        add_cylinder_y(bm, side * 0.88, y_eq_mid - 1.55, y_eq_mid - 0.15, 0.36, 0.15, 0.15, 10, mi["bogie"])

    # Compact rear-end auxiliary cabinet behind rear bogie
    rear_y = 10.15 if is_cab else 9.75
    add_box(bm, 0.0, rear_y, 0.58, 2.15, 1.35, 0.38, mi["underbody"])
    if not is_cab:
        add_box(bm, 0.0, -9.75, 0.58, 2.15, 1.35, 0.38, mi["underbody"])


# ---------------------------------------------------------------------------
# Arched Multi-Pleat Rubber Accordion Gangway Bellows
# ---------------------------------------------------------------------------
def add_pleated_gangway(bm, y_bulk: float, direction: float, mi: dict):
    """
    Build a detailed arched 6-pleat rubber accordion gangway bellows extending from
    y_bulk to y_bulk + direction * GANGWAY_LEN (exact car endpoint for +0.06 m seal overlap!).
    """
    n_pleats = 6
    y_end = y_bulk + direction * GANGWAY_LEN
    n_steps = n_pleats * 2  # alternating outer crest / inner trough

    def gang_arch_loop(y_val, expand: float):
        hw = 1.08 + expand
        z_bot = 0.88 - expand * 0.35
        z_sh = 2.48
        z_top = 3.01 + expand * 0.75
        pts = [
            (-hw, z_bot),
            (hw, z_bot),
            (hw, z_sh),
            (hw * 0.94, z_sh + (z_top - z_sh) * 0.42),
            (hw * 0.76, z_sh + (z_top - z_sh) * 0.78),
            (hw * 0.44, z_top - 0.03),
            (0.0, z_top),
            (-hw * 0.44, z_top - 0.03),
            (-hw * 0.76, z_sh + (z_top - z_sh) * 0.78),
            (-hw * 0.94, z_sh + (z_top - z_sh) * 0.42),
            (-hw, z_sh),
        ]
        return [bm.verts.new((px, y_val, pz)) for px, pz in pts]

    # Subtle steel adapter bulkhead frame collar mounted flush at car end
    r_col0 = gang_arch_loop(y_bulk - direction * 0.015, 0.065)
    r_col1 = gang_arch_loop(y_bulk + direction * 0.035, 0.055)
    np_g = len(r_col0)
    for i in range(np_g):
        ni = (i + 1) % np_g
        quad = (r_col0[i], r_col0[ni], r_col1[ni], r_col1[i]) if direction > 0 else (r_col0[ni], r_col0[i], r_col1[i], r_col1[ni])
        safe_face(bm, quad, mi["skirt"], smooth=False)

    # 7 crisp accordion bellows ribs finishing on an exact flat seal flange at y_end!
    rings = []
    y_start = y_bulk + direction * 0.030
    y_flange = y_end - direction * 0.020
    for s in range(n_steps + 1):
        t = s / n_steps
        yy = y_start + (y_flange - y_start) * t
        exp = 0.038 if (s % 2 == 0) else -0.042
        rings.append(gang_arch_loop(yy, exp))
    # Final coupling seal flange right at exact y_end (+-11.855 cab / +-11.430 mid)
    rings.append(gang_arch_loop(y_end, 0.045))

    for ri in range(len(rings) - 1):
        r0, r1 = rings[ri], rings[ri + 1]
        m_rib = mi["gang_out"] if (ri % 2 == 0 or ri == len(rings) - 2) else mi["gang_in"]
        for i in range(np_g):
            ni = (i + 1) % np_g
            quad = (r0[i], r0[ni], r1[ni], r1[i]) if direction > 0 else (r0[ni], r0[i], r1[i], r1[ni])
            safe_face(bm, quad, m_rib, smooth=False)

    # Cap dark recessed end face so uncoupled preview has zero hollow hole
    end_cap = rings[-1] if direction > 0 else list(reversed(rings[-1]))
    safe_face(bm, end_cap, mi["gang_in"], smooth=False)

    # Semi-permanent inter-car coupler bar stub below gangway floor
    add_cylinder_y(bm, 0.0, min(y_bulk, y_end), max(y_bulk, y_end), 0.61, 0.068, 0.068, 8, mi["bogie"])


# ---------------------------------------------------------------------------
# Assemble, Calibrate, Export Binary glTF 2.0 (.glb, Z-up, uncompressed)
# ---------------------------------------------------------------------------
def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def build_and_export_car(is_cab: bool, out_path: str):
    clear_scene()
    mat_bank = create_materials()
    mat_keys = list(mat_bank.keys())
    mi = {k: idx for idx, k in enumerate(mat_keys)}

    name = "C851E_CCL_Cab_v4" if is_cab else "C851E_CCL_Mid_v4"
    mesh = bpy.data.meshes.new(name + "_Mesh")
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    for k in mat_keys:
        obj.data.materials.append(mat_bank[k])

    bm = bmesh.new()
    build_body_shell(bm, is_cab, mi)
    add_side_doors_and_windows(bm, is_cab, mi)
    add_roof_equipment(bm, is_cab, mi)
    add_bogies_and_underbody(bm, is_cab, mi)
    if is_cab:
        add_c851e_front_details(bm, mi)
        add_pleated_gangway(bm, CAB_REAR_BULK, +1.0, mi)
    else:
        add_pleated_gangway(bm, MID_FRONT_BULK, -1.0, mi)
        add_pleated_gangway(bm, MID_REAR_BULK, +1.0, mi)

    # Exact tiny precision alignment so bounds hit mandatory spec to sub-millimeter accuracy
    ys = [v.co.y for v in bm.verts]
    zs = [v.co.z for v in bm.verts]
    min_y, max_y = min(ys), max(ys)
    min_z, max_z = min(zs), max(zs)
    cy = 0.5 * (min_y + max_y)
    target_len = CAB_LEN if is_cab else MID_LEN
    sy = target_len / (max_y - min_y)
    sz = ROOF_MAX_Z / (max_z - min_z)
    for v in bm.verts:
        v.co.y = (v.co.y - cy) * sy
        v.co.z = (v.co.z - min_z) * sz

    # Clean duplicate vertices along exact seams & enforce consistent outward face normals
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0005)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    bm.to_mesh(mesh)
    bm.free()
    mesh.update()

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    # Crisp EdgeSplit at 42 deg so smooth curved Metropolis roofs & bulbous nose stay silky
    # while window bezels, doors, louvers, skirts & wheels hold sharp specular creases!
    mod = obj.modifiers.new(name="EdgeSplit", type="EDGE_SPLIT")
    mod.split_angle = math.radians(42.0)
    mod.use_edge_angle = True

    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        use_selection=True,
        export_yup=False,
        export_apply=True,
        export_materials="EXPORT",
        export_normals=True,
    )

    deps = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(deps).to_mesh()
    tri_count = sum(max(1, len(p.vertices) - 2) for p in ev.polygons)
    xs = [v.co.x for v in ev.vertices]
    ys = [v.co.y for v in ev.vertices]
    zs = [v.co.z for v in ev.vertices]
    obj.evaluated_get(deps).to_mesh_clear()

    size_kb = os.path.getsize(out_path) / 1024.0
    fname = os.path.basename(out_path)
    print(
        f"EXPORTED {fname:28s} | {tri_count:5d} tris | {size_kb:6.1f} KB | "
        f"X[{min(xs):+.3f}..{max(xs):+.3f}] ({max(xs)-min(xs):.3f}m) "
        f"Y[{min(ys):+.3f}..{max(ys):+.3f}] ({max(ys)-min(ys):.3f}m) "
        f"Z[{min(zs):+.3f}..{max(zs):+.3f}] ({max(zs)-min(zs):.3f}m)"
    )
    return tri_count, size_kb, (min(xs), max(xs), min(ys), max(ys), min(zs), max(zs))


# ---------------------------------------------------------------------------
# Blender Cycles Studio Preview Renderer (re-imports exported Z-up .glb!)
# ---------------------------------------------------------------------------
def import_zup_glb(path: str, y_offset: float):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    imported = [o for o in bpy.data.objects if o not in before]
    # glTF importer assumes Y-up; apply rotation_euler=(-pi/2, 0, 0) on roots to restore Z-up!
    roots = [o for o in imported if o.parent is None]
    for r in roots:
        r.rotation_mode = "XYZ"
        r.rotation_euler = (-math.pi * 0.5, 0.0, 0.0)
        r.location = (0.0, y_offset, 0.0)
    bpy.context.view_layer.update()
    return imported


def add_studio_track_and_floor():
    # Crisp clean light-grey studio floor plinth
    bpy.ops.mesh.primitive_plane_add(size=180.0, location=(0.0, 10.0, -0.08))
    floor = bpy.context.active_object
    fmat = make_pbr_mat("StudioFloor", (0.58, 0.61, 0.65), rough=0.62, metal=0.02, emit_scale=0.0)
    floor.data.materials.append(fmat)

    # Subtle concrete viaduct ballast deck + twin steel running rails at 1,435 mm gauge + 3rd rail!
    mesh = bpy.data.meshes.new("Track_Mesh")
    obj = bpy.data.objects.new("Track", mesh)
    bpy.context.collection.objects.link(obj)
    m_slab = make_pbr_mat("TrackSlab", (0.36, 0.38, 0.41), rough=0.82, metal=0.02, emit_scale=0.0)
    m_rail = make_pbr_mat("TrackRail", (0.48, 0.51, 0.55), rough=0.28, metal=0.72, emit_scale=0.0)
    m_3rd = make_pbr_mat("Track3rd", (0.76, 0.42, 0.05), rough=0.45, metal=0.10, emit_scale=0.0)
    obj.data.materials.append(m_slab)
    obj.data.materials.append(m_rail)
    obj.data.materials.append(m_3rd)

    bm = bmesh.new()
    add_box(bm, 0.0, 12.0, -0.055, 4.60, 76.0, 0.05, 0)
    for side in (-1.0, 1.0):
        add_box(bm, side * 0.765, 12.0, -0.015, 0.070, 76.0, 0.032, 1)
    # Third-rail conductor cover rail along +X side to showcase CCL 3rd-rail pickup!
    add_box(bm, 1.46, 12.0, 0.14, 0.16, 76.0, 0.14, 2)
    bm.to_mesh(mesh)
    bm.free()


def aim_camera(cam, loc, target, lens=44.0):
    cam.location = Vector(loc)
    direction = Vector(target) - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = lens
    cam.data.clip_end = 500.0


def setup_studio_lighting():
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 40
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    scene.view_settings.exposure = 0.0

    # Clean bright daylight sky world
    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    sky = nt.nodes.new("ShaderNodeTexSky")
    sky.sky_type = "PREETHAM"
    sky.sun_direction = Vector((0.55, -0.62, 0.56)).normalized()
    sky.turbidity = 2.6
    bg.inputs["Strength"].default_value = 0.85
    nt.links.new(sky.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])

    # Crisp key sun from front-right 3/4 daylight angle
    sun_d = bpy.data.lights.new("KeySun", type="SUN")
    sun_d.energy = 3.2
    sun_d.angle = math.radians(1.8)
    sun_d.color = (1.0, 0.97, 0.92)
    sun = bpy.data.objects.new("KeySun", sun_d)
    bpy.context.collection.objects.link(sun)
    sun.rotation_euler = Vector((-0.55, 0.62, -0.56)).to_track_quat("-Z", "Y").to_euler()

    # Soft cool fill area light on left front flank so shadows stay airy & readable
    fill_d = bpy.data.lights.new("FillArea", type="AREA")
    fill_d.energy = 1400.0
    fill_d.size = 14.0
    fill_d.color = (0.86, 0.92, 1.0)
    fill = bpy.data.objects.new("FillArea", fill_d)
    bpy.context.collection.objects.link(fill)
    fill.location = Vector((-12.0, -14.0, 9.0))
    fill.rotation_euler = (Vector((0.0, 0.0, 1.8)) - fill.location).to_track_quat("-Z", "Y").to_euler()

    # Soft rim backlight to pick out the rounded Metropolis roof & white fairing curves
    rim_d = bpy.data.lights.new("RimArea", type="AREA")
    rim_d.energy = 1200.0
    rim_d.size = 16.0
    rim_d.color = (1.0, 0.96, 0.90)
    rim = bpy.data.objects.new("RimArea", rim_d)
    bpy.context.collection.objects.link(rim)
    rim.location = Vector((-10.0, 26.0, 11.0))
    rim.rotation_euler = (Vector((0.0, 4.0, 2.2)) - rim.location).to_track_quat("-Z", "Y").to_euler()


def render_previews():
    if not RENDER_PATH and not CHECK_PATH:
        return
    clear_scene()
    setup_studio_lighting()
    add_studio_track_and_floor()

    # Couple cab (Y=0) + mid (Y=23.225 -> exact +0.060 m gangway seal overlap!)
    import_zup_glb(CAB_PATH, 0.0)
    import_zup_glb(MID_PATH, 23.225)

    cam_d = bpy.data.cameras.new("StudioCam")
    cam = bpy.data.objects.new("StudioCam", cam_d)
    bpy.context.collection.objects.link(cam)
    bpy.context.scene.camera = cam

    if RENDER_PATH:
        os.makedirs(os.path.dirname(os.path.abspath(RENDER_PATH)), exist_ok=True)
        # Hero crisp 3/4 front-side close-up showcasing bulbous Metropolis nose, CCL orange livery,
        # 4 white double doors, roof twin HVAC shrouds (NO pantograph!), bogies & coupled mid car!
        aim_camera(cam, loc=(11.8, -21.2, 4.25), target=(-0.2, 1.8, 1.75), lens=38.0)
        bpy.context.scene.render.filepath = RENDER_PATH
        bpy.ops.render.render(write_still=True)
        print(f"RENDERED hero preview -> {RENDER_PATH}")

    if CHECK_PATH:
        os.makedirs(os.path.dirname(os.path.abspath(CHECK_PATH)), exist_ok=True)
        bpy.context.scene.render.resolution_x = 960
        bpy.context.scene.render.resolution_y = 540
        bpy.context.scene.cycles.samples = 24
        # Opposite-side front close-up to inspect nose face detail & exact L/R symmetry!
        aim_camera(cam, loc=(-4.6, -18.2, 2.55), target=(0.0, -9.8, 1.78), lens=48.0)
        bpy.context.scene.render.filepath = CHECK_PATH
        bpy.ops.render.render(write_still=True)
        print(f"RENDERED symmetry/front check -> {CHECK_PATH}")


def main():
    print("=== Building Alstom Metropolis C851E (Circle Line / CCL) v4 ===")
    build_and_export_car(True, CAB_PATH)
    build_and_export_car(False, MID_PATH)
    render_previews()
    print("=== Done ===")


if __name__ == "__main__":
    main()
