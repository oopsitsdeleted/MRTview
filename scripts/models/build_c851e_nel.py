r"""
Generates authentic, 1:1 scale 3D glTF 2.0 (.glb) models for Singapore's
Alstom Metropolis C851E — North East Line (NEL, 3rd-gen 6-car EMU, sets 7087/7088+):
  - public/models/mrt-c851e-nel-cab-v4.glb  (Driving Trailer DT: 23.71 m, W 3.20 m, H 3.70 m)
  - public/models/mrt-c851e-nel-mid-v4.glb  (Motor Car w/ Pantograph Mp: 22.86 m, W 3.20 m, H 3.70 m HVAC / 4.06 m panto)

Reference: https://www.sgtrains.com/train-c851e-nel.html
  - Standard LTA block livery for NEL: satin pearl-white upper cantrail & waist beltline,
    continuous gloss satin-obsidian window ribbon wrapping seamlessly around G1-continuous
    rounded fiberglass cheeks into an arched full-height front visor mask, brushed chrome
    beltline pinstripe, and bold vibrant royal North East Line PURPLE lower body band
    flowing across all 4 lower plug doors and the curved lower front bumper apron.
  - Compound-curved aerodynamic Alstom Metropolis (Barcelona) front cab with steeply
    raked panoramic 3-pane rounded-corner wraparound windscreen, centered full-height
    emergency detrainment ramp door hairline seams, single wiper, compact bright orange
    LED run-number display at top-left of windscreen, subtle LTA logo emblem, sculpted
    upswept dark cheek headlight pods with dual circular chrome-ringed warm-white LED
    projectors + ruby-red LED tail markers, swept dark obstacle deflector cowcatcher,
    and detailed Scharfenberg Type 10 automatic coupler.
  - 4 pairs of flush double sliding plug passenger doors per side with twin rounded-corner
    tinted door windows, crisp perimeter/center rubber seals, external door status LEDs,
    and signature protruding rubber platform-gap reducers at lower doorway sills.
  - Authentic 1.5 kV DC overhead catenary single-arm (Z-arm) pantograph on the intermediate
    car (Mp) mounted on 4 ribbed porcelain ceramic insulators with tubular steel frame,
    pneumatic raising actuator, articulated knee linkage, twin carbon-copper contact bows
    with downward-curved red guide horns, surge arrester, HV disconnector, and twin roof
    busbars on porcelain standoff insulators.
  - Twin streamlined chamfered HVAC shrouds (exact Z = 3.700 m) with dual recessed louvered
    condenser fan grilles, cantrail drip rails, twin detailed H-frame bogies (8 beveled
    flanged 1,435 mm standard-gauge wheels touching Z = 0.000 m), underbody traction
    inverters/air reservoir tanks, and 5-pleat arched rubber accordion gangway bellows.

Export spec (Blender 5.3, Z-up right-handed, export_yup=False):
  - -Y: front sculpted cab nose + headlights + coupler (cab car); gangway (mid car)
  - +Y: rear bulkhead + pleated gangway bellows (both cab and mid cars)
  - X:  [-1.60 .. +1.60] body (micro-relief max +-1.63 m)
  - Z:   0.000 m (wheel tread) .. 3.700 m (HVAC crown; mid pantograph 4.060 m)
  - Y:  centered at 0 with +0.06 m gangway seal overlap:
        cab: [-11.855 .. +11.855] (23.710 m)
        mid: [-11.430 .. +11.430] (22.860 m)

Usage:
  blender --background --python scripts/models/build_c851e_nel.py
  blender --background --python scripts/models/build_c851e_nel.py -- --render <preview.png>
"""

import math
import os
import sys
import bmesh
import bpy
import mathutils

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
OUT_DIR = os.path.join(REPO_ROOT, "public", "models")
os.makedirs(OUT_DIR, exist_ok=True)

CAB_OUT = os.path.join(OUT_DIR, "mrt-c851e-nel-cab-v4.glb")
MID_OUT = os.path.join(OUT_DIR, "mrt-c851e-nel-mid-v4.glb")

# Exact 1:1 target envelope dimensions (meters, includes +0.06 m gangway seal overlap)
CAB_LEN_M = 23.71
MID_LEN_M = 22.86
HALF_W = 1.600          # exact 3.20 m carbody width at waist
FLOOR_Z = 0.720         # underframe skirt bottom
ROOF_CROWN_Z = 3.440    # domed barrel roof center peak
HVAC_CROWN_Z = 3.700    # exact rail-to-HVAC crown height
WHEEL_R = 0.420         # 840 mm standard Alstom Metropolis wheel -> center Z = 0.420, tread Z = 0.000
WHEEL_X = 0.760         # ~1,435 mm standard rail gauge (inner flange ~1.435 m)

# Longitudinal carbody anchors (exact 1:1 meters)
CAB_HALF_L = CAB_LEN_M * 0.5                 # 11.855 m
MID_HALF_L = MID_LEN_M * 0.5                 # 11.430 m
GANGWAY_EXT = 0.540                          # pleated accordion bellows projection
CAB_REAR_BODY_Y = CAB_HALF_L - GANGWAY_EXT   # +11.315 m
CAB_NOSE_JOIN_Y = -9.150                     # full cross-section meets aerodynamic nose taper
CAB_NOSE_TIP_Y = -11.655                     # rounded fiberglass nose bumper apex (coupler hits -11.855)
MID_END_BODY_Y = MID_HALF_L - GANGWAY_EXT    # +-10.890 m

# Half cross-section profile (right side X >= 0, bottom -> top), exact 1:1 meters
HALF_PROFILE = [
    (0.000, FLOOR_Z, "skirt"),        # 0  underframe centerline
    (1.260, FLOOR_Z, "skirt"),        # 1  underframe floor edge
    (1.425, 0.775, "skirt"),          # 2  lower tumblehome chamfer
    (1.505, 0.865, "skirt"),          # 3  skirt top / bottom of NEL purple band
    (1.558, 1.010, "purple"),         # 4  lower purple tumblehome curve
    (1.592, 1.220, "purple"),         # 5  mid purple belly
    (1.600, 1.480, "purple"),         # 6  max width waist / top of NEL purple band
    (1.598, 1.700, "white"),          # 7  crisp white beltline band / window sill
    (1.586, 2.080, "obsidian"),       # 8  gloss-black window ribbon (lower)
    (1.570, 2.480, "obsidian"),       # 9  gloss-black window ribbon (mid)
    (1.550, 2.880, "obsidian"),       # 10 gloss-black window ribbon (top / arched visor brow on front)
    (1.520, 2.990, "white"),          # 11 white upper cantrail header (lower)
    (1.460, 3.095, "white"),          # 12 white upper cantrail header (shoulder)
    (1.345, 3.205, "roof"),           # 13 curved aluminum barrel roof
    (1.175, 3.295, "roof"),           # 14
    (0.945, 3.365, "roof"),           # 15
    (0.665, 3.412, "roof"),           # 16
    (0.345, 3.434, "roof"),           # 17
    (0.000, ROOF_CROWN_Z, "roof"),    # 18 roof crown centerline
]

FRONT_W_SCALE = 0.785  # front nose cap rim width scale vs full straight body


def profile_x_at_z(z: float) -> float:
    """Linearly interpolate straight body half-width X for any Z in [FLOOR_Z, ROOF_CROWN_Z]."""
    if z <= HALF_PROFILE[1][1]:
        return HALF_PROFILE[1][0]
    for i in range(1, len(HALF_PROFILE) - 1):
        xa, za, _ = HALF_PROFILE[i]
        xb, zb, _ = HALF_PROFILE[i + 1]
        if za <= z <= zb:
            t = (z - za) / max(1e-6, zb - za)
            return xa + (xb - xa) * t
    return 0.0


def nose_cap_point(x_norm: float, z_raw: float) -> mathutils.Vector:
    """
    Evaluate exact 3D point on the compound-curved Alstom Metropolis C851E (NEL)
    front fiberglass nose cap.
      x_norm in [-1.0 .. +1.0]: normalized span across the front rim at height z_raw
      z_raw  in [FLOOR_Z .. ROOF_CROWN_Z]: un-dropped profile height
    """
    x_rim = profile_x_at_z(z_raw) * FRONT_W_SCALE
    x = x_norm * x_rim

    # Gentle aerodynamic forehead drop toward the front brow, keeping graceful center crown
    z_norm = max(0.0, min(1.0, (z_raw - FLOOR_Z) / (ROOF_CROWN_Z - FLOOR_Z)))
    if z_norm > 0.62:
        u_d = (z_norm - 0.62) / 0.38
        center_arch = 1.0 - 0.16 * (1.0 - x_norm * x_norm)
        z = z_raw - 0.150 * (u_d ** 1.62) * center_arch
    else:
        z = z_raw

    # Smooth longitudinal aerodynamic vertical rake: proud rounded bumper apex around Z = 1.07 m
    z_apex = 1.070
    if z_raw < z_apex:
        u_lo = (z_apex - z_raw) / max(1e-6, z_apex - FLOOR_Z)
        z_push = 0.255 * (u_lo ** 1.72)
    else:
        u_hi = (z_raw - z_apex) / max(1e-6, ROOF_CROWN_Z - z_apex)
        z_push = 0.990 * (u_hi ** 1.35)

    # Plan-view convex wrap-around curvature (matched G1 to the side cheek loft!)
    xf = min(1.0, abs(x) / 1.26)
    roof_blend = max(0.0, (z_raw - 2.85) / (ROOF_CROWN_Z - 2.85))
    x_push = 0.420 * (xf ** 2.28) + 0.090 * roof_blend * (abs(x_norm) ** 2.2)

    y = CAB_NOSE_TIP_Y + z_push + x_push
    return mathutils.Vector((x, y, z))


def nose_side_point(side: int, t: float, pz: float) -> mathutils.Vector:
    """
    G1 tangent-continuous quarter-ellipse cheek loft from front cap rim (t=0)
    back to full straight carbody (t=1 at CAB_NOSE_JOIN_Y).
    """
    ang = t * (math.pi * 0.5)
    ease_w = math.sin(ang) ** 0.78
    ease_y = 1.0 - (math.cos(ang) ** 1.62)
    w_scale = FRONT_W_SCALE + (1.0 - FRONT_W_SCALE) * ease_w
    px = side * profile_x_at_z(pz)
    xn = float(side) if abs(px) > 1e-6 else 0.0
    p_front = nose_cap_point(xn, pz)
    if t <= 1e-6:
        return p_front
    x_pos = px * w_scale
    y_pos = p_front.y * (1.0 - ease_y) + CAB_NOSE_JOIN_Y * ease_y
    z_pos = p_front.z * (1.0 - ease_w) + pz * ease_w
    return mathutils.Vector((x_pos, y_pos, z_pos))


def nose_point_xz(x_world: float, z_raw: float) -> mathutils.Vector:
    x_rim = max(0.05, profile_x_at_z(z_raw) * FRONT_W_SCALE)
    xn = max(-0.995, min(0.995, x_world / x_rim))
    return nose_cap_point(xn, z_raw)


