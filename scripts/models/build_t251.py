r"""
Kawasaki Heavy Industries & CRRC Qingdao Sifang T251 / CT251 (Thomson-East Coast Line)
Authentic 1:1 3D binary glTF 2.0 (.glb) procedural generator for Blender 5.3.

Outputs (uncompressed glTF 2.0, Z-up right-handed, export_yup=False):
  - public/models/mrt-t251-cab-v4.glb  (23.71 m length, 3.20 m width, 3.68 m height)
  - public/models/mrt-t251-mid-v4.glb  (22.86 m length, 3.20 m width, 3.68 m height)

Usage:
  "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python scripts/models/build_t251.py

Optional Cycles studio preview render:
  "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python scripts/models/build_t251.py -- --render "<out_png>"

Authentic T251 / CT251 exterior features (verified against Mandai Depot & Katong Park photos):
  - 5 pairs of exterior double sliding plug doors per side (Singapore's first 5-door MRT car)
    with crisp dark rubber outer pocket seals, central parting seal, top sliding rail, paired
    rounded-corner tinted door glass, continuous waist livery stripes, and overhead amber
    door-closing indicator lights.
  - Unmistakable Kawasaki-CRRC T251 sleek rounded aerodynamic cab nose:
    * Crisp white curved upper forehead brow & sweeping side cheek wings framing a glossy
      satin-obsidian hexagonal / V-tapering central front shield down to the coupler recess.
    * 3-pane front windscreen inside the black shield: central framed emergency detrainment door
      with recessed gasket crease + wide rounded-corner center pane + flanking trapezoidal corner
      panes, small amber LED run-number display above starboard (-X) pane, smooth parked wipers,
      upper brow hatch recess, and miniature centered silver-white LTA badge plaque.
    * Iconic TEL sweeping twin stripes — rich burnt-sienna / khaki-brown upper band (#9E5E30) +
      slim golden-yellow lower stripe (#EFC236) separated from the continuous black window belt
      by a crisp white waist gap — curving continuously around both white rounded nose cheeks
      directly into the slanted cat-eye LED headlight + ruby-red taillight clusters.
    * Recessed lower-cheek vent pockets, miniature Scharfenberg automatic coupler with side
      electrical jumper boxes, and under-cab obstacle deflector / cowcatcher.
  - Brushed-aluminum / light-silver smooth barrel-arch roof with twin low-profile chamfered
    off-white HVAC pods featuring recessed dark louvered grilles, cantrail drip moldings,
    longitudinal roof duct ribs, and compact CBTC radio sharkfin antennas / sensor dome.
  - Twin Kawasaki bolsterless bogies (8 beveled steel wheels at 1,435 mm standard gauge, tread
    at Z = 0.000 m), 750V DC third-rail collector shoe beams, louvered VVVF/APU/compressor
    underbody equipment boxes, and arched 5-pleat rubber accordion inter-car gangways.
"""

import math
import os
import sys
import bmesh
import bpy
import mathutils
from mathutils import Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
OUT_DIR = os.path.join(REPO_ROOT, "public", "models")
os.makedirs(OUT_DIR, exist_ok=True)

# ---------------------------------------------------------------------------
# Exact 1:1 Target Dimensions (meters, Z-up right-handed)
# ---------------------------------------------------------------------------
CAB_LEN = 23.71              # 23.65 m nominal + 0.06 m gangway seal overlap
MID_LEN = 22.86              # 22.80 m nominal + 0.06 m gangway seal overlap
CAB_HALF_L = CAB_LEN * 0.5   # 11.855 m
MID_HALF_L = MID_LEN * 0.5   # 11.430 m
HALF_W = 1.600               # exact 3.200 m carbody width (relief max +-1.622 m)
TARGET_H = 3.680             # exact wheel tread (0.000 m) to HVAC crown (3.680 m)

WHEEL_R = 0.430              # 860 mm diameter forged steel wheel -> tread Z = 0.000
TRACK_HALF_GAUGE = 0.7175    # 1,435 mm standard gauge inner flange face
WHEEL_CENTER_X = 0.752       # tread center X

ROOF_CROWN_Z = 3.492
HVAC_TOP_Z = 3.680

# Livery Z bands (straight carbody side, meters above rail)
Z_YELLOW_BOT = 1.355
Z_YELLOW_TOP = 1.438         # 0.083 m golden-yellow lower accent stripe
Z_BROWN_TOP = 1.682          # 0.244 m burnt-sienna / khaki-brown primary TEL stripe
Z_WIN_BOT = 1.882            # 0.200 m crisp white waist gap between brown stripe & black band
Z_WIN_TOP = 2.995            # continuous satin-obsidian side window ribbon
Z_CANTRAIL_TOP = 3.165       # crisp white curved upper header frame above black ribbon

# Door dimensions (5 double sliding plug doors per side)
DOOR_TOTAL_W = 1.60          # twin exterior plug door leaves (real clear opening 1.45 m)
DOOR_BOT_Z = 0.800
DOOR_TOP_Z = 2.985

# Straight-body half cross-section (x >= 0), bottom center -> right side -> top center
HALF_PROFILE = [
    (0.000, 0.670, "underframe"),
    (1.260, 0.680, "underframe"),
    (1.425, 0.720, "underframe"),
    (1.505, 0.800, "body_white"),
    (1.564, 0.975, "body_white"),
    (1.594, 1.165, "body_white"),
    (1.600, Z_YELLOW_BOT, "body_white"),
    (1.600, Z_YELLOW_TOP, "stripe_yellow"),
    (1.600, Z_BROWN_TOP, "stripe_brown"),
    (1.596, Z_WIN_BOT, "body_white"),
    (1.576, 2.260, "black_mask"),
    (1.548, 2.640, "black_mask"),
    (1.514, Z_WIN_TOP, "black_mask"),
    (1.480, 3.085, "body_white"),
    (1.442, Z_CANTRAIL_TOP, "body_white"),
    (1.360, 3.248, "roof"),
    (1.210, 3.330, "roof"),
    (0.990, 3.400, "roof"),
    (0.710, 3.450, "roof"),
    (0.365, 3.481, "roof"),
    (0.000, ROOF_CROWN_Z, "roof"),
]


def side_x_at_z(z: float) -> float:
    """Linearly interpolate straight-body outer half-width X for any Z in [0.68, 3.492]."""
    pts = [(p[0], p[1]) for p in HALF_PROFILE[2:]]
    if z <= pts[0][1]:
        return pts[0][0]
    for i in range(len(pts) - 1):
        x0, z0 = pts[i]
        x1, z1 = pts[i + 1]
        if z0 <= z <= z1:
            t = (z - z0) / max(1e-6, z1 - z0)
            return x0 + (x1 - x0) * t
    return 0.0


def build_full_profile():
    """Mirror HALF_PROFILE symmetrically to a closed CCW loop in (X, Z)."""
    full = list(HALF_PROFILE)
    for x, z, band in reversed(HALF_PROFILE[1:-1]):
        full.append((-x, z, band))
    return full


# ---------------------------------------------------------------------------
# PBR Material Bank (tuned for Google Real 3D & MapLibre daylight — zero #000 voids)
# ---------------------------------------------------------------------------
def make_pbr_mat(
    name: str,
    rgb,
    rough=0.32,
    metal=0.06,
    emit_scale=0.16,
    emit_rgb=None,
    specular=0.55,
    coat=0.0,
):
    mat = bpy.data.materials.new(name=name)
    if not mat.node_tree:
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
                node.inputs["Specular IOR Level"].default_value = specular
            if coat > 0.0 and "Coat Weight" in node.inputs:
                node.inputs["Coat Weight"].default_value = coat
                node.inputs["Coat Roughness"].default_value = 0.07
            if "Emission Color" in node.inputs and "Emission Strength" in node.inputs:
                er = emit_rgb if emit_rgb is not None else rgb
                node.inputs["Emission Color"].default_value = (er[0], er[1], er[2], 1.0)
                node.inputs["Emission Strength"].default_value = emit_scale
    return mat


