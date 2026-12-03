r"""
Exports & enhances the user's personalized per-line Singapore MRT train models from
Blender (`mrt model.blend`) into sleek, realistic binary glTF 2.0 (.glb) assets in
`public/models/` — used across BOTH Google Real 3D (`Model3DElement`) AND MapLibre
(`Satellite AR`, `OneMap HD`, `Vector AR` via Three.js custom 3D layer!).

Usage:
  blender --background "d:\Blender Recources\Blender Saves\mrt model.blend" --python scripts/export-blender-trains.py

Enhancements applied in-memory (never modifies source `.blend`):
  1. Fixes nose orientation: rotates -90 deg around Z so Blender front nose (+X) points
     to -Y (Google Model3DElement North/Forward at heading=0 deg) -> BOTH front lead car
     AND rear tail car show the sculpted R151/C951/C851E/CT251 cab nose!
  2. True Singapore MRT proportions: 21.4 m long x 3.7 m wide x 4.05 m tall (sleek rail profile).
  3. Adds realistic recessed dark bogie wheelsets/underbody traction boxes + flexible rubber
     inter-car gangway bellows on coupling ends so articulated cars join seamlessly.
  4. Upgrades PBR materials so black roofs/cab fronts show crisp 3D shading (matte charcoal
     instead of flat #000000 void), tinted reflective windows, and glowing LED headlights.
"""

import math
import os
import bmesh
import bpy
import mathutils

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", "public", "models"))
os.makedirs(OUT_DIR, exist_ok=True)

for fname in os.listdir(OUT_DIR):
    if fname.endswith(".glb"):
        os.remove(os.path.join(OUT_DIR, fname))

TARGET_LEN_M = 21.4
TARGET_WID_M = 3.7
TARGET_BODY_H_M = 3.55
BOGIE_H_M = 0.50

EXPORTS = [
    ("r151 pilot", "mrt-r151-cab.glb", True),
    ("r151 passenger", "mrt-r151-mid.glb", False),
    ("c951 driver", "mrt-c951-cab.glb", True),
    ("c951 trailer", "mrt-c951-mid.glb", False),
    ("c851e front circle", "mrt-c851e-ccl-cab.glb", True),
    ("c851e middle circle", "mrt-c851e-ccl-mid.glb", False),
    ("c851e front purple", "mrt-c851e-nel-cab.glb", True),
    ("c851e middle purple", "mrt-c851e-nel-mid.glb", False),
    ("t251 driver", "mrt-t251-cab.glb", True),
    ("t251 trailer", "mrt-t251-mid.glb", False),
]


def ensure_aux_material(name: str, rgba, rough=0.72, emit_scale=0.18):
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name=name)
        mat.use_nodes = True
    mat.use_backface_culling = False
    mat.diffuse_color = rgba
    if mat.node_tree:
        for node in mat.node_tree.nodes:
            if node.type == "BSDF_PRINCIPLED":
                node.inputs["Base Color"].default_value = rgba
                node.inputs["Metallic"].default_value = 0.06
                node.inputs["Roughness"].default_value = rough
                if "Emission Color" in node.inputs and "Emission Strength" in node.inputs:
                    node.inputs["Emission Color"].default_value = rgba
                    node.inputs["Emission Strength"].default_value = emit_scale
    return mat