def nose_normal_xz(x_world: float, z_raw: float) -> mathutils.Vector:
    dx, dz = 0.014, 0.014
    px0 = nose_point_xz(x_world - dx, z_raw)
    px1 = nose_point_xz(x_world + dx, z_raw)
    pz0 = nose_point_xz(x_world, max(FLOOR_Z, z_raw - dz))
    pz1 = nose_point_xz(x_world, min(ROOF_CROWN_Z, z_raw + dz))
    n = (px1 - px0).cross(pz1 - pz0)
    if n.length < 1e-8:
        return mathutils.Vector((0.0, -1.0, 0.0))
    n.normalize()
    return -n if n.y > 0.0 else n


# ---------------------------------------------------------------------------
# PBR Material Bank (Daylight-calibrated for Google Real 3D + MapLibre + AgX)
# Satin obsidian strictly >= 0.048 linear, roughness 0.22-0.28, emit 0.14-0.20.
# ---------------------------------------------------------------------------
def make_pbr_mat(name: str, rgb, rough=0.32, metal=0.06, emit_scale=0.16, emit_rgb=None, spec=0.52, coat=0.0):
    mat = bpy.data.materials.new(name=name)
    if not mat.use_nodes:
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
            if coat > 0.0 and "Coat Weight" in node.inputs:
                node.inputs["Coat Weight"].default_value = coat
                node.inputs["Coat Roughness"].default_value = 0.12
            if "Emission Color" in node.inputs and "Emission Strength" in node.inputs:
                er = emit_rgb if emit_rgb is not None else rgb
                node.inputs["Emission Color"].default_value = (er[0], er[1], er[2], 1.0)
                node.inputs["Emission Strength"].default_value = emit_scale
    return mat


def create_materials():
    """Return ordered dict of authentic, rich daylight C851E (NEL) PBR materials."""
    return {
        # Authentic LTA standard block livery for NEL (rich royal purple + pearl white + satin obsidian!)
        "white": make_pbr_mat("C851E_NEL_White", (0.86, 0.88, 0.91), rough=0.27, metal=0.04, emit_scale=0.15, coat=0.18),
        "purple": make_pbr_mat("C851E_NEL_Purple", (0.175, 0.016, 0.325), rough=0.25, metal=0.06, emit_scale=0.16, coat=0.22),
        "purple_trim": make_pbr_mat("C851E_NEL_PurpleTrim", (0.105, 0.010, 0.205), rough=0.34, metal=0.06, emit_scale=0.14),
        "obsidian": make_pbr_mat("C851E_NEL_Obsidian", (0.049, 0.052, 0.062), rough=0.23, metal=0.10, emit_scale=0.14, spec=0.42, coat=0.14),
        "door_upper": make_pbr_mat("C851E_NEL_DoorUpper", (0.066, 0.071, 0.085), rough=0.25, metal=0.14, emit_scale=0.15, spec=0.45),
        "door_white": make_pbr_mat("C851E_NEL_DoorWhite", (0.80, 0.83, 0.87), rough=0.29, metal=0.08, emit_scale=0.15),
        # Deep glossy tinted panoramic metro glass
        "glass": make_pbr_mat("C851E_NEL_Glass", (0.056, 0.128, 0.188), rough=0.09, metal=0.24, emit_scale=0.17, spec=0.72, coat=0.35),
        "windshield": make_pbr_mat("C851E_NEL_Windshield", (0.048, 0.112, 0.170), rough=0.08, metal=0.28, emit_scale=0.16, spec=0.78, coat=0.42),
        # Roof & streamlined HVAC pods
        "roof": make_pbr_mat("C851E_NEL_Roof", (0.42, 0.45, 0.50), rough=0.37, metal=0.22, emit_scale=0.15),
        "roof_well": make_pbr_mat("C851E_NEL_RoofWell", (0.095, 0.108, 0.130), rough=0.58, metal=0.14, emit_scale=0.14),
        "hvac": make_pbr_mat("C851E_NEL_Hvac", (0.76, 0.79, 0.83), rough=0.30, metal=0.12, emit_scale=0.16),
        "grille": make_pbr_mat("C851E_NEL_Grille", (0.052, 0.057, 0.068), rough=0.68, metal=0.16, emit_scale=0.14),
        # 1.5 kV DC overhead pantograph & HV roof busbar hardware
        "chrome": make_pbr_mat("C851E_NEL_Chrome", (0.74, 0.78, 0.83), rough=0.21, metal=0.64, emit_scale=0.15),
        "panto_arm": make_pbr_mat("C851E_NEL_PantoArm", (0.50, 0.54, 0.60), rough=0.28, metal=0.52, emit_scale=0.15),
        "copper": make_pbr_mat("C851E_NEL_CopperCarbon", (0.36, 0.22, 0.13), rough=0.34, metal=0.58, emit_scale=0.14),
        "insulator": make_pbr_mat("C851E_NEL_Insulator", (0.79, 0.75, 0.68), rough=0.26, metal=0.02, emit_scale=0.16),
        "panto_red": make_pbr_mat("C851E_NEL_PantoRed", (0.68, 0.045, 0.055), rough=0.32, metal=0.06, emit_scale=0.16),
        # Seals, skirts, bogies, wheels & gangway accordion rubber
        "seam": make_pbr_mat("C851E_NEL_Seam", (0.048, 0.050, 0.058), rough=0.68, metal=0.04, emit_scale=0.14),
        "skirt": make_pbr_mat("C851E_NEL_Skirt", (0.070, 0.077, 0.092), rough=0.50, metal=0.12, emit_scale=0.14),
        "bogie": make_pbr_mat("C851E_NEL_Bogie", (0.054, 0.060, 0.072), rough=0.58, metal=0.28, emit_scale=0.14),
        "wheel": make_pbr_mat("C851E_NEL_Wheel", (0.36, 0.39, 0.44), rough=0.28, metal=0.62, emit_scale=0.15),
        "gang_out": make_pbr_mat("C851E_NEL_GangOut", (0.074, 0.080, 0.094), rough=0.82, metal=0.02, emit_scale=0.14),
        "gang_in": make_pbr_mat("C851E_NEL_GangIn", (0.048, 0.052, 0.062), rough=0.90, metal=0.02, emit_scale=0.14),
        # Vivid emissive LEDs & crisp tiny LTA/SBST micro-emblems
        "headlight": make_pbr_mat("C851E_NEL_Headlight", (1.0, 0.96, 0.84), rough=0.08, metal=0.02, emit_scale=3.4, emit_rgb=(1.0, 0.95, 0.78)),
        "taillight": make_pbr_mat("C851E_NEL_Taillight", (0.92, 0.025, 0.025), rough=0.12, metal=0.02, emit_scale=2.2, emit_rgb=(1.0, 0.02, 0.02)),
        "led_orange": make_pbr_mat("C851E_NEL_LedOrange", (1.0, 0.36, 0.015), rough=0.14, metal=0.02, emit_scale=2.1, emit_rgb=(1.0, 0.34, 0.01)),
        "door_led": make_pbr_mat("C851E_NEL_DoorLed", (0.98, 0.24, 0.04), rough=0.18, metal=0.02, emit_scale=1.6),
        "lta_red": make_pbr_mat("C851E_NEL_LtaRed", (0.76, 0.035, 0.055), rough=0.28, metal=0.04, emit_scale=0.18),
        "lta_blue": make_pbr_mat("C851E_NEL_LtaBlue", (0.035, 0.11, 0.46), rough=0.28, metal=0.04, emit_scale=0.16),
    }


# ---------------------------------------------------------------------------
# Lean, Clean BMesh Geometry Helpers
# ---------------------------------------------------------------------------
def add_quad(bm, v0, v1, v2, v3, mat_idx: int, smooth=False):
    verts = []
    for v in (v0, v1, v2, v3):
        if v not in verts:
            verts.append(v)
    if len(verts) < 3:
        return None
    try:
        f = bm.faces.new(verts)
        f.material_index = mat_idx
        f.smooth = smooth
        return f
    except ValueError:
        return None


def add_box(bm, x0, x1, y0, y1, z0, z1, mat_idx: int, bevel=0.0, segs=1, smooth=False):
    xa, xb = min(x0, x1), max(x0, x1)
    ya, yb = min(y0, y1), max(y0, y1)
    za, zb = min(z0, z1), max(z0, z1)
    if xb - xa < 1e-5 or yb - ya < 1e-5 or zb - za < 1e-5:
        return
    if bevel <= 0.0:
        vs = [
            bm.verts.new((xa, ya, za)),
            bm.verts.new((xb, ya, za)),
            bm.verts.new((xb, yb, za)),
            bm.verts.new((xa, yb, za)),
            bm.verts.new((xa, ya, zb)),
            bm.verts.new((xb, ya, zb)),
            bm.verts.new((xb, yb, zb)),
            bm.verts.new((xa, yb, zb)),
        ]
        for idx in (
            (0, 3, 2, 1),
            (4, 5, 6, 7),
            (0, 1, 5, 4),
            (2, 3, 7, 6),
            (0, 4, 7, 3),
            (1, 2, 6, 5),
        ):
            f = bm.faces.new([vs[i] for i in idx])
            f.material_index = mat_idx
            f.smooth = smooth
        return

    b = min(bevel, (xb - xa) * 0.44, (yb - ya) * 0.44, (zb - za) * 0.44)
    cx, cy, cz = (xa + xb) * 0.5, (ya + yb) * 0.5, (za + zb) * 0.5
    mat = mathutils.Matrix.Translation((cx, cy, cz)) @ mathutils.Matrix.Diagonal((xb - xa, yb - ya, zb - za, 1.0))
    ret = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    cverts = ret["verts"]
    cedges = list({e for v in cverts for e in v.link_edges})
    cfaces = list({f for v in cverts for f in v.link_faces})
    for f in cfaces:
        f.material_index = mat_idx
        f.smooth = smooth
    bev = bmesh.ops.bevel(
        bm,
        geom=cedges,
        offset=b,
        segments=segs,
        profile=0.55,
        affect="EDGES",
        clamp_overlap=True,
    )
    for f in bev["faces"]:
        f.material_index = mat_idx
        f.smooth = segs >= 2 or smooth


def add_cylinder(bm, p0: mathutils.Vector, p1: mathutils.Vector, r0: float, r1: float, segs: int, mat_idx: int, cap=True):
    vec = p1 - p0
    length = vec.length
    if length < 1e-5:
        return
    mid = (p0 + p1) * 0.5
    quat = vec.to_track_quat("Z", "X")
    mat = mathutils.Matrix.Translation(mid) @ quat.to_matrix().to_4x4()
    ret = bmesh.ops.create_cone(
        bm,
        cap_ends=cap,
        cap_tris=False,
        segments=segs,
        radius1=r0,
        radius2=r1,
        depth=length,
        matrix=mat,
    )
    for v in ret["verts"]:
        for f in v.link_faces:
            f.material_index = mat_idx
            f.smooth = (len(f.verts) == 4)