def create_materials():
    """Daylight-calibrated PBR materials authentic to Kawasaki-CRRC T251 (satin obsidian >= 0.048 linear)."""
    return {
        # Crisp pearl/satin white painted aluminum carbody
        "body_white": make_pbr_mat(
            "T251_BodyWhite", (0.855, 0.868, 0.885),
            rough=0.25, metal=0.05, emit_scale=0.17, specular=0.60, coat=0.28
        ),
        # Slightly cooler satin white on exterior sliding plug door leaves for subtle separation
        "door_white": make_pbr_mat(
            "T251_DoorWhite", (0.765, 0.785, 0.812),
            rough=0.28, metal=0.08, emit_scale=0.16, specular=0.56, coat=0.20
        ),
        # Brushed aluminum / light-silver curved barrel roof (contrasts cleanly with white body)
        "roof": make_pbr_mat(
            "T251_RoofSilver", (0.575, 0.600, 0.635),
            rough=0.35, metal=0.28, emit_scale=0.18, specular=0.56
        ),
        # Off-white / satin-silver roof HVAC shroud
        "hvac": make_pbr_mat(
            "T251_HvacShroud", (0.765, 0.782, 0.808),
            rough=0.30, metal=0.14, emit_scale=0.18
        ),
        # Brushed metallic trim / cantrail drip strips / HVAC louvers / yaw dampers
        "trim_silver": make_pbr_mat(
            "T251_TrimSilver", (0.560, 0.592, 0.635),
            rough=0.28, metal=0.45, emit_scale=0.17
        ),
        # Polished LTA badge emblem plate
        "badge_silver": make_pbr_mat(
            "T251_BadgeSilver", (0.875, 0.895, 0.925),
            rough=0.16, metal=0.68, emit_scale=0.24
        ),
        # Rich TEL Burnt Sienna / Khaki-Brown primary livery stripe (#9D5B25)
        "stripe_brown": make_pbr_mat(
            "T251_TelBrown", (0.342, 0.106, 0.022),
            rough=0.27, metal=0.04, emit_scale=0.20, coat=0.25
        ),
        # Vibrant TEL Golden-Yellow slim lower stripe (#F0BC22)
        "stripe_yellow": make_pbr_mat(
            "T251_TelYellow", (0.880, 0.540, 0.020),
            rough=0.27, metal=0.04, emit_scale=0.22, coat=0.22
        ),
        # Glossy satin obsidian front shield & continuous window band (>= 0.048 linear, rough 0.22, emit 0.14!)
        "black_mask": make_pbr_mat(
            "T251_SatinObsidian", (0.049, 0.052, 0.059),
            rough=0.22, metal=0.09, emit_scale=0.14, specular=0.66, coat=0.48
        ),
        # Satin-matte dark rubber door edge seals, emergency door gasket crease & wipers (>= 0.048 linear!)
        "rubber_seam": make_pbr_mat(
            "T251_RubberSeam", (0.048, 0.050, 0.056),
            rough=0.58, metal=0.04, emit_scale=0.14
        ),
        # Deep glossy sky-reflective front windscreen glass
        "windshield": make_pbr_mat(
            "T251_WindshieldGlass", (0.088, 0.198, 0.298),
            rough=0.07, metal=0.26, emit_scale=0.18, specular=0.76, coat=0.62
        ),
        # Deep glossy tinted passenger saloon & door glass
        "side_glass": make_pbr_mat(
            "T251_SideGlass", (0.108, 0.238, 0.348),
            rough=0.09, metal=0.24, emit_scale=0.20, specular=0.72, coat=0.52
        ),
        # Recessed dark HVAC fan grilles & front lower cheek vents
        "grille": make_pbr_mat(
            "T251_DarkGrille", (0.052, 0.056, 0.065),
            rough=0.56, metal=0.15, emit_scale=0.14
        ),
        # Underframe, chassis spine & cowcatcher
        "underframe": make_pbr_mat(
            "T251_Underframe", (0.068, 0.073, 0.084),
            rough=0.54, metal=0.15, emit_scale=0.15
        ),
        # Underbody VVVF / inverter cabinet dark slate-grey contrast
        "equip_box": make_pbr_mat(
            "T251_EquipBox", (0.105, 0.114, 0.130),
            rough=0.48, metal=0.20, emit_scale=0.16
        ),
        # Bogie truck frames & coupler shaft
        "bogie": make_pbr_mat(
            "T251_BogieSteel", (0.060, 0.066, 0.076),
            rough=0.56, metal=0.28, emit_scale=0.15
        ),
        # Forged steel wheel rims & Scharfenberg coupler head
        "wheel": make_pbr_mat(
            "T251_WheelSteel", (0.330, 0.358, 0.398),
            rough=0.30, metal=0.54, emit_scale=0.17
        ),
        # Coupler side electrical contact box yellow safety caution label
        "coupler_yellow": make_pbr_mat(
            "T251_CouplerAccent", (0.850, 0.620, 0.050),
            rough=0.36, metal=0.08, emit_scale=0.18
        ),
        # Pleated accordion gangway outer ridge & inner valley (both >= 0.048 linear!)
        "gang_out": make_pbr_mat(
            "T251_GangwayOuter", (0.074, 0.080, 0.091),
            rough=0.72, metal=0.03, emit_scale=0.15
        ),
        "gang_in": make_pbr_mat(
            "T251_GangwayInner", (0.049, 0.052, 0.060),
            rough=0.82, metal=0.02, emit_scale=0.14
        ),
        # Bright cool-white emissive LED headlights (~6000K, matching ref1 & ref2!)
        "headlight": make_pbr_mat(
            "T251_LedHeadlight", (0.94, 0.98, 1.00),
            rough=0.07, metal=0.02, emit_scale=3.4, emit_rgb=(0.90, 0.96, 1.00)
        ),
        # Dark satin-chrome headlight housing bezel
        "lamp_housing": make_pbr_mat(
            "T251_LampHousing", (0.11, 0.125, 0.15),
            rough=0.18, metal=0.48, emit_scale=0.16
        ),
        # Deep ruby-red glowing LED taillight accent bar inside cluster
        "taillight": make_pbr_mat(
            "T251_LedTaillight", (0.92, 0.025, 0.020),
            rough=0.12, metal=0.02, emit_scale=2.4, emit_rgb=(1.00, 0.045, 0.025)
        ),
        # Authentic small amber-orange LED train run-number matrix (starboard upper cab pane)
        "run_led": make_pbr_mat(
            "T251_RunNumberLed", (1.00, 0.52, 0.03),
            rough=0.16, metal=0.02, emit_scale=2.8, emit_rgb=(1.00, 0.50, 0.02)
        ),
        # Exterior overhead amber door-closing indicator light
        "door_led": make_pbr_mat(
            "T251_DoorStatusLed", (1.00, 0.48, 0.04),
            rough=0.18, metal=0.02, emit_scale=1.8, emit_rgb=(1.00, 0.46, 0.03)
        ),
    }


# ---------------------------------------------------------------------------
# Lean BMesh Geometry Helpers
# ---------------------------------------------------------------------------
def add_face_safe(bm, verts, mat_idx, smooth=False):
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


def add_box(bm, cx, cy, cz, sx, sy, sz, mat_idx, smooth=False, rot_euler=None):
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    local = [
        (-hx, -hy, -hz), (hx, -hy, -hz), (hx, hy, -hz), (-hx, hy, -hz),
        (-hx, -hy,  hz), (hx, -hy,  hz), (hx, hy,  hz), (-hx, hy,  hz),
    ]
    mat = mathutils.Euler(rot_euler, "XYZ").to_matrix() if rot_euler else None
    vs = []
    for p in local:
        v = Vector(p)
        if mat:
            v = mat @ v
        vs.append(bm.verts.new((v.x + cx, v.y + cy, v.z + cz)))
    for a, b, c, d in (
        (0, 3, 2, 1), (4, 5, 6, 7),
        (0, 1, 5, 4), (2, 3, 7, 6),
        (1, 2, 6, 5), (3, 0, 4, 7),
    ):
        add_face_safe(bm, (vs[a], vs[b], vs[c], vs[d]), mat_idx, smooth=smooth)


def add_beveled_box(bm, cx, cy, cz, sx, sy, sz, bevel, mat_idx, smooth=False, top_inset=0.0):
    """Sleek chamfered box for HVAC shrouds, equipment modules & coupler body."""
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    b = min(bevel, hx * 0.45, hy * 0.45, hz * 0.45)
    layers = [
        (-hz, hx - b * 0.4, hy - b * 0.4),
        (hz - b, hx - top_inset, hy - top_inset),
        (hz, hx - b - top_inset, hy - b - top_inset),
    ]
    rings = []
    for lz, rx, ry in layers:
        c = b * 0.65
        pts = [
            (rx - c, -ry), (rx, -ry + c), (rx, ry - c), (rx - c, ry),
            (-rx + c, ry), (-rx, ry - c), (-rx, -ry + c), (-rx + c, -ry),
        ]
        rings.append([bm.verts.new((cx + px, cy + py, cz + lz)) for px, py in pts])
    n = len(rings[0])
    for r in range(len(rings) - 1):
        for i in range(n):
            ni = (i + 1) % n
            add_face_safe(bm, (rings[r][i], rings[r][ni], rings[r + 1][ni], rings[r + 1][i]), mat_idx, smooth=smooth)
    add_face_safe(bm, list(reversed(rings[0])), mat_idx, smooth=False)
    add_face_safe(bm, rings[-1], mat_idx, smooth=False)


def add_cylinder_x(bm, cx, cy, cz, radius, length, segs, mat_idx, smooth=True, cap=True):
    hx = length * 0.5
    r0, r1 = [], []
    for i in range(segs):
        a = 2.0 * math.pi * i / segs
        dy = math.cos(a) * radius
        dz = math.sin(a) * radius
        r0.append(bm.verts.new((cx - hx, cy + dy, cz + dz)))
        r1.append(bm.verts.new((cx + hx, cy + dy, cz + dz)))
    for i in range(segs):
        ni = (i + 1) % segs
        add_face_safe(bm, (r0[i], r0[ni], r1[ni], r1[i]), mat_idx, smooth=smooth)
    if cap:
        add_face_safe(bm, list(reversed(r0)), mat_idx, smooth=False)
        add_face_safe(bm, r1, mat_idx, smooth=False)


def add_cylinder_y(bm, cx, cy, cz, radius, length, segs, mat_idx, smooth=True, cap=True):
    hy = length * 0.5
    r0, r1 = [], []
    for i in range(segs):
        a = 2.0 * math.pi * i / segs
        dx = math.cos(a) * radius
        dz = math.sin(a) * radius
        r0.append(bm.verts.new((cx + dx, cy - hy, cz + dz)))
        r1.append(bm.verts.new((cx + dx, cy + hy, cz + dz)))
    for i in range(segs):
        ni = (i + 1) % segs
        add_face_safe(bm, (r0[i], r1[i], r1[ni], r0[ni]), mat_idx, smooth=smooth)
    if cap:
        add_face_safe(bm, list(reversed(r0)), mat_idx, smooth=False)
        add_face_safe(bm, r1, mat_idx, smooth=False)


def add_rounded_side_panel(
    bm, side_sign, y0, y1, z0, z1, offset_x, mat_idx,
    corner_r=0.055, c_segs=1, extrude_rim=True, depth_back=0.009, slant_front_top=0.0
):
    """
    Lean rounded/chamfered-corner side panel hugging the curved carbody wall.
    slant_front_top shifts top-front corner (y0, z1) rearward (+Y) for raked cab side window!
    """
    if y1 <= y0 or z1 <= z0:
        return
    cr = min(corner_r, (y1 - y0) * 0.34, (z1 - z0) * 0.34)
    y0_t = y0 + slant_front_top
    if cr < 0.004 or c_segs == 0:
        ring_2d = [(y0, z0), (y1, z0), (y1, z1), (y0_t, z1)]
    else:
        corners = [
            (y0 + cr, z0 + cr, math.pi, 1.5 * math.pi),
            (y1 - cr, z0 + cr, 1.5 * math.pi, 2.0 * math.pi),
            (y1 - cr, z1 - cr, 0.0, 0.5 * math.pi),
            (y0_t + cr, z1 - cr, 0.5 * math.pi, math.pi),
        ]
        ring_2d = []
        for cy, cz, a0, a1 in corners:
            for k in range(c_segs + 1):
                a = a0 + (a1 - a0) * (k / c_segs)
                ring_2d.append((cy + cr * math.cos(a), cz + cr * math.sin(a)))

    front_vs = [bm.verts.new((side_sign * (side_x_at_z(pz) + offset_x), py, pz)) for py, pz in ring_2d]
    if side_sign > 0:
        add_face_safe(bm, front_vs, mat_idx, smooth=False)
    else:
        add_face_safe(bm, list(reversed(front_vs)), mat_idx, smooth=False)

    if extrude_rim:
        back_vs = [bm.verts.new((side_sign * (side_x_at_z(pz) + offset_x - depth_back), py, pz)) for py, pz in ring_2d]
        n = len(ring_2d)
        for i in range(n):
            ni = (i + 1) % n
            if side_sign > 0:
                add_face_safe(bm, (back_vs[i], back_vs[ni], front_vs[ni], front_vs[i]), mat_idx, smooth=False)
            else:
                add_face_safe(bm, (front_vs[i], front_vs[ni], back_vs[ni], back_vs[i]), mat_idx, smooth=False)