# Polish existing user materials in-memory so every sculpted detail pops in sunlight!
for mat in bpy.data.materials:
    if not mat.node_tree:
        continue
    mat.use_backface_culling = False
    lname = mat.name.lower().strip()
    for node in mat.node_tree.nodes:
        if node.type != "BSDF_PRINCIPLED":
            continue
        bc = list(node.inputs["Base Color"].default_value)
        if lname == "black":
            # Lift pure black void -> sleek matte charcoal graphite so roof pods & cab bevels read in 3D!
            bc = [0.065, 0.072, 0.086, 1.0]
            node.inputs["Base Color"].default_value = bc
            node.inputs["Metallic"].default_value = 0.06
            node.inputs["Roughness"].default_value = 0.44
            emit = 0.24
        elif lname == "window":
            # Realistic dark-tinted sky-reflective MRT cabin glass
            bc = [0.22, 0.46, 0.56, 1.0]
            node.inputs["Base Color"].default_value = bc
            node.inputs["Metallic"].default_value = 0.12
            node.inputs["Roughness"].default_value = 0.18
            emit = 0.22
        elif lname == "white":
            bc = [0.85, 0.87, 0.90, 1.0]
            node.inputs["Base Color"].default_value = bc
            node.inputs["Metallic"].default_value = 0.04
            node.inputs["Roughness"].default_value = 0.42
            emit = 0.22
        elif lname == "light":
            bc = [0.98, 0.82, 0.36, 1.0]
            node.inputs["Base Color"].default_value = bc
            node.inputs["Metallic"].default_value = 0.02
            node.inputs["Roughness"].default_value = 0.2
            emit = 1.2
        else:
            # Keep user's exact signature line colors vibrant & well-lit
            node.inputs["Metallic"].default_value = 0.04
            node.inputs["Roughness"].default_value = 0.46
            emit = 0.25

        mat.diffuse_color = tuple(bc)
        if "Emission Color" in node.inputs and "Emission Strength" in node.inputs:
            node.inputs["Emission Color"].default_value = bc
            node.inputs["Emission Strength"].default_value = emit

mat_bogie = ensure_aux_material("MRT_BogieSteel", (0.042, 0.046, 0.054, 1.0), rough=0.78, emit_scale=0.18)
mat_gangway = ensure_aux_material("MRT_GangwayRubber", (0.032, 0.035, 0.042, 1.0), rough=0.88, emit_scale=0.16)
mat_roof_accent = ensure_aux_material("MRT_RoofSilverTrim", (0.48, 0.52, 0.58, 1.0), rough=0.38, emit_scale=0.22)


def add_box_to_bmesh(bm, x0, x1, y0, y1, z0, z1, mat_index):
    verts = [
        bm.verts.new((x0, y0, z0)),
        bm.verts.new((x1, y0, z0)),
        bm.verts.new((x1, y1, z0)),
        bm.verts.new((x0, y1, z0)),
        bm.verts.new((x0, y0, z1)),
        bm.verts.new((x1, y0, z1)),
        bm.verts.new((x1, y1, z1)),
        bm.verts.new((x0, y1, z1)),
    ]
    faces_idx = [
        (0, 3, 2, 1),  # -Z
        (4, 5, 6, 7),  # +Z
        (0, 1, 5, 4),  # -Y
        (2, 3, 7, 6),  # +Y
        (0, 4, 7, 3),  # -X
        (1, 2, 6, 5),  # +X
    ]
    for fidx in faces_idx:
        f = bm.faces.new([verts[i] for i in fidx])
        f.material_index = mat_index