def add_strut(bm, p0: mathutils.Vector, p1: mathutils.Vector, wx: float, wz: float, mat_idx: int):
    vec = p1 - p0
    length = vec.length
    if length < 1e-5:
        return
    mid = (p0 + p1) * 0.5
    quat = vec.to_track_quat("Y", "Z")
    mat = mathutils.Matrix.Translation(mid) @ quat.to_matrix().to_4x4() @ mathutils.Matrix.Diagonal((wx, length, wz, 1.0))
    ret = bmesh.ops.create_cube(bm, size=1.0, matrix=mat)
    for v in ret["verts"]:
        for f in v.link_faces:
            f.material_index = mat_idx
            f.smooth = False


def add_raked_side_panel(bm, side: int, y0: float, y1: float, z0: float, z1: float, offset_out: float, thickness: float, mat_idx: int, corner_cut=0.0):
    """Solid panel conforming strictly to straight raked side contour `profile_x_at_z(z)`."""
    if corner_cut <= 0.0:
        pts_2d = [(y0, z0), (y1, z0), (y1, z1), (y0, z1)]
    else:
        c = min(corner_cut, (y1 - y0) * 0.35, (z1 - z0) * 0.35)
        c2 = c * 0.38
        pts_2d = [
            (y0 + c, z0),
            (y1 - c, z0),
            (y1 - c2, z0 + c2),
            (y1, z0 + c),
            (y1, z1 - c),
            (y1 - c2, z1 - c2),
            (y1 - c, z1),
            (y0 + c, z1),
            (y0 + c2, z1 - c2),
            (y0, z1 - c),
            (y0, z0 + c),
            (y0 + c2, z0 + c2),
        ]

    front_vs = []
    back_vs = []
    for py, pz in pts_2d:
        bx = profile_x_at_z(pz)
        front_vs.append(bm.verts.new((side * (bx + offset_out), py, pz)))
        back_vs.append(bm.verts.new((side * (bx + offset_out - thickness), py, pz)))

    n = len(pts_2d)
    try:
        ff = bm.faces.new(front_vs if side > 0 else list(reversed(front_vs)))
        ff.material_index = mat_idx
        ff.smooth = False
    except ValueError:
        pass
    for i in range(n):
        ni = (i + 1) % n
        if side > 0:
            add_quad(bm, front_vs[i], back_vs[i], back_vs[ni], front_vs[ni], mat_idx, smooth=False)
        else:
            add_quad(bm, front_vs[ni], back_vs[ni], back_vs[i], front_vs[i], mat_idx, smooth=False)


def add_curved_cheek_window(bm, side: int, t0: float, t1: float, z0: float, z1: float, offset_out: float, thickness: float, mat_idx: int, segs=4):
    """Sleek swept cab side observation window hugging the curved G1 tapered front cheek."""
    front = []
    back = []
    for iz in range(3):
        fz = iz / 2.0
        pz = z0 + (z1 - z0) * fz
        rf = []
        rb = []
        for it in range(segs + 1):
            ft = it / segs
            tt = t0 + (t1 - t0) * ft
            # Smoothly taper top/bottom corner height slightly at front edge (t0)
            p = nose_side_point(side, tt, pz)
            # Approximate local outward normal along cheek
            pt_next = nose_side_point(side, min(1.0, tt + 0.02), pz)
            pt_prev = nose_side_point(side, max(0.0, tt - 0.02), pz)
            ty = (pt_next - pt_prev).normalized()
            tz = mathutils.Vector((0.0, 0.0, 1.0))
            n = ty.cross(tz).normalized()
            if n.x * side < 0:
                n = -n
            rf.append(bm.verts.new(p + n * offset_out))
            rb.append(bm.verts.new(p + n * (offset_out - thickness)))
        front.append(rf)
        back.append(rb)

    for iz in range(2):
        for it in range(segs):
            if side > 0:
                add_quad(bm, front[iz][it], front[iz][it + 1], front[iz + 1][it + 1], front[iz + 1][it], mat_idx, smooth=True)
            else:
                add_quad(bm, front[iz][it + 1], front[iz][it], front[iz + 1][it], front[iz + 1][it + 1], mat_idx, smooth=True)
    for it in range(segs):
        if side > 0:
            add_quad(bm, back[0][it], back[0][it + 1], front[0][it + 1], front[0][it], mat_idx, smooth=False)
            add_quad(bm, front[2][it], front[2][it + 1], back[2][it + 1], back[2][it], mat_idx, smooth=False)
        else:
            add_quad(bm, back[0][it + 1], back[0][it], front[0][it], front[0][it + 1], mat_idx, smooth=False)
            add_quad(bm, front[2][it + 1], front[2][it], back[2][it], back[2][it + 1], mat_idx, smooth=False)
    for iz in range(2):
        if side > 0:
            add_quad(bm, back[iz][0], front[iz][0], front[iz + 1][0], back[iz + 1][0], mat_idx, smooth=False)
            add_quad(bm, front[iz][segs], back[iz][segs], back[iz + 1][segs], front[iz + 1][segs], mat_idx, smooth=False)
        else:
            add_quad(bm, front[iz][0], back[iz][0], back[iz + 1][0], front[iz + 1][0], mat_idx, smooth=False)
            add_quad(bm, back[iz][segs], front[iz][segs], front[iz + 1][segs], back[iz + 1][segs], mat_idx, smooth=False)


def add_nose_patch(bm, x0, x1, z0, z1, offset_out, thickness, mat_idx, segs_x=4, segs_z=2, z_tilt_outer=0.0, arch_top=0.0, corner_r=0.0, smooth=True):
    """
    Watertight curved solid patch hugging `nose_point_xz(x, z)` along its exact outward normal,
    with optional outer upsweep (`z_tilt_outer`), top parabolic arch (`arch_top`), and smooth
    rounded corners (`corner_r` via smooth cubic falloff).
    """
    front = []
    back = []
    xc = 0.5 * (x0 + x1)
    xh = max(1e-4, 0.5 * (x1 - x0))
    for iz in range(segs_z + 1):
        fz = iz / segs_z
        rf = []
        rb = []
        for ix in range(segs_x + 1):
            fx = ix / segs_x
            px = x0 + (x1 - x0) * fx
            uc = (px - xc) / xh  # -1..+1
            outer_t = (abs(px) - min(abs(x0), abs(x1))) / max(1e-4, max(abs(x0), abs(x1)) - min(abs(x0), abs(x1)))
            pz0 = z0 + z_tilt_outer * outer_t
            pz1 = z1 + z_tilt_outer * outer_t + arch_top * (1.0 - uc * uc)
            if corner_r > 0.0:
                # Smooth superellipse corner inset (no V-notch!)
                au = abs(uc)
                if au > 0.55:
                    et = (au - 0.55) / 0.45
                    inset = corner_r * (1.0 - math.sqrt(max(0.0, 1.0 - et * et)))
                    pz0 += inset
                    pz1 -= inset
            pz = pz0 + (pz1 - pz0) * fz
            p = nose_point_xz(px, pz)
            n = nose_normal_xz(px, pz)
            rf.append(bm.verts.new(p + n * offset_out))
            rb.append(bm.verts.new(p + n * (offset_out - thickness)))
        front.append(rf)
        back.append(rb)

    for iz in range(segs_z):
        for ix in range(segs_x):
            add_quad(bm, front[iz][ix], front[iz][ix + 1], front[iz + 1][ix + 1], front[iz + 1][ix], mat_idx, smooth=smooth)
    for ix in range(segs_x):
        add_quad(bm, back[0][ix], back[0][ix + 1], front[0][ix + 1], front[0][ix], mat_idx, smooth=False)
        add_quad(bm, front[segs_z][ix], front[segs_z][ix + 1], back[segs_z][ix + 1], back[segs_z][ix], mat_idx, smooth=False)
    for iz in range(segs_z):
        add_quad(bm, back[iz][0], front[iz][0], front[iz + 1][0], back[iz + 1][0], mat_idx, smooth=False)
        add_quad(bm, front[iz][segs_x], back[iz][segs_x], back[iz + 1][segs_x], front[iz + 1][segs_x], mat_idx, smooth=False)


def add_nose_disc(bm, cx: float, cz: float, rx: float, rz: float, offset_out: float, depth: float, segs: int, mat_idx: int):
    """Circular/oval projector LED lens or chrome reflector ring flush on the curved cab nose."""
    pc = nose_point_xz(cx, cz)
    nc = nose_normal_xz(cx, cz)
    tx = mathutils.Vector((0.0, 0.0, 1.0)).cross(nc)
    if tx.length < 1e-5:
        tx = mathutils.Vector((1.0, 0.0, 0.0))
    tx.normalize()
    tz = nc.cross(tx).normalized()

    fring, bring = [], []
    for i in range(segs):
        ang = 2.0 * math.pi * i / segs
        pt = pc + tx * (rx * math.cos(ang)) + tz * (rz * math.sin(ang))
        fring.append(bm.verts.new(pt + nc * offset_out))
        bring.append(bm.verts.new(pt + nc * (offset_out - depth)))
    try:
        ff = bm.faces.new(fring)
        ff.material_index = mat_idx
        ff.smooth = False
    except ValueError:
        pass
    for i in range(segs):
        ni = (i + 1) % segs
        add_quad(bm, fring[i], bring[i], bring[ni], fring[ni], mat_idx, smooth=True)


# ---------------------------------------------------------------------------
# Carbody Shell & G1-Continuous Aerodynamic Metropolis Nose
# ---------------------------------------------------------------------------
def build_closed_profile():
    loop = list(HALF_PROFILE)
    for x, z, band in reversed(HALF_PROFILE[1:-1]):
        loop.append((-x, z, band))
    return loop


def side_band_mat(za: float, zb: float) -> str:
    """Authentic LTA standard block livery for C851E (North East Line)."""
    zm = 0.5 * (za + zb)
    if zm < 0.865:
        return "skirt"
    if zm < 1.480:
        return "purple"     # vibrant royal NEL purple lower body block
    if zm < 1.700:
        return "white"      # crisp satin pearl-white waist beltline
    if zm < 2.880:
        return "obsidian"   # continuous gloss-black panoramic window ribbon
    if zm < 3.095:
        return "white"      # crisp pearl-white curved cantrail header
    return "roof"           # sleek metallic satin aluminum-grey barrel roof