def add_side_quad_strip(
    bm, side_sign, y0, y1, z_list, offset_x, mat_idx,
    depth_back=0.015, side_walls=True, cap_bot=False, cap_top=False, smooth=False
):
    """Lean multi-band vertical quad strip hugging the curved side profile (skips hidden internal caps)."""
    f_l, f_r = [], []
    b_l, b_r = [], []
    need_back = side_walls or cap_bot or cap_top
    for pz in z_list:
        bx = side_x_at_z(pz)
        xf = side_sign * (bx + offset_x)
        f_l.append(bm.verts.new((xf, y0, pz)))
        f_r.append(bm.verts.new((xf, y1, pz)))
        if need_back:
            xb = side_sign * (bx + offset_x - depth_back)
            b_l.append(bm.verts.new((xb, y0, pz)))
            b_r.append(bm.verts.new((xb, y1, pz)))
    for i in range(len(z_list) - 1):
        if side_sign > 0:
            add_face_safe(bm, (f_l[i], f_r[i], f_r[i + 1], f_l[i + 1]), mat_idx, smooth=smooth)
            if side_walls:
                add_face_safe(bm, (b_l[i], f_l[i], f_l[i + 1], b_l[i + 1]), mat_idx, False)
                add_face_safe(bm, (f_r[i], b_r[i], b_r[i + 1], f_r[i + 1]), mat_idx, False)
        else:
            add_face_safe(bm, (f_r[i], f_l[i], f_l[i + 1], f_r[i + 1]), mat_idx, smooth=smooth)
            if side_walls:
                add_face_safe(bm, (f_l[i], b_l[i], b_l[i + 1], f_l[i + 1]), mat_idx, False)
                add_face_safe(bm, (b_r[i], f_r[i], f_r[i + 1], b_r[i + 1]), mat_idx, False)
    if cap_bot:
        if side_sign > 0:
            add_face_safe(bm, (b_l[0], b_r[0], f_r[0], f_l[0]), mat_idx, False)
        else:
            add_face_safe(bm, (b_r[0], b_l[0], f_l[0], f_r[0]), mat_idx, False)
    if cap_top:
        if side_sign > 0:
            add_face_safe(bm, (f_l[-1], f_r[-1], b_r[-1], b_l[-1]), mat_idx, False)
        else:
            add_face_safe(bm, (f_r[-1], f_l[-1], b_l[-1], b_r[-1]), mat_idx, False)


# ---------------------------------------------------------------------------
# Authentic Kawasaki-CRRC T251 Analytic Cab Nose Surface (-Y front)
# ---------------------------------------------------------------------------
Y_NOSE_JOIN = -9.980       # Where straight full-width body enters tapered cab nose
Y_NOSE_TIP = -11.735       # Forwardmost sculpted nose tip (coupler extends to -11.855)


def nose_rake_y(z: float) -> float:
    """
    Centerline Y(z) profile of the sculpted T251 front mask.
    Smooth forward bulge around waist/bumper (Z ~ 1.05..1.38), subtle under-chin tuck,
    and convex backward aerodynamic rake rolling smoothly up into the rounded roof brow.
    """
    if z < 0.62:
        t = (0.62 - z) / 0.20
        return Y_NOSE_TIP + 0.16 + 0.08 * t
    if z < 1.16:
        t = (1.16 - z) / (1.16 - 0.62)
        return Y_NOSE_TIP + 0.155 * (t ** 1.65)
    u = max(0.0, min(1.0, (z - 1.16) / (ROOF_CROWN_Z - 1.16)))
    return Y_NOSE_TIP + 0.44 * (u ** 1.38) + 0.48 * (max(0.0, (u - 0.70) / 0.30) ** 2.10)


def shield_half_x(z: float) -> float:
    """
    Signature T251 glossy-black central shield mask half-width |X(z)|!
    - Smooth rounded arch forehead peaking at Z = 3.215 (leaving crisp white arched brow above!)
    - Broad gently-tapered shield across the 3-pane front windscreen (Z = 1.92..2.72)
    - Iconic diagonal lower V-taper inward (Z = 1.92 -> 0.585) hugging the swept white cheek
      wings, slanted cat-eye LED headlight clusters, and central Scharfenberg coupler!
    """
    if z >= 3.215:
        return 0.0
    if z >= 2.72:
        t = (z - 2.72) / (3.215 - 2.72)
        return 1.210 * ((1.0 - (t ** 2.35)) ** 0.44)
    if z >= 1.92:
        t = (2.72 - z) / (2.72 - 1.92)
        return 1.210 + 0.048 * math.sin(t * math.pi * 0.65)
    t = max(0.0, min(1.0, (1.92 - z) / (1.92 - 0.56)))
    ease = (t ** 0.92) * (1.0 - 0.14 * (t ** 2.6)) / 0.86
    return 1.258 - (1.258 - 0.620) * min(1.0, ease)


def front_surface_pt(x: float, z: float, normal_offset: float = 0.0) -> Vector:
    """
    Evaluate exact 3D point on the sculpted convex T251 front mask & rounded white corner cheek.
    Uses smooth outward normal offset so all overlays hug the curved shell without clipping.
    """
    def raw_y(xx: float, zz: float) -> float:
        yc = nose_rake_y(zz)
        hw = max(0.18, side_x_at_z(min(zz, ROOF_CROWN_Z)) * 0.960)
        ax = min(abs(xx), hw)
        frac = ax / hw
        # Gentle smooth Kawasaki front bow, rolling progressively faster into the white corner cheek
        bow = 0.25 * (frac ** 2.02) + 0.44 * (max(0.0, (frac - 0.62) / 0.38) ** 2.15)
        return yc + bow

    y0 = raw_y(x, z)
    if abs(normal_offset) < 1e-7:
        return Vector((x, y0, z))

    eps = 0.012
    dydx = (raw_y(x + eps, z) - raw_y(x - eps, z)) / (2.0 * eps)
    dydz = (raw_y(x, z + eps) - raw_y(x, z - eps)) / (2.0 * eps)
    n = Vector((dydx, -1.0, dydz)).normalized()
    return Vector((x, y0, z)) + n * normal_offset


def nose_wrap_pt(side_sign: float, z: float, s_wrap: float) -> Vector:
    """Single shared analytic formula for the wraparound side-to-cheek loft (s_wrap in [0..1])."""
    z_clamped = min(z, ROOF_CROWN_Z)
    ease_w = 1.0 - 0.056 * (s_wrap ** 1.45)
    x_abs = side_x_at_z(z_clamped) * ease_w
    z_adj = z
    if z > Z_CANTRAIL_TOP:
        rn = (z - Z_CANTRAIL_TOP) / (ROOF_CROWN_Z - Z_CANTRAIL_TOP)
        z_adj = z - 0.130 * (s_wrap ** 1.65) * (rn ** 1.12)
    y_front = front_surface_pt(x_abs, min(z_adj, ROOF_CROWN_Z)).y
    arc_t = math.sin(s_wrap * math.pi * 0.5) ** 0.86
    y_cur = Y_NOSE_JOIN * (1.0 - arc_t) + y_front * arc_t
    return Vector((side_sign * x_abs, y_cur, z_adj))


def build_conformal_front_patch(bm, x_fn_left, x_fn_right, z_vals, nx, mat_idx, offset=0.010, back_offset=-0.006, smooth=True, rim=True):
    nz = len(z_vals)
    front_grid = []
    back_grid = []
    for z in z_vals:
        xl = x_fn_left(z)
        xr = x_fn_right(z)
        fg, bg = [], []
        for xi in range(nx + 1):
            x = xl + (xr - xl) * (xi / nx)
            fg.append(bm.verts.new(front_surface_pt(x, z, offset)))
            if rim:
                bg.append(bm.verts.new(front_surface_pt(x, z, back_offset)))
        front_grid.append(fg)
        if rim:
            back_grid.append(bg)

    for zi in range(nz - 1):
        for xi in range(nx):
            add_face_safe(
                bm,
                (front_grid[zi][xi], front_grid[zi][xi + 1], front_grid[zi + 1][xi + 1], front_grid[zi + 1][xi]),
                mat_idx,
                smooth=smooth,
            )
    if rim:
        for xi in range(nx):
            add_face_safe(bm, (back_grid[0][xi], back_grid[0][xi + 1], front_grid[0][xi + 1], front_grid[0][xi]), mat_idx, False)
            add_face_safe(bm, (front_grid[-1][xi], front_grid[-1][xi + 1], back_grid[-1][xi + 1], back_grid[-1][xi]), mat_idx, False)
        for zi in range(nz - 1):
            add_face_safe(bm, (back_grid[zi][0], front_grid[zi][0], front_grid[zi + 1][0], back_grid[zi + 1][0]), mat_idx, False)
            add_face_safe(bm, (front_grid[zi][-1], back_grid[zi][-1], back_grid[zi + 1][-1], front_grid[zi + 1][-1]), mat_idx, False)


def build_conformal_rounded_window(bm, x0, x1, z0, z1, mat_idx, offset=0.012, back_offset=-0.005, cr=0.062, taper_top_in=0.0, side_sign=0, rim=True):
    def row_bounds(z):
        v = max(0.0, min(1.0, (z - z0) / max(1e-6, z1 - z0)))
        a, b = x0, x1
        if side_sign > 0:
            b -= taper_top_in * (v ** 1.15)
        elif side_sign < 0:
            a += taper_top_in * (v ** 1.15)
        dz = min(z - z0, z1 - z)
        if dz < cr:
            inset = cr - math.sqrt(max(0.0, cr * cr - (cr - dz) ** 2))
            a += inset * 0.72
            b -= inset * 0.72
        return a, b

    z_fine = [
        z0,
        z0 + cr * 0.32,
        z0 + cr,
        z0 + (z1 - z0) * 0.50,
        z1 - cr,
        z1 - cr * 0.32,
        z1,
    ]
    build_conformal_front_patch(
        bm,
        lambda z: row_bounds(z)[0],
        lambda z: row_bounds(z)[1],
        z_fine,
        3,
        mat_idx,
        offset=offset,
        back_offset=back_offset,
        smooth=True,
        rim=rim,
    )


def band_mat_for_segment(za: float, zb: float) -> str:
    zm = 0.5 * (za + zb)
    if zm < 0.76:
        return "underframe"
    if zm < Z_YELLOW_BOT:
        return "body_white"
    if zm < Z_YELLOW_TOP:
        return "stripe_yellow"
    if zm < Z_BROWN_TOP:
        return "stripe_brown"
    if zm < Z_WIN_BOT:
        return "body_white"
    if zm < Z_WIN_TOP:
        return "black_mask"
    if zm < Z_CANTRAIL_TOP:
        return "body_white"
    return "roof"