def export_single_car(obj_name: str, out_filename: str, is_cab: bool):
    src_obj = bpy.data.objects.get(obj_name)
    if src_obj is None:
        raise RuntimeError(f"Object '{obj_name}' not found in blend file!")

    dup = src_obj.copy()
    dup.data = src_obj.data.copy()
    bpy.context.scene.collection.objects.link(dup)

    bpy.ops.object.select_all(action="DESELECT")
    dup.select_set(True)
    bpy.context.view_layer.objects.active = dup
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    verts = [v.co for v in dup.data.vertices]
    min_x, max_x = min(v.x for v in verts), max(v.x for v in verts)
    min_y, max_y = min(v.y for v in verts), max(v.y for v in verts)
    min_z, max_z = min(v.z for v in verts), max(v.z for v in verts)

    cx = (min_x + max_x) * 0.5
    cy = (min_y + max_y) * 0.5
    sx = TARGET_LEN_M / max(0.01, max_x - min_x)
    sy = TARGET_WID_M / max(0.01, max_y - min_y)
    sz = TARGET_BODY_H_M / max(0.01, max_z - min_z)

    # Rotate -90 deg around Z:
    #   Blender nose (+X)  ->  -Y (Google Model3DElement North/Forward at heading=0!)
    #   Blender right (-Y) ->  -X, Blender left (+Y) -> +X (det = +1 right-handed!)
    #   Bottom rests cleanly atop bogie underframe at Z = BOGIE_H_M (0.50 m)
    rot_z_neg90 = mathutils.Matrix.Rotation(math.radians(-90.0), 3, "Z")
    for v in dup.data.vertices:
        p = mathutils.Vector((
            (v.co.x - cx) * sx,
            (v.co.y - cy) * sy,
            (v.co.z - min_z) * sz,
        ))
        p = rot_z_neg90 @ p
        p.z += BOGIE_H_M
        v.co = p
    dup.data.update()

    # Append sleek underbody bogie wheelsets, traction equipment skirt & rubber gangway bellows!
    bogie_idx = len(dup.data.materials)
    dup.data.materials.append(mat_bogie)
    gangway_idx = len(dup.data.materials)
    dup.data.materials.append(mat_gangway)
    trim_idx = len(dup.data.materials)
    dup.data.materials.append(mat_roof_accent)

    bm = bmesh.new()
    bm.from_mesh(dup.data)

    half_l = TARGET_LEN_M * 0.5
    half_w = TARGET_WID_M * 0.5

    # Twin bogie wheelset trucks + central underbody traction box (Z = 0.0 -> 0.52 m)
    add_box_to_bmesh(bm, -half_w * 0.72, half_w * 0.72, -half_l * 0.82, -half_l * 0.48, 0.0, BOGIE_H_M + 0.05, bogie_idx)
    add_box_to_bmesh(bm, -half_w * 0.72, half_w * 0.72, half_l * 0.48, half_l * 0.82, 0.0, BOGIE_H_M + 0.05, bogie_idx)
    add_box_to_bmesh(bm, -half_w * 0.64, half_w * 0.64, -half_l * 0.40, half_l * 0.40, 0.14, BOGIE_H_M + 0.05, bogie_idx)

    # Inter-car flexible rubber gangway bellows on coupling ends (rear = +Y; front of mid cars = -Y)
    add_box_to_bmesh(bm, -half_w * 0.68, half_w * 0.68, half_l - 0.05, half_l + 0.58, BOGIE_H_M + 0.25, BOGIE_H_M + TARGET_BODY_H_M * 0.84, gangway_idx)
    if not is_cab:
        add_box_to_bmesh(bm, -half_w * 0.68, half_w * 0.68, -half_l - 0.58, -half_l + 0.05, BOGIE_H_M + 0.25, BOGIE_H_M + TARGET_BODY_H_M * 0.84, gangway_idx)

    # Subtle metallic longitudinal roof rail strips for crisp aerial detail
    roof_z = BOGIE_H_M + TARGET_BODY_H_M - 0.08
    for side in (-1, 1):
        rx0 = side * (half_w * 0.74) - 0.06
        rx1 = side * (half_w * 0.74) + 0.06
        add_box_to_bmesh(bm, rx0, rx1, -half_l * 0.84, half_l * 0.88, roof_z, roof_z + 0.10, trim_idx)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(dup.data)
    bm.free()
    dup.data.update()

    new_verts = [v.co for v in dup.data.vertices]
    nx0, nx1 = min(v.x for v in new_verts), max(v.x for v in new_verts)
    ny0, ny1 = min(v.y for v in new_verts), max(v.y for v in new_verts)
    nz0, nz1 = min(v.z for v in new_verts), max(v.z for v in new_verts)

    out_path = os.path.join(OUT_DIR, out_filename)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        use_selection=True,
        export_yup=False,  # Z-up ENU for Google Maps Model3DElement (and rotated cleanly in Three.js for MapLibre!)
        export_apply=True,
        export_materials="EXPORT",
    )

    size_kb = os.path.getsize(out_path) / 1024.0
    print(
        f"Exported '{obj_name}' -> {out_filename} ({size_kb:.1f} KB) "
        f"bounds: X[{nx0:.2f}..{nx1:.2f}] Y[{ny0:.2f}..{ny1:.2f}] Z[{nz0:.2f}..{nz1:.2f}]"
    )
    bpy.data.objects.remove(dup, do_unlink=True)


for src_name, out_file, is_cab in EXPORTS:
    export_single_car(src_name, out_file, is_cab)

print(f"All {len(EXPORTS)} enhanced personalized Blender MRT models exported to {OUT_DIR}")