def build_carbody_shell(bm, is_cab: bool, mi: dict):
    profile = build_closed_profile()
    n_prof = len(profile)
    n_half = len(HALF_PROFILE)  # 19 points: 0 (bottom center) .. 18 (top center)

    rings = []
    if is_cab:
        # 7 G1-continuous quarter-ellipse longitudinal loft stations for smooth molded fiberglass cheeks!
        nose_steps = 7
        for s in range(nose_steps):
            t = s / nose_steps
            rv = []
            for idx, (px, pz, band) in enumerate(profile):
                if idx == 0 or idx == n_half - 1:
                    side = 0
                elif idx < n_half:
                    side = 1
                else:
                    side = -1
                if side == 0:
                    p_front = nose_cap_point(0.0, pz)
                    ang = t * (math.pi * 0.5)
                    ease_w = math.sin(ang) ** 0.78
                    ease_y = 1.0 - (math.cos(ang) ** 1.62)
                    y_pos = p_front.y * (1.0 - ease_y) + CAB_NOSE_JOIN_Y * ease_y
                    z_pos = p_front.z * (1.0 - ease_w) + pz * ease_w
                    rv.append(bm.verts.new((0.0, y_pos, z_pos)))
                else:
                    rv.append(bm.verts.new(nose_side_point(side, t, pz)))
            rings.append(rv)

        # Lean straight carbody (no redundant interior rings!) + subtle rounded rear bevel edge
        body_ys = [CAB_NOSE_JOIN_Y, CAB_REAR_BODY_Y - 0.14, CAB_REAR_BODY_Y]
        for idx_y, yp in enumerate(body_ys):
            is_end = (idx_y == len(body_ys) - 1)
            sc = 0.986 if is_end else 1.0
            rv = [
                bm.verts.new((px * sc, yp, pz - (0.035 if is_end and band == "roof" else 0.0)))
                for px, pz, band in profile
            ]
            rings.append(rv)
    else:
        body_ys = [-MID_END_BODY_Y, -MID_END_BODY_Y + 0.14, MID_END_BODY_Y - 0.14, MID_END_BODY_Y]
        for idx_y, yp in enumerate(body_ys):
            is_end = idx_y in (0, len(body_ys) - 1)
            sc = 0.986 if is_end else 1.0
            rv = [
                bm.verts.new((px * sc, yp, pz - (0.035 if is_end and band == "roof" else 0.0)))
                for px, pz, band in profile
            ]
            rings.append(rv)

    # Connect loft rings
    for r_idx in range(len(rings) - 1):
        r0 = rings[r_idx]
        r1 = rings[r_idx + 1]
        in_nose = is_cab and r_idx < 7
        for i in range(n_prof):
            ni = (i + 1) % n_prof
            za, ba = profile[i][1], profile[i][2]
            zb, bb = profile[ni][1], profile[ni][2]
            mkey = side_band_mat(za, zb)
            smooth_f = (ba in ("roof", "skirt", "purple") or bb == "roof" or in_nose)
            add_quad(bm, r0[i], r0[ni], r1[ni], r1[i], mi[mkey], smooth=smooth_f)

    # Cap front end
    front_ring = rings[0]
    if is_cab:
        # 12-column double-curved fiberglass front nose cap stitched seamlessly to `front_ring`!
        # Row 10 (visor top) and Row 11 (white brow) warp smoothly upward toward center to form
        # an authentic, razor-smooth arched Metropolis visor eyebrow with ZERO stair-step notches!
        n_cols = 12
        grid = []
        for row in range(n_half):
            _, z_raw, _ = HALF_PROFILE[row]
            if row == 0 or row == n_half - 1:
                pole = front_ring[row]
                grid.append([pole] * (n_cols + 1))
                continue
            r_vert = front_ring[row]
            l_vert = front_ring[n_prof - row]
            row_vs = [l_vert]
            for c in range(1, n_cols):
                xn = -1.0 + 2.0 * (c / n_cols)
                arch_factor = 1.0 - xn * xn  # 0 at outer corners, 1 at nose center
                z_eval = z_raw
                if row == 10:
                    z_eval = z_raw + 0.080 * arch_factor  # silky arched obsidian visor top!
                elif row == 11:
                    z_eval = z_raw + 0.055 * arch_factor
                elif row == 12:
                    z_eval = z_raw + 0.030 * arch_factor
                elif row == 7:
                    z_eval = z_raw - 0.030 * arch_factor  # subtle graceful smile curve at windscreen sill!
                row_vs.append(bm.verts.new(nose_cap_point(xn, z_eval)))
            row_vs.append(r_vert)
            grid.append(row_vs)

        # Assign row-clean materials strictly by profile row band (ZERO jagged stair steps!)
        for row in range(n_half - 1):
            if row <= 2:
                base_mkey = "skirt"
            elif row <= 5:
                base_mkey = "purple"
            elif row == 6:
                base_mkey = "white"
            elif row <= 9:
                base_mkey = "obsidian"
            elif row <= 11:
                base_mkey = "white"
            else:
                base_mkey = "roof"
            for c in range(n_cols):
                v00 = grid[row][c]
                v01 = grid[row][c + 1]
                v11 = grid[row + 1][c + 1]
                v10 = grid[row + 1][c]
                mkey = base_mkey
                # Dark coupler pocket recess right at bottom center of purple apron
                if row == 3 and 4 <= c <= 7:
                    mkey = "skirt"
                add_quad(bm, v00, v01, v11, v10, mi[mkey], smooth=True)
    else:
        try:
            ff = bm.faces.new(list(reversed(front_ring)))
            ff.material_index = mi["skirt"]
            ff.smooth = False
        except ValueError:
            pass

    # Cap rear bulkhead
    rear_ring = rings[-1]
    try:
        fr = bm.faces.new(rear_ring)
        fr.material_index = mi["skirt"]
        fr.smooth = False
    except ValueError:
        pass


# ---------------------------------------------------------------------------
# Authentic Sculpted Alstom Metropolis C851E (NEL) Front Cab Details
# ---------------------------------------------------------------------------
def add_cab_front_details(bm, mi: dict):
    # 1. Panoramic 3-pane curved wraparound glossy dark-tinted front windscreen
    #    High smoothness (`segs_x=6`, cubic corner radius) so every corner reads like automotive glass!
    add_nose_patch(bm, -0.405, 0.405, 1.745, 2.790, 0.017, 0.024, mi["windshield"], segs_x=6, segs_z=3, arch_top=0.038, corner_r=0.045, smooth=True)
    for s in (-1, 1):
        xa, xb = sorted((s * 0.478, s * 1.135))
        add_nose_patch(bm, xa, xb, 1.768, 2.765, 0.016, 0.024, mi["windshield"], segs_x=6, segs_z=3, arch_top=0.018, corner_r=0.058, smooth=True)

    # 2. Sleek hairline vertical emergency detrainment ramp door perimeter seams & hardware
    for sx in (-0.442, 0.442):
        add_nose_patch(bm, sx - 0.0085, sx + 0.0085, 0.885, 2.845, 0.011, 0.016, mi["seam"], segs_x=1, segs_z=7, smooth=False)
    add_nose_patch(bm, -0.442, 0.442, 2.838, 2.856, 0.011, 0.016, mi["seam"], segs_x=4, segs_z=1, arch_top=0.030, smooth=False)
    add_nose_patch(bm, -0.442, 0.442, 0.882, 0.902, 0.011, 0.016, mi["seam"], segs_x=4, segs_z=1, smooth=False)
    # Recessed lower ramp hinges & slim emergency release latch recess
    for hx in (-0.30, 0.30):
        add_nose_patch(bm, hx - 0.036, hx + 0.036, 0.955, 0.995, 0.016, 0.018, mi["bogie"], segs_x=1, segs_z=1, smooth=False)
    add_nose_patch(bm, -0.092, 0.092, 1.335, 1.378, 0.014, 0.018, mi["seam"], segs_x=2, segs_z=1, smooth=False)
    add_nose_patch(bm, -0.062, 0.062, 1.348, 1.366, 0.019, 0.012, mi["chrome"], segs_x=1, segs_z=1, smooth=False)

    # 3. Authentic compact glowing warm-orange LED run-number display (top of viewer's left windscreen!)
    #    Viewing from -Y looking toward +Y: viewer's left is -X (train's right). NOT a giant centered bar!
    add_nose_patch(bm, -0.90, -0.54, 2.595, 2.705, 0.022, 0.016, mi["seam"], segs_x=2, segs_z=1, smooth=False)
    add_nose_patch(bm, -0.875, -0.565, 2.613, 2.687, 0.026, 0.012, mi["led_orange"], segs_x=2, segs_z=1, smooth=False)

    # 4. Single pantograph windscreen wiper parked diagonally on central emergency door glass
    w_pts = []
    for k in range(4):
        fk = k / 3.0
        wx = -0.10 + 0.34 * fk
        wz = 1.71 + 0.64 * fk
        w_pts.append(nose_point_xz(wx, wz) + nose_normal_xz(wx, wz) * 0.028)
    p_hub = nose_point_xz(-0.10, 1.70)
    n_hub = nose_normal_xz(-0.10, 1.70)
    add_cylinder(bm, p_hub - n_hub * 0.01, p_hub + n_hub * 0.036, 0.024, 0.020, 8, mi["seam"])
    for k in range(3):
        add_strut(bm, w_pts[k], w_pts[k + 1], 0.017, 0.015, mi["seam"])
    b0 = nose_point_xz(0.14, 1.94) + nose_normal_xz(0.14, 1.94) * 0.026
    b1 = nose_point_xz(0.30, 2.56) + nose_normal_xz(0.30, 2.56) * 0.026
    add_strut(bm, b0, b1, 0.014, 0.012, mi["seam"])

    # 5. Authentic compact Land Transport Authority (LTA) logo badge centered on white beltline
    add_nose_patch(bm, -0.130, 0.130, 1.522, 1.612, 0.012, 0.016, mi["white"], segs_x=2, segs_z=1, smooth=False)
    add_nose_patch(bm, -0.110, -0.018, 1.540, 1.594, 0.017, 0.012, mi["lta_red"], segs_x=1, segs_z=1, smooth=False)
    add_nose_patch(bm, -0.008, 0.110, 1.540, 1.594, 0.017, 0.012, mi["lta_blue"], segs_x=1, segs_z=1, smooth=False)

    # Compact silver trainset number plaque (e.g. "7087") tucked neatly on lower-left emergency door
    add_nose_patch(bm, -0.34, -0.16, 1.08, 1.138, 0.013, 0.014, mi["chrome"], segs_x=1, segs_z=1, smooth=False)

    # 6. Sleek curved brushed-chrome pinstripe dividing white waist from deep royal purple apron
    add_nose_patch(bm, -1.24, 1.24, 1.466, 1.494, 0.010, 0.018, mi["chrome"], segs_x=10, segs_z=1, smooth=True)
    # Subtle deep-purple bumper contour crease wrapping around both lower cheeks
    add_nose_patch(bm, -1.21, 1.21, 1.000, 1.040, 0.009, 0.018, mi["purple_trim"], segs_x=10, segs_z=1, smooth=True)

    # 7. Signature Alstom Metropolis C851E (NEL) Sculpted Upswept Cheek Headlight & Taillight Pods!
    for s in (-1, 1):
        xa, xb = sorted((s * 0.54, s * 1.15))
        add_nose_patch(bm, xa, xb, 1.140, 1.365, 0.014, 0.028, mi["obsidian"], segs_x=5, segs_z=2, z_tilt_outer=0.078, corner_r=0.052, smooth=True)
        ia, ib = sorted((s * 0.57, s * 1.12))
        add_nose_patch(bm, ia, ib, 1.162, 1.342, 0.021, 0.018, mi["grille"], segs_x=4, segs_z=1, z_tilt_outer=0.072, corner_r=0.040, smooth=True)

        # Outer low-beam LED projector (chrome reflector ring + blazing warm-white lens)
        ox, oz = s * 0.995, 1.302
        add_nose_disc(bm, ox, oz, 0.076, 0.066, 0.028, 0.022, 12, mi["chrome"])
        add_nose_disc(bm, ox, oz, 0.056, 0.049, 0.034, 0.016, 12, mi["headlight"])

        # Center high-beam LED projector
        mx, mz = s * 0.822, 1.276
        add_nose_disc(bm, mx, mz, 0.064, 0.056, 0.028, 0.022, 12, mi["chrome"])
        add_nose_disc(bm, mx, mz, 0.046, 0.040, 0.034, 0.016, 12, mi["headlight"])

        # Inner vivid ruby-red LED taillight / marker cluster
        tx, tz = s * 0.658, 1.248
        add_nose_disc(bm, tx, tz, 0.054, 0.052, 0.028, 0.022, 10, mi["chrome"])
        add_nose_disc(bm, tx, tz, 0.039, 0.038, 0.034, 0.016, 10, mi["taillight"])

    # 8. Mounted stainless shunter grab-rails flanking lower emergency door with proper standoff returns
    for s in (-1, 1):
        gx = s * 0.495
        p_lo_w = nose_point_xz(gx, 0.915)
        p_hi_w = nose_point_xz(gx, 1.075)
        n_lo = nose_normal_xz(gx, 0.915)
        n_hi = nose_normal_xz(gx, 1.075)
        p_lo = p_lo_w + n_lo * 0.026
        p_hi = p_hi_w + n_hi * 0.026
        add_cylinder(bm, p_lo, p_hi, 0.0095, 0.0095, 6, mi["chrome"])
        add_cylinder(bm, p_lo_w - n_lo * 0.006, p_lo, 0.0085, 0.0085, 6, mi["chrome"])
        add_cylinder(bm, p_hi_w - n_hi * 0.006, p_hi, 0.0085, 0.0085, 6, mi["chrome"])

    # 9. Swept-back, tucked dark satin-charcoal obstacle deflector / cowcatcher plow
    #    Positioned athletically behind the rounded lower purple bumper lip (no bulky flat slab!)
    for s in (-1, 1):
        x_in = s * 0.34
        x_out = s * 1.12
        y_top_in = CAB_NOSE_TIP_Y + 0.30
        y_top_out = CAB_NOSE_TIP_Y + 0.72
        y_bot_in = CAB_NOSE_TIP_Y + 0.48
        y_bot_out = CAB_NOSE_TIP_Y + 0.88
        y_back = CAB_NOSE_TIP_Y + 1.15
        z_bot = 0.25
        z_top = FLOOR_Z + 0.05
        vs = [
            bm.verts.new((x_in, y_bot_in, z_bot)),
            bm.verts.new((x_out, y_bot_out, z_bot)),
            bm.verts.new((x_out, y_back, z_bot)),
            bm.verts.new((x_in, y_back, z_bot)),
            bm.verts.new((x_in, y_top_in, z_top)),
            bm.verts.new((x_out, y_top_out, z_top)),
            bm.verts.new((x_out, y_back, z_top)),
            bm.verts.new((x_in, y_back, z_top)),
        ]
        for idx in (
            (0, 1, 5, 4),
            (1, 2, 6, 5),
            (2, 3, 7, 6),
            (3, 0, 4, 7),
            (4, 5, 6, 7),
            (0, 3, 2, 1),
        ):
            seq = idx if s > 0 else tuple(reversed(idx))
            add_quad(bm, vs[seq[0]], vs[seq[1]], vs[seq[2]], vs[seq[3]], mi["skirt"], smooth=False)

    # Dark recessed central coupler bay backing box
    add_box(bm, -0.38, 0.38, CAB_NOSE_TIP_Y + 0.24, CAB_NOSE_TIP_Y + 0.82, 0.44, 0.87, mi["bogie"], bevel=0.025)

    # 10. Detailed Scharfenberg Type 10 automatic coupler (exact front-most vertex at -11.855 m!)
    y_head_front = -CAB_HALF_L           # -11.855 m EXACT!
    y_head_back = y_head_front + 0.195   # -11.660 m
    y_shaft_back = CAB_NOSE_TIP_Y + 0.65
    cz = 0.655
    add_cylinder(bm, mathutils.Vector((0.0, y_head_back - 0.02, cz)), mathutils.Vector((0.0, y_shaft_back, cz)), 0.088, 0.098, 8, mi["bogie"])
    add_box(bm, -0.205, 0.205, y_head_front + 0.032, y_head_back, cz - 0.118, cz + 0.118, mi["bogie"], bevel=0.035, segs=1)
    add_box(bm, -0.168, 0.168, y_head_front + 0.015, y_head_front + 0.042, cz - 0.090, cz + 0.090, mi["chrome"], bevel=0.010)
    # Iconic left centering cone protruding to exact -11.855 m + right funnel socket ring
    add_cylinder(bm, mathutils.Vector((-0.082, y_head_front + 0.02, cz)), mathutils.Vector((-0.082, y_head_front, cz)), 0.040, 0.017, 8, mi["wheel"])
    add_cylinder(bm, mathutils.Vector((0.082, y_head_front + 0.02, cz)), mathutils.Vector((0.082, y_head_front + 0.002, cz)), 0.042, 0.034, 8, mi["seam"])
    # Under-hung multi-pin electrical contact box (E-coupler cover)
    add_box(bm, -0.155, 0.155, y_head_front + 0.03, y_head_back - 0.02, cz - 0.205, cz - 0.112, mi["grille"], bevel=0.012)
    add_box(bm, -0.130, 0.130, y_head_front + 0.022, y_head_front + 0.036, cz - 0.186, cz - 0.130, mi["chrome"])
    # Under-nose CBTC/ATC balise antenna plate
    add_box(bm, -0.44, 0.44, CAB_NOSE_TIP_Y + 1.18, CAB_NOSE_TIP_Y + 1.76, 0.25, 0.34, mi["grille"])