# ---------------------------------------------------------------------------
# Sculpted T251 Cab Nose Shell + Front Shield + Continuous Cheek Swoop Stripes
# ---------------------------------------------------------------------------
def build_t251_cab_nose(bm, profile, mi):
    n_prof = len(profile)

    # 1. Seamless wraparound body-to-cheek loft (7 smooth stations)
    wrap_steps = 7
    rings = []
    for s in range(wrap_steps + 1):
        t = s / wrap_steps
        r_verts = []
        for px, pz, band in profile:
            sgn = 1.0 if px >= 0.0 else -1.0
            if abs(px) < 1e-6:
                z_adj = pz
                if pz > Z_CANTRAIL_TOP:
                    rn = (pz - Z_CANTRAIL_TOP) / (ROOF_CROWN_Z - Z_CANTRAIL_TOP)
                    z_adj = pz - 0.130 * (t ** 1.65) * (rn ** 1.12)
                y_front = front_surface_pt(0.0, min(z_adj, ROOF_CROWN_Z)).y
                arc_t = math.sin(t * math.pi * 0.5) ** 0.86
                y_cur = Y_NOSE_JOIN * (1.0 - arc_t) + y_front * arc_t
                p = Vector((0.0, y_cur, z_adj))
            else:
                p = nose_wrap_pt(sgn, pz, t)
                # Subtle graceful lower cheek valance dip toward the front corners (ref2.jpg!)
                if pz <= 0.80 and abs(px) > 0.55 and t > 0.35:
                    ft = (t - 0.35) / 0.65
                    outer_frac = min(1.0, (abs(px) - 0.55) / 0.90)
                    if pz < 0.75:
                        p.z -= 0.095 * ft * (1.0 - 0.45 * outer_frac)
            r_verts.append(bm.verts.new(p))
        rings.append(r_verts)

    for s in range(wrap_steps):
        r0 = rings[s]
        r1 = rings[s + 1]
        t_mid = (s + 0.5) / wrap_steps
        for i in range(n_prof):
            ni = (i + 1) % n_prof
            za, zb = profile[i][1], profile[ni][1]
            zm = 0.5 * (za + zb)
            if t_mid >= 0.32:
                if zm < 0.72:
                    mkey = "underframe"
                elif zm >= 3.245:
                    mkey = "roof"
                else:
                    mkey = "body_white"
            else:
                mkey = band_mat_for_segment(za, zb)
                # Keep upper A-pillar clean white ahead of the raked cab observation window (zero notch!)
                if mkey == "black_mask":
                    mkey = "body_white"
            add_face_safe(bm, (r1[i], r1[ni], r0[ni], r0[i]), mi[mkey], smooth=True)

    # 2. Edge-aligned curved front face matching rings[-1] outer width exactly (0.944 * side_x_at_z)
    z_rows = [
        0.585, 0.730, 0.895, 1.075, 1.255, 1.455, 1.675, 1.920,
        2.190, 2.460, 2.720, 2.905, 3.040, 3.130, 3.182, 3.215, 3.285, 3.362,
    ]
    face_rows = []
    for rz in z_rows:
        hw_outer = side_x_at_z(min(rz, ROOF_CROWN_Z)) * 0.944
        sx = min(shield_half_x(rz), max(0.0, hw_outer - 0.060))
        if rz >= 3.215:
            # Smoothly narrow upper brow columns inward so the black shield arch closes cleanly (no flare!)
            c_in = 0.24 if rz == 3.215 else (0.18 if rz < 3.32 else 0.14)
            mw = 0.5 * (hw_outer + c_in)
            xs = [
                -hw_outer, -mw, -c_in, -c_in * 0.48,
                0.0,
                c_in * 0.48, c_in, mw, hw_outer,
            ]
        else:
            mw = 0.5 * (hw_outer + sx)
            xs = [-hw_outer, -mw, -sx, -sx * 0.52, 0.0, sx * 0.52, sx, mw, hw_outer]
        row_vs = [bm.verts.new(front_surface_pt(xx, min(rz, ROOF_CROWN_Z), 0.0)) for xx in xs]
        face_rows.append((rz, row_vs))

    for ri in range(len(face_rows) - 1):
        z0, r0 = face_rows[ri]
        z1, r1 = face_rows[ri + 1]
        zm = 0.5 * (z0 + z1)
        for ci in range(8):
            is_center_shield = (ci in (2, 3, 4, 5)) and (zm < 3.215)
            if is_center_shield:
                mkey = "black_mask"
            elif zm >= 3.310:
                mkey = "roof"
            else:
                mkey = "body_white"
            add_face_safe(bm, (r0[ci], r0[ci + 1], r1[ci + 1], r1[ci]), mi[mkey], smooth=True)

    # Solid inner backing seal on rings[-1] + smooth side/top/bottom closeout collar (zero pinholes!)
    front_ring = rings[-1]
    half_n = len(HALF_PROFILE)
    for i in range(half_n - 1):
        r_lo = front_ring[i]
        r_hi = front_ring[i + 1]
        l_lo = front_ring[(n_prof - i) % n_prof]
        l_hi = front_ring[(n_prof - (i + 1)) % n_prof]
        zm = 0.5 * (HALF_PROFILE[i][1] + HALF_PROFILE[i + 1][1])
        mkey = "roof" if zm >= 3.245 else ("underframe" if zm < 0.72 else "body_white")
        add_face_safe(bm, (l_lo, r_lo, r_hi, l_hi), mi[mkey], smooth=True)

    # Bottom chin closeout plate back to chassis floor
    r_bot = face_rows[0][1]
    chin_back = [bm.verts.new((v.co.x * 0.94, -10.55, 0.665)) for v in r_bot]
    for ci in range(8):
        add_face_safe(bm, (chin_back[ci], chin_back[ci + 1], r_bot[ci + 1], r_bot[ci]), mi["underframe"], False)

    # Smooth side & top forehead collar blending face_rows seamlessly into rings[-1]
    for ri in range(len(face_rows) - 1):
        z0, r0 = face_rows[ri]
        z1, r1 = face_rows[ri + 1]
        zm = 0.5 * (z0 + z1)
        mkey = "roof" if zm >= 3.27 else "body_white"
        vr0_in = bm.verts.new((r0[8].co.x * 0.985, r0[8].co.y + 0.22, r0[8].co.z))
        vr1_in = bm.verts.new((r1[8].co.x * 0.985, r1[8].co.y + 0.22, r1[8].co.z))
        add_face_safe(bm, (r0[8], vr0_in, vr1_in, r1[8]), mi[mkey], smooth=True)

        vl0_in = bm.verts.new((r0[0].co.x * 0.985, r0[0].co.y + 0.22, r0[0].co.z))
        vl1_in = bm.verts.new((r1[0].co.x * 0.985, r1[0].co.y + 0.22, r1[0].co.z))
        add_face_safe(bm, (vl0_in, r0[0], r1[0], vl1_in), mi[mkey], smooth=True)

    r_top = face_rows[-1][1]
    top_back = [bm.verts.new((v.co.x, v.co.y + 0.30, min(ROOF_CROWN_Z, v.co.z + 0.055))) for v in r_top]
    for ci in range(8):
        add_face_safe(bm, (r_top[ci], r_top[ci + 1], top_back[ci + 1], top_back[ci]), mi["roof"], smooth=True)

    # -----------------------------------------------------------------------
    # 3. CONTINUOUS Seamless Sweeping TEL Nose Cheek Stripes (Zero Break!)
    #    Single unified curve sampled densely around the rounded white corner
    #    using nose_wrap_pt(s: 0.25 -> 1.00) bridged straight into front_surface_pt
    #    starting at the EXACT same endpoint (hw_outer = side_x * 0.944)!
    # -----------------------------------------------------------------------
    for side in (-1.0, 1.0):
        # First half: along wraparound cheek loft s_wrap from 0.18 -> 1.00 (7 stations)
        # Second half: across curved front cheek from |x| = hw_outer(z) -> headlight top edge (8 stations)
        f0, f1, f2 = [], [], []
        b0, b1, b2 = [], [], []

        def push_station(p0_base, p1_base, p2_base, n_out, out_d=0.015, in_d=-0.018):
            f0.append(bm.verts.new(p0_base + n_out * out_d))
            f1.append(bm.verts.new(p1_base + n_out * out_d))
            f2.append(bm.verts.new(p2_base + n_out * out_d))
            b0.append(bm.verts.new(p0_base + n_out * in_d))
            b1.append(bm.verts.new(p1_base + n_out * in_d))
            b2.append(bm.verts.new(p2_base + n_out * in_d))

        n_side = 7
        for k in range(n_side + 1):
            t = k / n_side
            sw = 0.18 + 0.82 * t
            # Gentle graceful hump crest right before turning the front cheek corner (matches ref2.jpg!)
            drop = 0.032 * (t ** 2.3) - 0.015 * math.sin(t * math.pi)
            zb0 = Z_YELLOW_BOT - drop
            zb1 = Z_YELLOW_TOP - drop
            zb2 = Z_BROWN_TOP - drop * 0.72
            p0 = nose_wrap_pt(side, zb0, sw)
            p1 = nose_wrap_pt(side, zb1, sw)
            p2 = nose_wrap_pt(side, zb2, sw)
            # True finite-difference outward normal along the corner curve
            p_prev = nose_wrap_pt(side, zb1, max(0.0, sw - 0.02))
            p_next = nose_wrap_pt(side, zb1, min(1.0, sw + 0.02))
            tang = (p_next - p_prev).normalized()
            # Outward horizontal normal perpendicular to forward tangent (and Z-up)
            n_out = Vector((-side * tang.y, side * tang.x, 0.0)).normalized()
            if n_out.x * side < 0.0:
                n_out = -n_out
            push_station(p0, p1, p2, n_out, out_d=0.014 + 0.004 * t, in_d=-0.022)

        # Smooth corner-apex intermediate station right on the cheek wrap -> front surface turn
        zb0_c = Z_YELLOW_BOT - 0.032
        zb1_c = Z_YELLOW_TOP - 0.032
        zb2_c = Z_BROWN_TOP - 0.023
        hw0 = side_x_at_z(zb0_c) * 0.944
        hw1 = side_x_at_z(zb1_c) * 0.944
        hw2 = side_x_at_z(zb2_c) * 0.944

        n_front = 7
        for k in range(1, n_front + 1):
            t = k / n_front
            te = t ** 0.92
            xb = hw0 * (1.0 - te) + 0.940 * te
            xm = hw1 * (1.0 - te) + 0.955 * te
            xt = hw2 * (1.0 - te) + 1.005 * te
            sweep = t ** 1.24
            zb0 = zb0_c * (1.0 - sweep) + 1.072 * sweep
            zb1 = zb1_c * (1.0 - sweep) + 1.132 * sweep
            zb2 = zb2_c * (1.0 - sweep) + 1.328 * sweep
            # Compute outward normal directly from front_surface_pt
            off = 0.015
            f0.append(bm.verts.new(front_surface_pt(side * xb, zb0, off)))
            f1.append(bm.verts.new(front_surface_pt(side * xm, zb1, off)))
            f2.append(bm.verts.new(front_surface_pt(side * xt, zb2, off)))
            b0.append(bm.verts.new(front_surface_pt(side * xb, zb0, -0.020)))
            b1.append(bm.verts.new(front_surface_pt(side * xm, zb1, -0.020)))
            b2.append(bm.verts.new(front_surface_pt(side * xt, zb2, -0.020)))

        total_segs = len(f0) - 1
        for k in range(total_segs):
            if side > 0:
                add_face_safe(bm, (f0[k + 1], f0[k], f1[k], f1[k + 1]), mi["stripe_yellow"], smooth=True)
                add_face_safe(bm, (f1[k + 1], f1[k], f2[k], f2[k + 1]), mi["stripe_brown"], smooth=True)
                add_face_safe(bm, (b0[k + 1], b0[k], f0[k], f0[k + 1]), mi["stripe_yellow"], False)
                add_face_safe(bm, (f2[k + 1], f2[k], b2[k], b2[k + 1]), mi["stripe_brown"], False)
            else:
                add_face_safe(bm, (f0[k], f0[k + 1], f1[k + 1], f1[k]), mi["stripe_yellow"], smooth=True)
                add_face_safe(bm, (f1[k], f1[k + 1], f2[k + 1], f2[k]), mi["stripe_brown"], smooth=True)
                add_face_safe(bm, (b0[k], b0[k + 1], f0[k + 1], f0[k]), mi["stripe_yellow"], False)
                add_face_safe(bm, (f2[k], f2[k + 1], b2[k + 1], b2[k]), mi["stripe_brown"], False)

    # -----------------------------------------------------------------------
    # 4. Authentic 3-Pane Front Windscreen + Central Emergency Detrainment Door
    # -----------------------------------------------------------------------
    ed_x = 0.615
    ed_w = 0.022
    ed_z_top = 3.030
    ed_z_bot = 0.905
    z_ed_rails = [ed_z_bot + (ed_z_top - ed_z_bot) * (k / 7.0) for k in range(8)]
    for sx_sign in (-1.0, 1.0):
        xc = sx_sign * ed_x
        build_conformal_front_patch(
            bm, lambda z, c=xc: c - ed_w * 0.5, lambda z, c=xc: c + ed_w * 0.5,
            z_ed_rails, 1, mi["rubber_seam"], offset=0.011, back_offset=-0.004, smooth=True, rim=True
        )
    build_conformal_front_patch(
        bm, lambda z: -ed_x - ed_w * 0.5, lambda z: ed_x + ed_w * 0.5,
        [ed_z_top - 0.012, ed_z_top + 0.012], 4, mi["rubber_seam"], offset=0.011, back_offset=-0.004, smooth=True, rim=True
    )
    build_conformal_front_patch(
        bm, lambda z: -ed_x - ed_w * 0.5, lambda z: ed_x + ed_w * 0.5,
        [ed_z_bot - 0.012, ed_z_bot + 0.012], 4, mi["rubber_seam"], offset=0.010, back_offset=-0.004, smooth=True, rim=True
    )

    # Small recessed top brow hatch plaque centered above emergency door (ref2.jpg!)
    build_conformal_front_patch(
        bm, lambda z: -0.22, lambda z: 0.22,
        [3.105, 3.178], 3, mi["rubber_seam"], offset=0.009, back_offset=-0.004, smooth=True, rim=True
    )
    build_conformal_front_patch(
        bm, lambda z: -0.19, lambda z: 0.19,
        [3.118, 3.165], 3, mi["black_mask"], offset=0.0125, back_offset=0.006, smooth=True, rim=False
    )

    # Center wide rounded-corner windscreen pane
    build_conformal_rounded_window(
        bm, -0.495, 0.495, 1.975, 2.865, mi["rubber_seam"],
        offset=0.010, back_offset=-0.004, cr=0.072, rim=True
    )
    build_conformal_rounded_window(
        bm, -0.460, 0.460, 2.010, 2.830, mi["windshield"],
        offset=0.016, back_offset=0.008, cr=0.058, rim=False
    )

    # Left (+X) & Right (-X) flanking vertical trapezoidal corner windscreen panes
    for side in (-1.0, 1.0):
        inner_x, outer_x = 0.725, 1.142
        x0, x1 = (inner_x, outer_x) if side > 0 else (-outer_x, -inner_x)
        gx0, gx1 = (inner_x + 0.030, outer_x - 0.030) if side > 0 else (-outer_x + 0.030, -inner_x - 0.030)
        build_conformal_rounded_window(
            bm, x0, x1, 2.005, 2.785, mi["rubber_seam"],
            offset=0.010, back_offset=-0.004, cr=0.052, taper_top_in=0.105, side_sign=int(side), rim=True
        )
        build_conformal_rounded_window(
            bm, gx0, gx1, 2.038, 2.752, mi["windshield"],
            offset=0.016, back_offset=0.008, cr=0.042, taper_top_in=0.098, side_sign=int(side), rim=False
        )

    # Authentic SMALL amber-orange LED Train Run-Number Display above starboard (-X) corner pane!
    build_conformal_front_patch(
        bm, lambda z: -1.035, lambda z: -0.745,
        [2.830, 2.948], 2, mi["rubber_seam"], offset=0.011, back_offset=-0.004, smooth=False, rim=True
    )
    build_conformal_front_patch(
        bm, lambda z: -1.005, lambda z: -0.775,
        [2.852, 2.926], 2, mi["run_led"], offset=0.016, back_offset=0.008, smooth=False, rim=False
    )

    # SMOOTH continuous curved windshield wiper blade on center pane (ZERO staircase!)
    n_w = 5
    wb_bot, wb_top, wb_back_b, wb_back_t = [], [], [], []
    for k in range(n_w + 1):
        u = k / n_w
        wx = -0.35 + 0.64 * u
        wz = 2.085 + 0.042 * u
        wb_bot.append(bm.verts.new(front_surface_pt(wx, wz - 0.010, 0.027)))
        wb_top.append(bm.verts.new(front_surface_pt(wx, wz + 0.010, 0.027)))
        wb_back_b.append(bm.verts.new(front_surface_pt(wx, wz - 0.010, 0.016)))
        wb_back_t.append(bm.verts.new(front_surface_pt(wx, wz + 0.010, 0.016)))
    for k in range(n_w):
        add_face_safe(bm, (wb_bot[k], wb_bot[k + 1], wb_top[k + 1], wb_top[k]), mi["rubber_seam"], smooth=True)
        add_face_safe(bm, (wb_back_b[k], wb_back_b[k + 1], wb_bot[k + 1], wb_bot[k]), mi["rubber_seam"], False)
        add_face_safe(bm, (wb_top[k], wb_top[k + 1], wb_back_t[k + 1], wb_back_t[k]), mi["rubber_seam"], False)
    pv = front_surface_pt(0.28, 2.015, 0.024)
    add_box(bm, pv.x, pv.y, pv.z, 0.026, 0.020, 0.165, mi["rubber_seam"])
    # Secondary smooth diagonal wiper parked on starboard (-X) pane (seen in ref2.jpg!)
    pw = front_surface_pt(-0.955, 2.065, 0.023)
    add_box(bm, pw.x, pw.y, pw.z, 0.018, 0.016, 0.24, mi["rubber_seam"], rot_euler=(0.24, 0.36, 0.0))

    # Crisp miniature centered silver-white LTA badge plaque on the black front door
    build_conformal_front_patch(
        bm, lambda z: -0.175, lambda z: 0.175,
        [1.462, 1.548], 2, mi["rubber_seam"], offset=0.010, back_offset=-0.004, smooth=False, rim=True
    )
    build_conformal_front_patch(
        bm, lambda z: -0.152, lambda z: 0.152,
        [1.476, 1.534], 2, mi["badge_silver"], offset=0.015, back_offset=0.008, smooth=False, rim=False
    )
    build_conformal_front_patch(
        bm, lambda z: -0.132, lambda z: -0.055,
        [1.498, 1.512], 1, mi["stripe_brown"], offset=0.0175, back_offset=0.012, smooth=False, rim=False
    )

    # -----------------------------------------------------------------------
    # 5. Iconic Slanted Angled LED Headlight + Ruby-Red Taillight Clusters
    # -----------------------------------------------------------------------
    for side in (-1.0, 1.0):
        def lamp_bounds(z, inset_in=0.0, inset_out=0.0):
            sx_edge = shield_half_x(z)
            t = max(0.0, min(1.0, (z - 0.975) / (1.308 - 0.975)))
            inner = sx_edge - 0.032 + inset_in
            width = 0.262 * (0.72 + 0.34 * math.sin(t * math.pi))
            outer = sx_edge + width - inset_out
            return (inner, outer) if side > 0 else (-outer, -inner)

        z_bez = [0.975, 1.022, 1.095, 1.168, 1.242, 1.285, 1.308]
        build_conformal_front_patch(
            bm, lambda z: lamp_bounds(z)[0], lambda z: lamp_bounds(z)[1],
            z_bez, 2, mi["lamp_housing"], offset=0.015, back_offset=-0.012, smooth=True, rim=True
        )
        # Upper-outer cool-white LED projector
        build_conformal_front_patch(
            bm, lambda z: lamp_bounds(z, 0.034, 0.054)[0], lambda z: lamp_bounds(z, 0.034, 0.054)[1],
            [1.148, 1.210, 1.272], 2, mi["headlight"], offset=0.022, back_offset=0.012, smooth=True, rim=False
        )
        # Lower-inner cool-white LED projector
        build_conformal_front_patch(
            bm, lambda z: lamp_bounds(z, 0.034, 0.054)[0], lambda z: lamp_bounds(z, 0.034, 0.054)[1],
            [1.012, 1.072, 1.126], 2, mi["headlight"], offset=0.022, back_offset=0.012, smooth=True, rim=False
        )
        # Crisp slim ruby-red LED taillight blade along outer diagonal flank of housing
        def tail_bounds(z):
            a, b = lamp_bounds(z, 0.016, 0.016)
            return (b - 0.032, b) if side > 0 else (a, a + 0.032)

        build_conformal_front_patch(
            bm, lambda z: tail_bounds(z)[0], lambda z: tail_bounds(z)[1],
            [1.032, 1.142, 1.258], 1, mi["taillight"], offset=0.023, back_offset=0.012, smooth=False, rim=False
        )

    # -----------------------------------------------------------------------
    # 6. Lower White Cheek Recessed Vent / Anti-Climber Step Cutouts (ref2.jpg!)
    # -----------------------------------------------------------------------
    for side in (-1.0, 1.0):
        x0, x1 = (0.81, 1.21) if side > 0 else (-1.21, -0.81)
        build_conformal_front_patch(
            bm, lambda z, a=x0: a, lambda z, b=x1: b,
            [0.642, 0.758], 2, mi["grille"], offset=0.009, back_offset=-0.010, smooth=False, rim=True
        )
        build_conformal_front_patch(
            bm, lambda z, a=x0 + 0.02: a, lambda z, b=x1 - 0.02: b,
            [0.692, 0.708], 2, mi["underframe"], offset=0.013, back_offset=0.006, smooth=False, rim=False
        )

    # -----------------------------------------------------------------------
    # 7. Miniature Scharfenberg Automatic Coupler + Obstacle Deflector (Cowcatcher)
    # -----------------------------------------------------------------------
    add_box(bm, 0.0, -11.42, 0.675, 1.18, 0.44, 0.30, mi["underframe"])
    add_box(bm, 0.0, -11.58, 0.675, 0.28, 0.38, 0.22, mi["bogie"])
    add_beveled_box(bm, 0.0, -11.745, 0.680, 0.44, 0.18, 0.24, 0.022, mi["wheel"])
    add_cylinder_y(bm, -0.095, -11.835, 0.680, 0.052, 0.040, 10, mi["bogie"], smooth=True)
    add_cylinder_y(bm, +0.095, -11.820, 0.680, 0.062, 0.046, 10, mi["grille"], smooth=True)
    for side in (-1.0, 1.0):
        add_box(bm, side * 0.295, -11.735, 0.680, 0.125, 0.175, 0.225, mi["trim_silver"])
        add_box(bm, side * 0.295, -11.824, 0.680, 0.088, 0.010, 0.155, mi["coupler_yellow"])
        add_box(bm, side * 0.295, -11.830, 0.680, 0.054, 0.006, 0.062, mi["underframe"])

    # Lower obstacle deflector / cowcatcher tucked neatly behind coupler
    add_box(bm, 0.0, -11.24, 0.365, 2.26, 0.16, 0.30, mi["underframe"])
    for side in (-1.0, 1.0):
        add_box(bm, side * 0.66, -11.18, 0.295, 0.96, 0.10, 0.22, mi["bogie"], rot_euler=(0.0, 0.0, side * 0.24))
        add_box(bm, side * WHEEL_CENTER_X, -11.08, 0.185, 0.18, 0.08, 0.14, mi["trim_silver"])