# ---------------------------------------------------------------------------
# Side Doors (4 Double Plug Doors/Side + Gap Reducers) & Panoramic Windows
# ---------------------------------------------------------------------------
def add_side_doors_and_windows(bm, is_cab: bool, mi: dict):
    y_min = (CAB_NOSE_JOIN_Y + 0.36) if is_cab else (-MID_END_BODY_Y + 0.56)
    y_max = (CAB_REAR_BODY_Y - 0.56) if is_cab else (MID_END_BODY_Y - 0.56)
    span = y_max - y_min
    n_doors = 4
    door_w = 1.64
    bay_step = span / n_doors
    door_centers = [y_min + (i + 0.5) * bay_step for i in range(n_doors)]

    for side in (-1, 1):
        # 1. Flush double sliding passenger plug doors (4 per side)
        for dy in door_centers:
            hw = door_w * 0.5
            add_raked_side_panel(bm, side, dy - hw, dy + hw, 1.700, 2.885, 0.010, 0.018, mi["door_upper"])
            add_raked_side_panel(bm, side, dy - hw, dy + hw, 1.480, 1.700, 0.010, 0.018, mi["door_white"])
            add_raked_side_panel(bm, side, dy - hw, dy + hw, 0.875, 1.480, 0.010, 0.018, mi["purple"])

            # Crisp dark vertical perimeter seals & center rubber parting-line seal
            for sy, sw in ((dy - hw, 0.020), (dy, 0.024), (dy + hw, 0.020)):
                add_raked_side_panel(bm, side, sy - sw, sy + sw, 0.870, 2.900, 0.015, 0.012, mi["seam"])
            add_raked_side_panel(bm, side, dy - hw - 0.01, dy + hw + 0.01, 2.880, 2.908, 0.015, 0.012, mi["seam"])

            # Twin tall rounded-corner tinted door glass panes
            for leaf in (-1, 1):
                ly = dy + leaf * (hw * 0.50)
                lw = hw * 0.345
                add_raked_side_panel(bm, side, ly - lw, ly + lw, 1.825, 2.750, 0.016, 0.012, mi["glass"], corner_cut=0.068)

            # External amber-orange door-status LED indicator centered on white cantrail header
            add_raked_side_panel(bm, side, dy - 0.082, dy + 0.082, 2.942, 3.000, 0.015, 0.012, mi["seam"])
            add_raked_side_panel(bm, side, dy - 0.062, dy + 0.062, 2.954, 2.988, 0.020, 0.008, mi["door_led"])

            # Signature C851E (NEL) protruding rubber platform-gap reducer at lower doorway sill
            gx0 = profile_x_at_z(0.855)
            add_box(bm, side * (gx0 - 0.02), side * (gx0 + 0.046), dy - hw + 0.04, dy + hw - 0.04, 0.818, 0.866, mi["seam"])

        # 2. Wide panoramic rounded-corner tinted passenger saloon windows
        win_spans = []
        w_start = y_min + 0.16
        w_first_end = door_centers[0] - door_w * 0.5 - 0.25
        if w_first_end - w_start > 0.62:
            win_spans.append((w_start, w_first_end, False))
        for i in range(n_doors - 1):
            wa = door_centers[i] + door_w * 0.5 + 0.27
            wb = door_centers[i + 1] - door_w * 0.5 - 0.27
            if wb - wa > 0.70:
                win_spans.append((wa, wb, True))
        w_last_start = door_centers[-1] + door_w * 0.5 + 0.25
        w_end = y_max - 0.16
        if w_end - w_last_start > 0.62:
            win_spans.append((w_last_start, w_end, False))

        for wa, wb, has_mullion in win_spans:
            add_raked_side_panel(bm, side, wa, wb, 1.825, 2.760, 0.014, 0.014, mi["glass"], corner_cut=0.075)
            if has_mullion and (wb - wa) > 1.95:
                ym = 0.5 * (wa + wb)
                add_raked_side_panel(bm, side, ym - 0.030, ym + 0.030, 1.815, 2.770, 0.018, 0.010, mi["obsidian"])

        # 3. Brushed-chrome beltline pinstripe dividing white waist from bold NEL purple lower band
        y_rail0 = CAB_NOSE_JOIN_Y - 0.04 if is_cab else -MID_END_BODY_Y + 0.14
        y_rail1 = CAB_REAR_BODY_Y - 0.14 if is_cab else MID_END_BODY_Y - 0.14
        add_raked_side_panel(bm, side, y_rail0, y_rail1, 1.468, 1.494, 0.012, 0.014, mi["chrome"])
        add_raked_side_panel(bm, side, y_rail0, y_rail1, 0.862, 0.892, 0.008, 0.012, mi["purple_trim"])

        # 4. Swept curved cab side observation window reaching forward into tapered Metropolis cheek!
        if is_cab:
            add_curved_cheek_window(bm, side, 0.28, 0.96, 1.840, 2.745, 0.015, 0.016, mi["windshield"], segs=4)
            # Small straight rear end of cab side window
            add_raked_side_panel(bm, side, CAB_NOSE_JOIN_Y + 0.02, CAB_NOSE_JOIN_Y + 1.00, 1.840, 2.745, 0.014, 0.014, mi["windshield"], corner_cut=0.060)
            # Crisp slender side LTA / SBS Transit emblem plaques on white belt near cab front
            by = CAB_NOSE_JOIN_Y + 0.50
            add_raked_side_panel(bm, side, by - 0.16, by - 0.02, 1.545, 1.640, 0.013, 0.009, mi["lta_red"])
            add_raked_side_panel(bm, side, by + 0.02, by + 0.18, 1.545, 1.640, 0.013, 0.009, mi["lta_blue"])
            # Subtle white trainset ID number tag on royal purple flank below cab window
            add_raked_side_panel(bm, side, by - 0.22, by + 0.22, 1.24, 1.325, 0.012, 0.009, mi["white"])