# ---------------------------------------------------------------------------
# Iconic 5 Pairs of Double Sliding Plug Doors + Compact Saloon Windows
# ---------------------------------------------------------------------------
def add_doors_and_windows(bm, is_cab: bool, mi):
    """
    Lean, hyper-authentic 5-door-per-side T251 side architecture (identical on -X and +X):
      - 5 double exterior sliding plug doors per side with crisp vertical dark rubber outer pocket
        seals, central parting seal, top sliding rail, bottom threshold bar, twin tall rounded-corner
        tinted door glass panes, uninterrupted burnt-sienna + yellow waist stripes, slightly stepped
        satin door-white lower leaves, and glowing overhead amber door-closing lights!
      - 4 inter-door tinted saloon windows + compact rear quarter window + raked cab side window!
    """
    if is_cab:
        door_centers = [-8.14, -3.78, 0.58, 4.94, 9.30]
        rear_body_end = CAB_HALF_L - 0.390
    else:
        door_centers = [-8.92, -4.46, 0.00, 4.46, 8.92]
        front_body_end = -(MID_HALF_L - 0.390)
        rear_body_end = MID_HALF_L - 0.390

    half_d = DOOR_TOTAL_W * 0.5
    z_door_lower = [DOOR_BOT_Z, 1.050, Z_YELLOW_BOT]
    z_door_black = [Z_WIN_BOT, 2.450, DOOR_TOP_Z]
    z_seal = [DOOR_BOT_Z - 0.010, Z_YELLOW_BOT, Z_WIN_BOT, DOOR_TOP_Z + 0.010]

    for side in (-1.0, 1.0):
        for dc in door_centers:
            y_l = dc - half_d
            y_r = dc + half_d
            gap_c = 0.014

            # Paired exterior plug door leaves proud by +0.014 m (no hidden internal side-caps!)
            for ly0, ly1 in ((y_l + 0.020, dc - gap_c), (dc + gap_c, y_r - 0.020)):
                add_side_quad_strip(bm, side, ly0, ly1, z_door_lower, 0.013, mi["door_white"], side_walls=False)
                add_side_quad_strip(bm, side, ly0, ly1, [Z_YELLOW_BOT, Z_YELLOW_TOP], 0.0135, mi["stripe_yellow"], side_walls=False)
                add_side_quad_strip(bm, side, ly0, ly1, [Z_YELLOW_TOP, Z_BROWN_TOP], 0.0135, mi["stripe_brown"], side_walls=False)
                add_side_quad_strip(bm, side, ly0, ly1, [Z_BROWN_TOP, Z_WIN_BOT], 0.013, mi["door_white"], side_walls=False)
                add_side_quad_strip(bm, side, ly0, ly1, z_door_black, 0.013, mi["black_mask"], side_walls=False)

            # Prominent dark rubber vertical outer pocket seals & central parting seal
            add_side_quad_strip(bm, side, y_l - 0.014, y_l + 0.024, z_seal, 0.0175, mi["rubber_seam"], side_walls=True)
            add_side_quad_strip(bm, side, y_r - 0.024, y_r + 0.014, z_seal, 0.0175, mi["rubber_seam"], side_walls=True)
            add_side_quad_strip(bm, side, dc - 0.017, dc + 0.017, z_seal, 0.0165, mi["rubber_seam"], side_walls=False)

            # Bottom threshold sill bar & top exterior plug-door slide rail
            add_side_quad_strip(bm, side, y_l - 0.014, y_r + 0.014, [DOOR_BOT_Z - 0.022, DOOR_BOT_Z + 0.008], 0.016, mi["rubber_seam"], side_walls=False, cap_bot=True)
            add_side_quad_strip(bm, side, y_l - 0.30, y_r + 0.30, [DOOR_TOP_Z - 0.004, DOOR_TOP_Z + 0.032], 0.017, mi["rubber_seam"], side_walls=False, cap_top=True)

            # Paired tall vertical rounded-corner door glass panes (clean c_segs=1 bevels)
            for gy0, gy1 in ((dc - 0.67, dc - 0.12), (dc + 0.12, dc + 0.67)):
                add_rounded_side_panel(bm, side, gy0 - 0.022, gy1 + 0.022, 1.945, 2.895, 0.0165, mi["rubber_seam"], corner_r=0.062, c_segs=1, extrude_rim=False)
                add_rounded_side_panel(bm, side, gy0, gy1, 1.970, 2.870, 0.0205, mi["side_glass"], corner_r=0.050, c_segs=1, extrude_rim=True, depth_back=0.006)

            # Exterior overhead amber door-closing indicator light on white cantrail header
            add_rounded_side_panel(bm, side, dc - 0.135, dc + 0.135, 3.042, 3.106, 0.012, mi["rubber_seam"], corner_r=0.014, c_segs=0, extrude_rim=True, depth_back=0.010)
            add_rounded_side_panel(bm, side, dc - 0.105, dc + 0.105, 3.054, 3.094, 0.017, mi["door_led"], corner_r=0.0, c_segs=0, extrude_rim=False)

        # 4 compact inter-door saloon tinted windows (5-door rhythm)
        for i in range(len(door_centers) - 1):
            wy0 = door_centers[i] + half_d + 0.36
            wy1 = door_centers[i + 1] - half_d - 0.36
            add_rounded_side_panel(bm, side, wy0 - 0.026, wy1 + 0.026, 1.936, 2.884, 0.008, mi["rubber_seam"], corner_r=0.070, c_segs=1, extrude_rim=False)
            add_rounded_side_panel(bm, side, wy0, wy1, 1.962, 2.858, 0.013, mi["side_glass"], corner_r=0.056, c_segs=1, extrude_rim=True, depth_back=0.007)

        # Rear compact quarter window
        rw0 = door_centers[-1] + half_d + 0.24
        rw1 = rear_body_end - 0.28
        if rw1 - rw0 > 0.35:
            add_rounded_side_panel(bm, side, rw0 - 0.022, rw1 + 0.022, 1.945, 2.875, 0.008, mi["rubber_seam"], corner_r=0.056, c_segs=1, extrude_rim=False)
            add_rounded_side_panel(bm, side, rw0, rw1, 1.970, 2.850, 0.013, mi["side_glass"], corner_r=0.045, c_segs=1, extrude_rim=True, depth_back=0.007)

        # Front end window (quarter window on mid; subtly raked cab observation window on cab!)
        if not is_cab:
            fw0 = front_body_end + 0.28
            fw1 = door_centers[0] - half_d - 0.24
            if fw1 - fw0 > 0.35:
                add_rounded_side_panel(bm, side, fw0 - 0.022, fw1 + 0.022, 1.945, 2.875, 0.008, mi["rubber_seam"], corner_r=0.056, c_segs=1, extrude_rim=False)
                add_rounded_side_panel(bm, side, fw0, fw1, 1.970, 2.850, 0.013, mi["side_glass"], corner_r=0.045, c_segs=1, extrude_rim=True, depth_back=0.007)
        else:
            # Smoothly slanted black ribbon surround for the raked cab side window (zero stair-step!)
            cw0 = -9.94
            cw1 = door_centers[0] - half_d - 0.24
            # Keep slanted surround within the straight side (-10.02 .. -9.08) + tucked back rim for flush zero-gap transition
            add_rounded_side_panel(bm, side, cw0 - 0.10, cw1 + 0.12, Z_WIN_BOT, Z_WIN_TOP, 0.005, mi["black_mask"], corner_r=0.0, c_segs=0, extrude_rim=True, depth_back=0.014, slant_front_top=0.145)
            add_rounded_side_panel(bm, side, cw0 - 0.018, cw1 + 0.022, 1.955, 2.875, 0.009, mi["rubber_seam"], corner_r=0.050, c_segs=1, extrude_rim=False, slant_front_top=0.135)
            add_rounded_side_panel(bm, side, cw0 + 0.006, cw1, 1.982, 2.848, 0.014, mi["side_glass"], corner_r=0.040, c_segs=1, extrude_rim=True, depth_back=0.007, slant_front_top=0.130)

        # Clean lower body sill accent bar
        y_sill_0 = -9.94 if is_cab else front_body_end + 0.06
        y_sill_1 = rear_body_end - 0.06
        add_side_quad_strip(bm, side, y_sill_0, y_sill_1, [0.715, 0.765], 0.006, mi["underframe"], side_walls=False)


# ---------------------------------------------------------------------------
# Brushed-Aluminum Roof, Twin Low-Profile Chamfered HVAC Pods & CBTC Antennas
# ---------------------------------------------------------------------------
def add_roof_equipment(bm, is_cab: bool, mi):
    y_start = -9.85 if is_cab else -(MID_HALF_L - 0.45)
    y_end = (CAB_HALF_L - 0.45) if is_cab else (MID_HALF_L - 0.45)
    span_len = y_end - y_start
    span_cy = 0.5 * (y_start + y_end)

    for side in (-1.0, 1.0):
        add_box(bm, side * 1.438, span_cy, 3.182, 0.036, span_len, 0.030, mi["trim_silver"])
        add_box(bm, side * 0.945, span_cy, 3.418, 0.055, span_len - 0.60, 0.024, mi["trim_silver"])

    # Two sleek low-profile chamfered roof HVAC pods (exact crown Z = 3.680 m!)
    hvac_centers = [-5.75, 5.20] if is_cab else [-5.45, 5.45]
    hvac_len, hvac_w = 3.88, 1.72
    hvac_bot = 3.425
    hvac_h = HVAC_TOP_Z - hvac_bot
    hvac_cz = hvac_bot + hvac_h * 0.5

    for hy in hvac_centers:
        add_beveled_box(bm, 0.0, hy, hvac_bot + 0.026, hvac_w + 0.05, hvac_len + 0.06, 0.068, 0.020, mi["trim_silver"])
        add_beveled_box(bm, 0.0, hy, hvac_cz, hvac_w, hvac_len, hvac_h, 0.068, mi["hvac"], top_inset=0.11)

        for end_s in (-1.0, 1.0):
            add_box(bm, 0.0, hy + end_s * (hvac_len * 0.5 - 0.045), hvac_cz + 0.012, hvac_w * 0.72, 0.045, hvac_h * 0.44, mi["grille"])

        for fy_off in (-0.98, 0.98):
            add_box(bm, 0.0, hy + fy_off, HVAC_TOP_Z - 0.008, 1.08, 1.24, 0.016, mi["grille"])
            for sl in (-0.36, 0.0, 0.36):
                add_box(bm, 0.0, hy + fy_off + sl, HVAC_TOP_Z - 0.003, 1.02, 0.040, 0.006, mi["trim_silver"])
        add_box(bm, 0.0, hy, HVAC_TOP_Z - 0.004, 1.22, 0.44, 0.008, mi["hvac"])

        for side in (-1.0, 1.0):
            add_box(bm, side * (hvac_w * 0.5 - 0.042), hy, hvac_cz + 0.008, 0.030, hvac_len * 0.76, 0.088, mi["grille"])
            add_box(bm, side * (hvac_w * 0.5 - 0.032), hy, hvac_cz + 0.008, 0.014, hvac_len * 0.74, 0.016, mi["trim_silver"])

    # Central roof air-duct bridge
    mid_y = 0.5 * (hvac_centers[0] + hvac_centers[1])
    mid_gap = (hvac_centers[1] - hvac_centers[0]) - hvac_len - 0.25
    add_box(bm, 0.0, mid_y, 3.512, 0.62, mid_gap, 0.062, mi["roof"])
    for side in (-1.0, 1.0):
        add_box(bm, side * 0.34, mid_y, 3.505, 0.045, mid_gap + 0.22, 0.034, mi["trim_silver"])

    if is_cab:
        add_beveled_box(bm, 0.0, 9.55, 3.520, 0.86, 1.35, 0.082, 0.024, mi["hvac"])
        add_box(bm, 0.0, 9.55, 3.560, 0.60, 0.88, 0.012, mi["grille"])
        # Forward CBTC radio dome + twin sharkfin antennas (strictly <= 3.66 m!)
        add_beveled_box(bm, 0.0, -9.15, 3.515, 0.44, 0.64, 0.078, 0.024, mi["hvac"])
        for side in (-1.0, 1.0):
            add_box(bm, side * 0.46, -8.52, 3.555, 0.036, 0.32, 0.140, mi["hvac"], rot_euler=(0.18, 0.0, 0.0))
            add_box(bm, side * 0.46, -8.52, 3.485, 0.110, 0.38, 0.028, mi["trim_silver"])
        add_box(bm, 0.0, -9.68, 3.532, 0.032, 0.26, 0.115, mi["trim_silver"], rot_euler=(0.22, 0.0, 0.0))
        add_beveled_box(bm, 0.0, -8.02, 3.508, 0.92, 0.56, 0.068, 0.022, mi["hvac"])
    else:
        for ey in (-9.45, 9.45):
            add_beveled_box(bm, 0.0, ey, 3.516, 0.84, 1.25, 0.078, 0.024, mi["hvac"])
            add_box(bm, 0.0, ey, 3.555, 0.58, 0.82, 0.012, mi["grille"])
        add_box(bm, 0.0, 0.0, 3.586, 0.032, 0.28, 0.105, mi["trim_silver"], rot_euler=(0.18, 0.0, 0.0))