# ---------------------------------------------------------------------------
# Twin Streamlined HVAC Shrouds + 1.5 kV DC Single-Arm Overhead Pantograph (Mp)
# ---------------------------------------------------------------------------
def add_ribbed_insulator(bm, cx: float, cy: float, z0: float, z1: float, radius: float, ribs: int, mi: dict, segs=8):
    """Lean smooth-shaded ribbed porcelain ceramic HV insulator with metallic end caps."""
    add_cylinder(bm, mathutils.Vector((cx, cy, z0)), mathutils.Vector((cx, cy, z0 + 0.020)), radius * 1.14, radius * 1.04, segs, mi["bogie"])
    add_cylinder(bm, mathutils.Vector((cx, cy, z1 - 0.018)), mathutils.Vector((cx, cy, z1)), radius * 0.90, radius * 0.96, segs, mi["chrome"])
    add_cylinder(bm, mathutils.Vector((cx, cy, z0 + 0.016)), mathutils.Vector((cx, cy, z1 - 0.014)), radius * 0.60, radius * 0.56, segs, mi["insulator"])
    body_h = (z1 - 0.020) - (z0 + 0.022)
    for i in range(ribs):
        zf = z0 + 0.022 + (i + 0.5) * (body_h / ribs)
        add_cylinder(
            bm,
            mathutils.Vector((cx, cy, zf - 0.009)),
            mathutils.Vector((cx, cy, zf + 0.009)),
            radius * 1.08,
            radius * 0.86,
            segs,
            mi["insulator"],
        )


def add_hvac_pod(bm, cy: float, pod_len: float, mi: dict):
    """Streamlined Alstom Metropolis chamfered HVAC shroud hitting exact Z = 3.700 m."""
    hw = 0.96
    hl = pod_len * 0.5
    z_base = ROOF_CROWN_Z - 0.09   # 3.35 m
    z_body = HVAC_CROWN_Z - 0.022  # 3.678 m (louver slats hit exact 3.700 m!)

    add_box(bm, -hw, hw, cy - hl, cy + hl, z_base, z_body, mi["hvac"], bevel=0.115, segs=2, smooth=True)
    # Tapered sleek end fairings front & rear
    for d in (-1, 1):
        ye0 = cy + d * (hl - 0.14)
        ye1 = cy + d * (hl + 0.28)
        pts = [
            bm.verts.new((-hw * 0.82, ye0, z_base + 0.06)),
            bm.verts.new((hw * 0.82, ye0, z_base + 0.06)),
            bm.verts.new((hw * 0.66, ye1, z_base + 0.07)),
            bm.verts.new((-hw * 0.66, ye1, z_base + 0.07)),
            bm.verts.new((-hw * 0.72, ye0, z_body - 0.03)),
            bm.verts.new((hw * 0.72, ye0, z_body - 0.03)),
            bm.verts.new((hw * 0.58, ye1, z_base + 0.14)),
            bm.verts.new((-hw * 0.58, ye1, z_base + 0.14)),
        ]
        for idx in ((0, 1, 2, 3), (4, 7, 6, 5), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)):
            seq = idx if d > 0 else tuple(reversed(idx))
            add_quad(bm, pts[seq[0]], pts[seq[1]], pts[seq[2]], pts[seq[3]], mi["hvac"], smooth=False)

    # Raised metallic exhaust frame rim (top Z = 3.694 m)
    add_box(bm, -hw * 0.78, hw * 0.78, cy - hl * 0.76, cy + hl * 0.76, z_body - 0.01, HVAC_CROWN_Z - 0.006, mi["chrome"])

    # Twin recessed dark louvered condenser fan exhaust bays + slatted bars (top Z = 3.700 m EXACT!)
    for gy_off in (-hl * 0.36, hl * 0.36):
        gy0 = cy + gy_off - hl * 0.29
        gy1 = cy + gy_off + hl * 0.29
        add_box(bm, -hw * 0.68, hw * 0.68, gy0, gy1, HVAC_CROWN_Z - 0.018, HVAC_CROWN_Z - 0.003, mi["grille"])
        add_cylinder(
            bm,
            mathutils.Vector((0.0, cy + gy_off, HVAC_CROWN_Z - 0.012)),
            mathutils.Vector((0.0, cy + gy_off, HVAC_CROWN_Z - 0.002)),
            0.38,
            0.38,
            10,
            mi["bogie"],
        )
        for k in (-1.5, -0.5, 0.5, 1.5):
            sy = cy + gy_off + k * (hl * 0.13)
            add_box(bm, -hw * 0.66, hw * 0.66, sy - 0.020, sy + 0.020, HVAC_CROWN_Z - 0.006, HVAC_CROWN_Z, mi["hvac"])

    # Horizontal louvered side air-intake vents
    for side in (-1, 1):
        vx = side * (hw - 0.012)
        add_box(bm, vx, vx + side * 0.026, cy - hl * 0.66, cy + hl * 0.66, z_base + 0.12, z_body - 0.075, mi["grille"])
        zm = 0.5 * (z_base + 0.12 + z_body - 0.075)
        add_box(bm, vx, vx + side * 0.030, cy - hl * 0.64, cy + hl * 0.64, zm - 0.012, zm + 0.012, mi["chrome"])


def add_nel_pantograph(bm, py: float, mi: dict):
    """
    Authentic 1.5 kV DC single-arm (Z-arm) overhead catenary pantograph assembly
    mounted in the central roof bay of the NEL intermediate motor car (Mp).
    Rises cleanly above the 3.700 m HVAC crown to exact Z = 4.060 m!
    """
    z_roof = ROOF_CROWN_Z - 0.015  # 3.425 m

    # 1. Dark recessed mounting tray + 4 ribbed porcelain ceramic insulators
    add_box(bm, -0.84, 0.84, py - 1.28, py + 1.28, z_roof - 0.04, z_roof + 0.032, mi["roof_well"])
    ins_z0 = z_roof + 0.025
    ins_z1 = ins_z0 + 0.155  # 3.605 m
    for ix in (-0.56, 0.56):
        for iy in (py - 0.66, py + 0.66):
            add_ribbed_insulator(bm, ix, iy, ins_z0, ins_z1, 0.068, ribs=4, mi=mi, segs=8)

    # 2. Welded tubular steel base frame atop the 4 ceramic insulators
    zb = ins_z1 + 0.018  # 3.623 m
    for ix in (-0.56, 0.56):
        add_strut(bm, mathutils.Vector((ix, py - 0.72, zb)), mathutils.Vector((ix, py + 0.72, zb)), 0.056, 0.048, mi["panto_arm"])
    for iy in (py - 0.66, py + 0.04, py + 0.66):
        add_strut(bm, mathutils.Vector((-0.60, iy, zb)), mathutils.Vector((0.60, iy, zb)), 0.052, 0.044, mi["panto_arm"])
    # Main rear transverse pivot bearing cross-tube + clevis brackets
    y_piv = py + 0.50
    add_cylinder(bm, mathutils.Vector((-0.58, y_piv, zb + 0.03)), mathutils.Vector((0.58, y_piv, zb + 0.03)), 0.036, 0.036, 8, mi["bogie"])
    for cx in (-0.18, 0.20):
        add_box(bm, cx - 0.035, cx + 0.035, py + 0.01, py + 0.08, zb - 0.01, zb + 0.065, mi["bogie"])
    # Pneumatic raising actuator cylinder (crimson) & damper rod anchored cleanly to mid cross-bar!
    add_cylinder(bm, mathutils.Vector((-0.18, py + 0.04, zb + 0.035)), mathutils.Vector((-0.18, py + 0.48, zb + 0.035)), 0.046, 0.046, 8, mi["panto_red"])
    add_cylinder(bm, mathutils.Vector((0.20, py + 0.04, zb + 0.035)), mathutils.Vector((0.20, py + 0.48, zb + 0.035)), 0.028, 0.028, 8, mi["chrome"])
    # Copper flexible shunt strap across base pivot
    add_strut(bm, mathutils.Vector((0.0, y_piv + 0.05, zb)), mathutils.Vector((0.0, y_piv + 0.05, zb + 0.08)), 0.044, 0.014, mi["copper"])

    # 3. Articulated Single-Arm (Z-Arm) Linkage
    p_base = mathutils.Vector((0.0, y_piv, zb + 0.04))
    p_knee = mathutils.Vector((0.0, py - 0.68, 3.845))
    add_strut(bm, p_base, p_knee, 0.094, 0.064, mi["panto_arm"])
    add_cylinder(bm, mathutils.Vector((0.18, y_piv - 0.02, zb + 0.055)), mathutils.Vector((0.18, py - 0.65, 3.825)), 0.016, 0.016, 6, mi["chrome"])
    # Transverse elbow knee hinge barrel (crimson-accented Faiveley/Alstom style)
    add_cylinder(bm, mathutils.Vector((-0.34, py - 0.68, 3.845)), mathutils.Vector((0.34, py - 0.68, 3.845)), 0.034, 0.034, 8, mi["panto_red"])

    # Upper twin V-braced frame arms climbing from knee back up to collector head
    y_head = py + 0.14
    z_head = 4.015
    for sx in (-1, 1):
        add_cylinder(bm, mathutils.Vector((sx * 0.28, py - 0.68, 3.845)), mathutils.Vector((sx * 0.44, y_head, z_head)), 0.022, 0.018, 6, mi["panto_arm"])
    add_cylinder(bm, mathutils.Vector((-0.34, py - 0.34, 3.915)), mathutils.Vector((0.34, py - 0.34, 3.915)), 0.014, 0.014, 6, mi["chrome"])
    add_cylinder(bm, mathutils.Vector((-0.28, py - 0.64, 3.852)), mathutils.Vector((0.36, py - 0.12, 3.962)), 0.012, 0.012, 6, mi["chrome"])
    add_cylinder(bm, mathutils.Vector((-0.48, y_head, z_head)), mathutils.Vector((0.48, y_head, z_head)), 0.022, 0.022, 6, mi["bogie"])
    for sx in (-0.42, 0.42):
        add_strut(bm, mathutils.Vector((sx, y_head - 0.14, z_head + 0.018)), mathutils.Vector((sx, y_head + 0.14, z_head + 0.018)), 0.032, 0.024, mi["chrome"])

    # 4. Twin wide overhead contact collector bows (exact peak Z = 4.060 m!)
    z_pan_lo = 4.028
    z_pan_hi = 4.060
    for dy_pan in (-0.115, 0.115):
        yp = y_head + dy_pan
        add_box(bm, -0.84, 0.84, yp - 0.026, yp + 0.026, z_pan_lo - 0.012, z_pan_lo + 0.012, mi["chrome"])
        add_box(bm, -0.80, 0.80, yp - 0.022, yp + 0.022, z_pan_lo + 0.010, z_pan_hi, mi["copper"])
        for sx in (-1, 1):
            h0 = mathutils.Vector((sx * 0.83, yp, z_pan_lo + 0.005))
            h1 = mathutils.Vector((sx * 0.96, yp, z_pan_lo - 0.028))
            h2 = mathutils.Vector((sx * 1.05, yp, z_pan_lo - 0.088))
            add_cylinder(bm, h0, h1, 0.016, 0.014, 6, mi["chrome"])
            add_cylinder(bm, h1, h2, 0.014, 0.010, 6, mi["panto_red"])
    for sx in (-0.82, 0.82):
        add_cylinder(bm, mathutils.Vector((sx, y_head - 0.115, z_pan_lo)), mathutils.Vector((sx, y_head + 0.115, z_pan_lo)), 0.011, 0.011, 6, mi["chrome"])

    # 5. 1.5 kV DC Surge Arrester, Disconnector Box & Twin Roof Busbars on Porcelain Standoff Insulators
    add_ribbed_insulator(bm, -0.82, py + 1.05, z_roof + 0.01, z_roof + 0.25, 0.056, ribs=4, mi=mi, segs=8)
    add_cylinder(bm, mathutils.Vector((-0.82, py + 1.05, z_roof + 0.23)), mathutils.Vector((-0.56, py + 0.66, zb + 0.01)), 0.016, 0.016, 6, mi["copper"])
    add_box(bm, 0.62, 0.96, py - 1.55, py - 1.12, z_roof, z_roof + 0.17, mi["hvac"], bevel=0.022)
    add_ribbed_insulator(bm, 0.78, py - 1.02, z_roof + 0.01, z_roof + 0.18, 0.044, ribs=2, mi=mi, segs=6)
    for bx in (-0.72, 0.72):
        add_cylinder(bm, mathutils.Vector((bx, py - 2.95, z_roof + 0.14)), mathutils.Vector((bx, py + 2.95, z_roof + 0.14)), 0.020, 0.020, 6, mi["copper"])
        for sy in (py - 2.65, py - 1.85, py + 1.85, py + 2.65):
            add_ribbed_insulator(bm, bx, sy, z_roof - 0.01, z_roof + 0.135, 0.034, ribs=2, mi=mi, segs=6)
    add_cylinder(bm, mathutils.Vector((0.56, py - 0.66, zb)), mathutils.Vector((0.72, py - 0.66, z_roof + 0.14)), 0.016, 0.016, 6, mi["copper"])


def add_roof_equipment(bm, is_cab: bool, mi: dict):
    y_start = (CAB_NOSE_JOIN_Y + 0.30) if is_cab else (-MID_END_BODY_Y + 0.38)
    y_end = (CAB_REAR_BODY_Y - 0.38) if is_cab else (MID_END_BODY_Y - 0.38)

    # Dark satin graphite central roof walkway trough (high contrast with silver roof & white HVAC!)
    add_box(bm, -0.92, 0.92, y_start + 0.35, y_end - 0.25, ROOF_CROWN_Z - 0.06, ROOF_CROWN_Z + 0.008, mi["roof_well"])

    # Brushed-silver longitudinal cantrail drip rails / roof rain gutters on both shoulders
    for side in (-1, 1):
        rx = side * 1.24
        add_box(bm, rx - 0.046, rx + 0.046, y_start, y_end, 3.245, 3.315, mi["chrome"])

    # Central low-profile roof cable conduit spine
    add_box(bm, -0.14, 0.14, y_start + 0.5, y_end - 0.3, ROOF_CROWN_Z - 0.01, ROOF_CROWN_Z + 0.050, mi["bogie"])

    if is_cab:
        add_hvac_pod(bm, -3.55, 4.45, mi)
        add_hvac_pod(bm, 5.25, 4.45, mi)

        # Cab front aerodynamic CBTC/TETRA radio antenna pod + twin blade antennas + GPS dome
        ay = CAB_NOSE_JOIN_Y + 1.05
        add_box(bm, -0.58, 0.58, ay - 0.42, ay + 0.42, ROOF_CROWN_Z - 0.04, ROOF_CROWN_Z + 0.095, mi["hvac"], bevel=0.032)
        for ax in (-0.28, 0.28):
            add_box(bm, ax - 0.024, ax + 0.024, ay - 0.18, ay + 0.14, ROOF_CROWN_Z + 0.08, ROOF_CROWN_Z + 0.245, mi["chrome"])
        add_cylinder(bm, mathutils.Vector((0.0, ay + 0.18, ROOF_CROWN_Z + 0.085)), mathutils.Vector((0.0, ay + 0.18, ROOF_CROWN_Z + 0.145)), 0.085, 0.068, 8, mi["white"])

        add_box(bm, -0.62, 0.62, 0.35, 1.55, ROOF_CROWN_Z - 0.03, ROOF_CROWN_Z + 0.115, mi["hvac"], bevel=0.028)
        add_box(bm, -0.52, 0.52, CAB_REAR_BODY_Y - 1.35, CAB_REAR_BODY_Y - 0.65, ROOF_CROWN_Z - 0.03, ROOF_CROWN_Z + 0.09, mi["hvac"], bevel=0.022)
    else:
        add_hvac_pod(bm, -5.85, 4.25, mi)
        add_hvac_pod(bm, 5.85, 4.25, mi)
        add_nel_pantograph(bm, 0.0, mi)

        for ey in (-MID_END_BODY_Y + 0.85, MID_END_BODY_Y - 0.85):
            add_box(bm, -0.46, 0.46, ey - 0.28, ey + 0.28, ROOF_CROWN_Z - 0.03, ROOF_CROWN_Z + 0.085, mi["hvac"], bevel=0.020)


# ---------------------------------------------------------------------------
# Detailed Bogies (8 Beveled 1,435 mm Standard-Gauge Steel Wheels) & Underbody
# ---------------------------------------------------------------------------
def add_beveled_wheel(bm, side: int, cy: float, mi: dict):
    """Flanged & dished railway wheel (segs=16 so bottom vertex hits EXACT Z = 0.000 m!)."""
    cx = side * WHEEL_X
    cz = WHEEL_R  # 0.420 m -> lowest vertex Z = 0.000 m exact!
    # Main beveled steel wheel tread
    add_cylinder(
        bm,
        mathutils.Vector((cx - 0.065, cy, cz)),
        mathutils.Vector((cx + 0.065, cy, cz)),
        WHEEL_R,
        WHEEL_R * 0.985,
        16,
        mi["wheel"],
    )
    # Inner steel flange rim
    fx = cx - side * 0.068
    add_cylinder(bm, mathutils.Vector((fx - 0.015, cy, cz)), mathutils.Vector((fx + 0.015, cy, cz)), WHEEL_R, WHEEL_R, 16, mi["wheel"])
    # Recessed wheel web dish & raised center machined hub boss
    ox = cx + side * 0.066
    add_cylinder(bm, mathutils.Vector((ox, cy, cz)), mathutils.Vector((ox + side * 0.018, cy, cz)), WHEEL_R * 0.72, WHEEL_R * 0.66, 10, mi["bogie"])
    add_cylinder(bm, mathutils.Vector((ox + side * 0.012, cy, cz)), mathutils.Vector((ox + side * 0.042, cy, cz)), 0.135, 0.115, 8, mi["chrome"])


def add_bogies_and_underbody(bm, is_cab: bool, mi: dict):
    bogie_ys = (-6.85, 7.65) if is_cab else (-7.55, 7.55)
    for by in bogie_ys:
        for side in (-1, 1):
            sx = side * 1.07
            add_box(bm, sx - 0.115, sx + 0.115, by - 1.48, by + 1.48, 0.34, 0.62, mi["bogie"], bevel=0.025)
            add_box(bm, sx - 0.13, sx + 0.13, by - 0.56, by + 0.56, 0.25, 0.42, mi["bogie"])
            for ay in (by - 1.12, by + 1.12):
                add_box(bm, sx - 0.165, sx + 0.165, ay - 0.22, ay + 0.22, 0.28, 0.58, mi["bogie"])
                add_box(bm, sx + side * 0.14, sx + side * 0.19, ay - 0.11, ay + 0.11, 0.36, 0.50, mi["wheel"])
            add_cylinder(bm, mathutils.Vector((sx, by, 0.42)), mathutils.Vector((sx, by, FLOOR_Z + 0.04)), 0.24, 0.22, 10, mi["gang_out"])
            add_cylinder(bm, mathutils.Vector((sx + side * 0.13, by - 0.50, 0.52)), mathutils.Vector((sx + side * 0.13, by + 0.50, 0.52)), 0.032, 0.032, 6, mi["chrome"])

        add_box(bm, -0.98, 0.98, by - 0.46, by + 0.46, 0.32, FLOOR_Z + 0.04, mi["bogie"])

        for ay in (by - 1.12, by + 1.12):
            add_cylinder(bm, mathutils.Vector((-0.96, ay, WHEEL_R)), mathutils.Vector((0.96, ay, WHEEL_R)), 0.088, 0.088, 8, mi["bogie"])
            for dx in (-0.36, 0.36):
                add_cylinder(bm, mathutils.Vector((dx - 0.024, ay, WHEEL_R)), mathutils.Vector((dx + 0.024, ay, WHEEL_R)), 0.27, 0.27, 8, mi["wheel"])
            for side in (-1, 1):
                add_beveled_wheel(bm, side, ay, mi)

    # Underbody traction inverter racks, heatsink cooling fins & brake air reservoir tanks
    rack_specs = (
        [(-4.45, -1.65, 1.24, 0.24, "bogie"), (-1.30, 1.45, 1.18, 0.26, "skirt"), (1.85, 4.95, 1.24, 0.24, "bogie")]
        if not is_cab
        else [(-4.15, -1.55, 1.20, 0.26, "skirt"), (-1.15, 1.55, 1.22, 0.25, "bogie"), (1.95, 4.90, 1.20, 0.26, "bogie")]
    )
    for y0, y1, hw, z0, mkey in rack_specs:
        add_box(bm, -hw, hw, y0, y1, z0, FLOOR_Z + 0.04, mi[mkey], bevel=0.03)
        for side in (-1, 1):
            px = side * (hw - 0.01)
            add_box(bm, px, px + side * 0.032, y0 + 0.26, y1 - 0.26, z0 + 0.08, FLOOR_Z - 0.09, mi["grille"])
            for k in range(4):
                fk = (k + 0.5) / 4.0
                ly = (y0 + 0.30) + ((y1 - 0.30) - (y0 + 0.30)) * fk
                add_box(bm, px + side * 0.015, px + side * 0.040, ly - 0.024, ly + 0.024, z0 + 0.10, FLOOR_Z - 0.11, mi["chrome"])

    for side in (-1, 1):
        add_cylinder(bm, mathutils.Vector((side * 1.14, -1.08, 0.38)), mathutils.Vector((side * 1.14, 1.22, 0.38)), 0.135, 0.135, 10, mi["chrome"])