# ---------------------------------------------------------------------------
# Kawasaki Bolsterless Bogies (8 Beveled Steel Wheels, 1,435 mm Gauge) & Underbody
# ---------------------------------------------------------------------------
def add_beveled_wheel(bm, side_sign, axle_y, mi):
    """Lean beveled steel MRT wheel at 1,435 mm standard gauge with tread resting at Z = 0.000 m."""
    segs = 14
    cx = side_sign * WHEEL_CENTER_X
    cz = WHEEL_R
    # Main forged steel tread + inner flange disc
    add_cylinder_x(bm, cx, axle_y, cz, WHEEL_R, 0.128, segs, mi["wheel"], smooth=True, cap=True)
    # Recessed dark steel wheel web + bright hub cap on visible outer face
    add_cylinder_x(bm, side_sign * (WHEEL_CENTER_X + 0.056), axle_y, cz, WHEEL_R * 0.72, 0.028, segs, mi["bogie"], smooth=True, cap=True)
    add_cylinder_x(bm, side_sign * (WHEEL_CENTER_X + 0.080), axle_y, cz, 0.135, 0.036, 8, mi["wheel"], smooth=True, cap=True)
    # Inner rail flange face aligned to exact 1,435 mm gauge
    flange_x = side_sign * (TRACK_HALF_GAUGE - 0.012)
    add_cylinder_x(bm, flange_x, axle_y, cz + 0.012, WHEEL_R - 0.004, 0.024, segs, mi["wheel"], smooth=True, cap=True)


def add_bogie_truck(bm, bogie_y, mi):
    wheelbase = 2.30
    half_wb = wheelbase * 0.5
    axle_ys = [bogie_y - half_wb, bogie_y + half_wb]

    for ay in axle_ys:
        add_cylinder_x(bm, 0.0, ay, WHEEL_R, 0.086, 1.54, 8, mi["bogie"], smooth=True, cap=False)
        for side in (-1.0, 1.0):
            add_beveled_wheel(bm, side, ay, mi)

    add_box(bm, 0.0, bogie_y, 0.48, 2.02, 0.56, 0.24, mi["bogie"])
    for ay_off in (-0.64, 0.64):
        add_box(bm, 0.0, bogie_y + ay_off, 0.44, 1.12, 0.42, 0.26, mi["underframe"])

    for side in (-1.0, 1.0):
        fx = side * 1.02
        add_box(bm, fx, bogie_y, 0.47, 0.17, wheelbase + 0.76, 0.21, mi["bogie"])
        add_box(bm, fx, bogie_y, 0.38, 0.14, 1.04, 0.16, mi["bogie"])
        add_box(bm, side * 1.02, bogie_y, 0.61, 0.44, 0.44, 0.18, mi["rubber_seam"])
        for ay in axle_ys:
            add_box(bm, side * 1.01, ay, WHEEL_R, 0.24, 0.34, 0.28, mi["equip_box"])
            add_box(bm, side * 0.88, ay + (0.34 if ay < bogie_y else -0.34), WHEEL_R + 0.04, 0.14, 0.22, 0.20, mi["underframe"])
        add_cylinder_y(bm, side * 1.14, bogie_y, 0.52, 0.030, 1.14, 6, mi["trim_silver"], smooth=True)
        # TEL 750V DC third-rail collector shoe beam & metallic paddle
        add_box(bm, side * 1.24, bogie_y, 0.30, 0.09, 1.54, 0.08, mi["underframe"])
        add_box(bm, side * 1.32, bogie_y, 0.24, 0.16, 0.34, 0.07, mi["trim_silver"])


def add_bogies_and_underbody(bm, is_cab: bool, mi):
    bogie_ys = (-7.55, 7.65) if is_cab else (-7.55, 7.55)
    for by in bogie_ys:
        add_bogie_truck(bm, by, mi)

    spine_y0 = -10.45 if is_cab else -(MID_HALF_L - 0.52)
    spine_y1 = (CAB_HALF_L - 0.52) if is_cab else (MID_HALF_L - 0.52)
    add_box(bm, 0.0, 0.5 * (spine_y0 + spine_y1), 0.64, 2.28, spine_y1 - spine_y0, 0.14, mi["underframe"])

    modules = [
        (-4.55, 1.95, 2.58, 0.42, "equip_box", True),
        (-2.25, 2.15, 2.52, 0.40, "underframe", True),
        ( 0.05, 1.85, 2.56, 0.42, "equip_box", False),
        ( 2.25, 1.90, 2.48, 0.38, "underframe", True),
        ( 4.45, 2.05, 2.58, 0.42, "equip_box", True),
    ]
    for cy, ly, wx, hz, mkey, has_fins in modules:
        cz = 0.66 - hz * 0.5
        add_box(bm, 0.0, cy, cz, wx, ly, hz, mi[mkey])
        if has_fins:
            for side in (-1.0, 1.0):
                add_box(bm, side * (wx * 0.5 + 0.008), cy, cz, 0.020, ly * 0.78, hz * 0.62, mi["grille"])
                for r_off in (-0.065, 0.0, 0.065):
                    add_box(bm, side * (wx * 0.5 + 0.017), cy, cz + r_off, 0.008, ly * 0.74, 0.015, mi["trim_silver"])

    for side in (-1.0, 1.0):
        add_cylinder_y(bm, side * 1.18, 0.05, 0.35, 0.14, 1.48, 8, mi["bogie"], smooth=True)
        add_box(bm, side * 0.72, 10.15, 0.48, 0.94, 1.42, 0.34, mi["underframe"])
        if not is_cab:
            add_box(bm, side * 0.72, -10.15, 0.48, 0.94, 1.42, 0.34, mi["underframe"])
        else:
            add_box(bm, side * 0.68, -10.10, 0.47, 0.88, 1.18, 0.32, mi["underframe"])


# ---------------------------------------------------------------------------
# Arched Multi-Pleat Rubber Accordion Gangway Bellows
# ---------------------------------------------------------------------------
def add_pleated_gangway(bm, y_wall: float, y_outer: float, mi):
    dir_s = 1.0 if y_outer > y_wall else -1.0
    total_d = abs(y_outer - y_wall)
    n_pleats = 5
    arch_half = [
        (0.00, 0.86),
        (1.06, 0.86),
        (1.14, 0.98),
        (1.14, 2.38),
        (1.08, 2.66),
        (0.90, 2.88),
        (0.58, 3.00),
        (0.00, 3.06),
    ]
    arch = list(arch_half) + [(-x, z) for x, z in reversed(arch_half[1:-1])]
    na = len(arch)

    rings = []
    steps = n_pleats * 2
    for k in range(steps + 1):
        t = k / steps
        yk = y_wall + dir_s * total_d * t
        is_ridge = (k % 2 == 1) or (k == steps)
        sc = 1.00 if is_ridge else 0.922
        zc = 1.94
        ring = [
            bm.verts.new((px * sc, yk, zc + (pz - zc) * (sc if pz > 1.0 else (0.985 if not is_ridge else 1.0))))
            for px, pz in arch
        ]
        rings.append((ring, is_ridge))

    for k in range(steps):
        r0, _ = rings[k]
        r1, is_r1 = rings[k + 1]
        mkey = "gang_out" if is_r1 else "gang_in"
        for i in range(na):
            ni = (i + 1) % na
            if dir_s > 0:
                add_face_safe(bm, (r0[i], r0[ni], r1[ni], r1[i]), mi[mkey], smooth=True)
            else:
                add_face_safe(bm, (r1[i], r1[ni], r0[ni], r0[i]), mi[mkey], smooth=True)

    end_ring = rings[-1][0]
    add_face_safe(bm, end_ring if dir_s > 0 else list(reversed(end_ring)), mi["gang_in"], False)
    add_box(bm, 0.0, y_wall + dir_s * (total_d * 0.48), 0.68, 0.34, total_d * 0.92, 0.20, mi["bogie"])
    for side in (-1.0, 1.0):
        add_box(bm, side * 1.46, y_wall + dir_s * 0.14, 1.72, 0.085, 0.26, 1.88, mi["rubber_seam"])
        add_box(bm, side * 1.28, y_wall + dir_s * 0.05, 1.92, 0.055, 0.09, 2.15, mi["trim_silver"])


# ---------------------------------------------------------------------------
# Complete Car Assembly & Uncompressed Z-Up GLB Exporter
# ---------------------------------------------------------------------------
def clear_scene():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for col in (bpy.data.meshes, bpy.data.materials, bpy.data.lights, bpy.data.cameras):
        for item in list(col):
            col.remove(item)


def build_and_export_car(is_cab: bool, out_filename: str):
    clear_scene()
    mat_bank = create_materials()
    mat_keys = list(mat_bank.keys())
    mi = {k: idx for idx, k in enumerate(mat_keys)}

    mesh_name = "MRT_T251_Cab" if is_cab else "MRT_T251_Mid"
    mesh = bpy.data.meshes.new(mesh_name)
    obj = bpy.data.objects.new(mesh_name, mesh)
    bpy.context.collection.objects.link(obj)
    for k in mat_keys:
        obj.data.materials.append(mat_bank[k])

    bm = bmesh.new()
    profile = build_full_profile()
    n_prof = len(profile)

    if is_cab:
        rear_wall_y = CAB_HALF_L - 0.390
        body_ys = [Y_NOSE_JOIN, -3.5, 3.5, rear_wall_y - 0.10, rear_wall_y]
        rings = []
        for idx, yp in enumerate(body_ys):
            is_lip = (idx == len(body_ys) - 1)
            sc = 0.986 if is_lip else 1.0
            rings.append([
                bm.verts.new((px * sc, yp, pz - (0.032 if (is_lip and band == "roof") else 0.0)))
                for px, pz, band in profile
            ])

        for r in range(len(rings) - 1):
            r0, r1 = rings[r], rings[r + 1]
            for i in range(n_prof):
                ni = (i + 1) % n_prof
                za, ba = profile[i][1], profile[i][2]
                zb, bb = profile[ni][1], profile[ni][2]
                mkey = band_mat_for_segment(za, zb)
                is_curved = (ba in ("roof", "underframe") or bb in ("roof", "underframe") or za < 1.20 or zb > 3.00)
                add_face_safe(bm, (r0[i], r0[ni], r1[ni], r1[i]), mi[mkey], smooth=is_curved)

        add_face_safe(bm, rings[-1], mi["underframe"], False)
        build_t251_cab_nose(bm, profile, mi)
        add_pleated_gangway(bm, rear_wall_y - 0.02, CAB_HALF_L, mi)
    else:
        front_wall_y = -(MID_HALF_L - 0.390)
        rear_wall_y = MID_HALF_L - 0.390
        body_ys = [front_wall_y, front_wall_y + 0.10, 0.0, rear_wall_y - 0.10, rear_wall_y]
        rings = []
        for idx, yp in enumerate(body_ys):
            is_lip = idx in (0, len(body_ys) - 1)
            sc = 0.986 if is_lip else 1.0
            rings.append([
                bm.verts.new((px * sc, yp, pz - (0.032 if (is_lip and band == "roof") else 0.0)))
                for px, pz, band in profile
            ])

        for r in range(len(rings) - 1):
            r0, r1 = rings[r], rings[r + 1]
            for i in range(n_prof):
                ni = (i + 1) % n_prof
                za, ba = profile[i][1], profile[i][2]
                zb, bb = profile[ni][1], profile[ni][2]
                mkey = band_mat_for_segment(za, zb)
                is_curved = (ba in ("roof", "underframe") or bb in ("roof", "underframe") or za < 1.20 or zb > 3.00)
                add_face_safe(bm, (r0[i], r0[ni], r1[ni], r1[i]), mi[mkey], smooth=is_curved)

        add_face_safe(bm, list(reversed(rings[0])), mi["underframe"], False)
        add_face_safe(bm, rings[-1], mi["underframe"], False)
        add_pleated_gangway(bm, front_wall_y + 0.02, -MID_HALF_L, mi)
        add_pleated_gangway(bm, rear_wall_y - 0.02, +MID_HALF_L, mi)

    add_doors_and_windows(bm, is_cab, mi)
    add_roof_equipment(bm, is_cab, mi)
    add_bogies_and_underbody(bm, is_cab, mi)

    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0005)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    # Exact millimeter calibration to mandatory 1:1 spec
    ys = [v.co.y for v in bm.verts]
    zs = [v.co.z for v in bm.verts]
    cur_min_y, cur_max_y = min(ys), max(ys)
    cur_min_z, cur_max_z = min(zs), max(zs)
    target_len = CAB_LEN if is_cab else MID_LEN
    cy = 0.5 * (cur_min_y + cur_max_y)
    sy = target_len / max(0.01, cur_max_y - cur_min_y)
    sz = TARGET_H / max(0.01, cur_max_z - cur_min_z)
    for v in bm.verts:
        v.co.y = (v.co.y - cy) * sy
        v.co.z = (v.co.z - cur_min_z) * sz

    bm.to_mesh(mesh)
    bm.free()
    mesh.update()

    mod = obj.modifiers.new(name="EdgeSplit", type="EDGE_SPLIT")
    mod.split_angle = math.radians(42.0)
    mod.use_edge_angle = True

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj

    out_path = os.path.join(OUT_DIR, out_filename)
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
    tris = sum(max(1, len(p.vertices) - 2) for p in ev.polygons)
    exs = [v.co.x for v in ev.vertices]
    eys = [v.co.y for v in ev.vertices]
    ezs = [v.co.z for v in ev.vertices]
    obj.evaluated_get(deps).to_mesh_clear()

    nbytes = os.path.getsize(out_path)
    kb = nbytes / 1024.0
    print(
        f"[T251 v4] {out_filename:<26} | {tris:5d} tris | {kb:6.1f} KB ({nbytes} B) | "
        f"X[{min(exs):+.3f}..{max(exs):+.3f}] "
        f"Y[{min(eys):+.3f}..{max(eys):+.3f}] "
        f"Z[{min(ezs):+.3f}..{max(ezs):+.3f}]"
    )
    return out_path, tris, kb


# ---------------------------------------------------------------------------
# Blender Cycles Studio Preview Renderer (re-imports actual exported Z-up GLBs!)
# ---------------------------------------------------------------------------
def import_zup_glb(filepath: str, y_offset: float):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=filepath)
    for o in bpy.data.objects:
        if o not in before and o.parent is None:
            o.rotation_mode = "XYZ"
            o.rotation_euler = (-math.pi * 0.5, 0.0, 0.0)
            o.location = (0.0, y_offset, 0.0)


def setup_studio_scene(samples=52, width=1280, height=720):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 3
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    scene.view_settings.exposure = -0.05

    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    if not world.node_tree:
        world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 0.95
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (0.74, 0.81, 0.90, 1.0)
    ramp.color_ramp.elements[1].position = 0.42
    ramp.color_ramp.elements[1].color = (0.28, 0.50, 0.82, 1.0)
    nt.links.new(tex_coord.outputs["Generated"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["Z"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])

    floor_mat = make_pbr_mat("StudioFloor", (0.44, 0.46, 0.49), rough=0.80, metal=0.0, emit_scale=0.0)
    rail_mat = make_pbr_mat("StudioRail", (0.42, 0.45, 0.49), rough=0.28, metal=0.78, emit_scale=0.0)
    sleeper_mat = make_pbr_mat("StudioSleeper", (0.25, 0.26, 0.28), rough=0.88, metal=0.0, emit_scale=0.0)

    bpy.ops.mesh.primitive_plane_add(size=200.0, location=(0.0, 12.0, -0.095))
    bpy.context.active_object.data.materials.append(floor_mat)

    bm_t = bmesh.new()
    tm = bpy.data.meshes.new("Track")
    to = bpy.data.objects.new("Track", tm)
    bpy.context.collection.objects.link(to)
    to.data.materials.append(rail_mat)
    to.data.materials.append(sleeper_mat)
    for sx in (-WHEEL_CENTER_X, WHEEL_CENTER_X):
        add_box(bm_t, sx, 12.0, -0.032, 0.068, 96.0, 0.064, 0)
    for k in range(-28, 60):
        add_box(bm_t, 0.0, k * 0.72, -0.078, 2.55, 0.22, 0.042, 1)
    bm_t.to_mesh(tm)
    bm_t.free()

    sun_data = bpy.data.lights.new("KeySun", type="SUN")
    sun_data.energy = 3.4
    sun_data.angle = math.radians(1.8)
    sun_data.color = (1.0, 0.97, 0.92)
    sun = bpy.data.objects.new("KeySun", sun_data)
    bpy.context.collection.objects.link(sun)
    sun.rotation_euler = (math.radians(50), math.radians(18), math.radians(-40))

    fill_data = bpy.data.lights.new("FillArea", type="AREA")
    fill_data.energy = 1150.0
    fill_data.size = 18.0
    fill_data.color = (0.85, 0.92, 1.0)
    fill = bpy.data.objects.new("FillArea", fill_data)
    bpy.context.collection.objects.link(fill)
    fill.location = (14.0, -14.0, 9.0)
    fill.rotation_euler = (Vector((0.0, 4.0, 1.8)) - fill.location).to_track_quat("-Z", "Y").to_euler()


def point_camera(cam, loc, target, lens=38.0):
    cam.location = Vector(loc)
    cam.rotation_euler = (Vector(target) - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = lens
    cam.data.clip_end = 500.0


def render_previews(cab_path: str, mid_path: str, hero_out: str, diag_dir: str = None):
    clear_scene()
    setup_studio_scene(samples=52, width=1280, height=720)
    import_zup_glb(cab_path, 0.0)
    import_zup_glb(mid_path, 23.225)

    cam_data = bpy.data.cameras.new("StudioCam")
    cam = bpy.data.objects.new("StudioCam", cam_data)
    bpy.context.collection.objects.link(cam)
    bpy.context.scene.camera = cam

    # Hero 1280x720 3/4 front-side studio close-up framing ENTIRE sculpted T251 nose (both headlights + coupler),
    # sweeping brown+yellow stripes, starboard amber run-number LED, roof HVAC shrouds, ALL 5 double doors & mid car!
    point_camera(cam, loc=(-11.5, -21.8, 4.18), target=(0.0, -0.5, 1.80), lens=37.5)
    os.makedirs(os.path.dirname(os.path.abspath(hero_out)), exist_ok=True)
    bpy.context.scene.render.filepath = hero_out
    bpy.ops.render.render(write_still=True)
    print(f"[T251 v4] Rendered hero preview -> {hero_out}")

    if diag_dir:
        os.makedirs(diag_dir, exist_ok=True)
        bpy.context.scene.cycles.samples = 28
        bpy.context.scene.render.resolution_x = 960
        bpy.context.scene.render.resolution_y = 540

        # Full straight-on front nose close-up (including HVAC crown & rails!)
        point_camera(cam, loc=(0.0, -20.6, 1.92), target=(0.0, -11.4, 1.86), lens=46.0)
        bpy.context.scene.render.filepath = os.path.join(diag_dir, "t251_front.png")
        bpy.ops.render.render(write_still=True)

        # Opposite (+X port side) 3/4 view confirming L/R symmetry & continuous cheek swoop
        point_camera(cam, loc=(11.5, -21.8, 4.18), target=(0.0, -0.5, 1.80), lens=37.5)
        bpy.context.scene.render.filepath = os.path.join(diag_dir, "t251_port_34.png")
        bpy.ops.render.render(write_still=True)


def main():
    argv = sys.argv
    extra = argv[argv.index("--") + 1:] if "--" in argv else []
    render_path = None
    diag_dir = None
    i = 0
    while i < len(extra):
        if extra[i] == "--render" and i + 1 < len(extra):
            render_path = extra[i + 1]
            i += 2
        elif extra[i] == "--diag-dir" and i + 1 < len(extra):
            diag_dir = extra[i + 1]
            i += 2
        else:
            i += 1

    cab_path, _, _ = build_and_export_car(True, "mrt-t251-cab-v4.glb")
    mid_path, _, _ = build_and_export_car(False, "mrt-t251-mid-v4.glb")

    if render_path:
        render_previews(cab_path, mid_path, render_path, diag_dir)


if __name__ == "__main__":
    main()