# ---------------------------------------------------------------------------
# Arched 5-Pleat Rubber Accordion Gangway Bellows
# ---------------------------------------------------------------------------
def add_pleated_gangway(bm, y_base: float, direction: float, y_tip_exact: float, mi: dict):
    gw = 1.04
    z_bot = FLOOR_Z + 0.14
    z_eave = 2.74
    z_top = 3.08
    pleats = 5
    steps = pleats * 2
    total_ext = abs(y_tip_exact - y_base)

    def arch_ring(yp: float, sc: float):
        w = gw * sc
        zt = z_eave + (z_top - z_eave) * sc
        zb = z_bot + (1.0 - sc) * 0.10
        pts = [
            (-w, zb),
            (w, zb),
            (w, z_eave),
            (w * 0.86, z_eave + (zt - z_eave) * 0.58),
            (w * 0.52, z_eave + (zt - z_eave) * 0.90),
            (0.0, zt),
            (-w * 0.52, z_eave + (zt - z_eave) * 0.90),
            (-w * 0.86, z_eave + (zt - z_eave) * 0.58),
            (-w, z_eave),
        ]
        return [bm.verts.new((px, yp, pz)) for px, pz in pts]

    rings = []
    for s in range(steps + 1):
        frac = s / steps
        yp = y_base + direction * (frac * total_ext)
        is_outer = (s % 2 == 0)
        sc = 1.0 if is_outer else 0.905
        rings.append((arch_ring(yp, sc), is_outer))

    n = len(rings[0][0])
    for s in range(steps):
        r0, _ = rings[s]
        r1, is_outer = rings[s + 1]
        m = mi["gang_out"] if is_outer else mi["gang_in"]
        for i in range(n):
            ni = (i + 1) % n
            if direction > 0:
                add_quad(bm, r0[i], r0[ni], r1[ni], r1[i], m, smooth=False)
            else:
                add_quad(bm, r0[ni], r0[i], r1[i], r1[ni], m, smooth=False)

    end_ring = rings[-1][0]
    try:
        cap = bm.faces.new(end_ring if direction > 0 else list(reversed(end_ring)))
        cap.material_index = mi["gang_in"]
        cap.smooth = False
    except ValueError:
        pass

    for side in (-1, 1):
        add_box(bm, side * 1.24, side * 1.32, y_base, y_base + direction * 0.22, 0.94, 2.62, mi["seam"])
    add_cylinder(bm, mathutils.Vector((0.0, y_base, 0.64)), mathutils.Vector((0.0, y_tip_exact - direction * 0.04, 0.64)), 0.075, 0.075, 6, mi["bogie"])


# ---------------------------------------------------------------------------
# Build & Export GLB
# ---------------------------------------------------------------------------
def build_and_export(is_cab: bool, out_path: str):
    bpy.ops.wm.read_factory_settings(use_empty=True)

    name = "c851e_nel_cab" if is_cab else "c851e_nel_mid"
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)

    mats = create_materials()
    mat_keys = list(mats.keys())
    mi = {k: i for i, k in enumerate(mat_keys)}
    for k in mat_keys:
        mesh.materials.append(mats[k])

    bm = bmesh.new()
    build_carbody_shell(bm, is_cab, mi)
    add_side_doors_and_windows(bm, is_cab, mi)
    add_roof_equipment(bm, is_cab, mi)
    add_bogies_and_underbody(bm, is_cab, mi)

    if is_cab:
        add_cab_front_details(bm, mi)
        add_pleated_gangway(bm, CAB_REAR_BODY_Y - 0.02, +1.0, CAB_HALF_L, mi)
    else:
        add_pleated_gangway(bm, -MID_END_BODY_Y + 0.02, -1.0, -MID_HALF_L, mi)
        add_pleated_gangway(bm, MID_END_BODY_Y - 0.02, +1.0, MID_HALF_L, mi)

    # Exact wheel tread Z = 0.000 m and centered Y length
    min_z = min(v.co.z for v in bm.verts)
    if abs(min_z) > 1e-6:
        for v in bm.verts:
            v.co.z -= min_z

    min_y = min(v.co.y for v in bm.verts)
    max_y = max(v.co.y for v in bm.verts)
    target_len = CAB_LEN_M if is_cab else MID_LEN_M
    cy = 0.5 * (min_y + max_y)
    sy = target_len / max(1e-4, max_y - min_y)
    if abs(cy) > 1e-5 or abs(sy - 1.0) > 1e-5:
        for v in bm.verts:
            v.co.y = (v.co.y - cy) * sy

    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0005)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()

    # Smooth curved roof/nose + crisp EdgeSplit at 42 degrees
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

    deps = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(deps).to_mesh()
    tri_count = sum(max(1, len(p.vertices) - 2) for p in ev.polygons)
    xs = [v.co.x for v in ev.vertices]
    ys = [v.co.y for v in ev.vertices]
    zs = [v.co.z for v in ev.vertices]
    obj.evaluated_get(deps).to_mesh_clear()

    size_b = os.path.getsize(out_path)
    size_kb = size_b / 1024.0
    print(
        f"EXPORT {os.path.basename(out_path):30s} | {tri_count:5d} tris | {size_kb:6.1f} KB ({size_b} B) | "
        f"X[{min(xs):+.3f}..{max(xs):+.3f}] Y[{min(ys):+.3f}..{max(ys):+.3f}] Z[{min(zs):+.3f}..{max(zs):+.3f}]"
    )
    return tri_count, size_kb, (min(xs), max(xs), min(ys), max(ys), min(zs), max(zs))


# ---------------------------------------------------------------------------
# Blender Cycles Studio Preview Renderer (Re-imports exported Z-up GLBs!)
# ---------------------------------------------------------------------------
def render_studio_preview(png_path: str, view_mode="hero"):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 56 if view_mode == "hero" else 36
    scene.cycles.use_denoising = False
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = png_path
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        pass
    scene.view_settings.exposure = -0.10

    def import_zup_glb(path: str, offset_y: float):
        before = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=path)
        added = [o for o in bpy.data.objects if o not in before]
        for r in [o for o in added if o.parent is None]:
            r.rotation_mode = "XYZ"
            r.rotation_euler = (-math.pi * 0.5, 0.0, 0.0)
            r.location = (0.0, offset_y, 0.0)
        bpy.context.view_layer.update()

    # Coupled cab (Y=0) + mid (Y=23.225 -> exact +0.060 m gangway seal overlap!)
    import_zup_glb(CAB_OUT, 0.0)
    import_zup_glb(MID_OUT, 23.225)

    ground_mat = make_pbr_mat("Studio_Ground", (0.58, 0.61, 0.65), rough=0.86, metal=0.0, emit_scale=0.0)
    slab_mat = make_pbr_mat("Viaduct_Slab", (0.30, 0.32, 0.35), rough=0.90, metal=0.0, emit_scale=0.0)
    rail_mat = make_pbr_mat("Steel_Rail", (0.60, 0.63, 0.67), rough=0.22, metal=0.84, emit_scale=0.0)

    def add_studio_box(name, x0, x1, y0, y1, z0, z1, mat):
        m = bpy.data.meshes.new(name)
        o = bpy.data.objects.new(name, m)
        scene.collection.objects.link(o)
        m.materials.append(mat)
        bm = bmesh.new()
        add_box(bm, x0, x1, y0, y1, z0, z1, 0)
        bm.to_mesh(m)
        bm.free()

    add_studio_box("Ground", -110, 110, -100, 140, -0.30, -0.14, ground_mat)
    add_studio_box("TrackBed", -2.35, 2.35, -35, 60, -0.14, -0.04, slab_mat)
    for rx in (-0.75, 0.75):
        add_studio_box(f"Rail_{rx}", rx - 0.045, rx + 0.045, -35, 60, -0.04, 0.0, rail_mat)

    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    if not world.use_nodes:
        world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.48, 0.63, 0.84, 1.0)
        bg.inputs["Strength"].default_value = 0.68

    def add_sun(name, rot_deg, energy, color, angle_deg=1.5):
        ld = bpy.data.lights.new(name=name, type="SUN")
        ld.energy = energy
        ld.color = color
        ld.angle = math.radians(angle_deg)
        lo = bpy.data.objects.new(name, ld)
        lo.rotation_euler = tuple(math.radians(a) for a in rot_deg)
        scene.collection.objects.link(lo)

    add_sun("KeySun", (46, 10, -34), 3.4, (1.0, 0.97, 0.92), angle_deg=1.6)
    add_sun("FillSun", (60, 0, 130), 0.75, (0.76, 0.86, 1.0), angle_deg=9.0)
    add_sun("RimSun", (34, 0, 172), 0.80, (0.95, 0.97, 1.0), angle_deg=4.0)

    cam_data = bpy.data.cameras.new("Cam")
    cam_obj = bpy.data.objects.new("Cam", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    if view_mode == "front":
        cam_loc = mathutils.Vector((-3.8, -18.8, 2.30))
        target = mathutils.Vector((0.0, -10.8, 1.78))
        cam_data.lens = 50.0
    elif view_mode == "panto":
        cam_loc = mathutils.Vector((-4.9, 18.4, 5.45))
        target = mathutils.Vector((0.0, 23.225, 3.68))
        cam_data.lens = 52.0
    elif view_mode == "right":
        # Opposite side (+X) full symmetry verification
        cam_loc = mathutils.Vector((14.6, -26.8, 6.2))
        target = mathutils.Vector((0.0, 3.2, 2.00))
        cam_data.lens = 38.0
    else:
        # Hero 3/4 front-side studio shot framing the ENTIRE sculpted nose (with generous margin!)
        # AND the full intermediate car with the raised 1.5 kV DC overhead pantograph clearly visible!
        cam_loc = mathutils.Vector((-13.4, -27.2, 6.1))
        target = mathutils.Vector((0.0, 2.6, 2.00))
        cam_data.lens = 38.0

    cam_obj.location = cam_loc
    cam_obj.rotation_euler = (target - cam_loc).to_track_quat("-Z", "Y").to_euler()

    bpy.ops.render.render(write_still=True)
    print(f"RENDERED {png_path} ({view_mode})")


def main():
    argv = sys.argv
    extra = argv[argv.index("--") + 1 :] if "--" in argv else []

    build_and_export(True, CAB_OUT)
    build_and_export(False, MID_OUT)

    flag_map = [
        ("--render", "hero"),
        ("--render-front", "front"),
        ("--render-panto", "panto"),
        ("--render-right", "right"),
    ]
    for flag, mode in flag_map:
        if flag in extra:
            idx = extra.index(flag)
            if idx + 1 < len(extra):
                render_studio_preview(extra[idx + 1], view_mode=mode)


if __name__ == "__main__":
    main()
