"""The films, the inbox story and the night scene.

blender -b --factory-startup -P scenes.py -- --scene film-jarvis [--frames 0-95] [--percent 100]
Scenes: film-<bot>, story-wide, story-tall, night-wide, night-tall.
"""

import math
import random
import shutil
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import boops as b
import bpy
import numpy as np
from mathutils import Euler, Matrix, Quaternion, Vector

FPS = 24
PAPER_EXPOSURE = 0.98


def ease(x):
    x = min(1.0, max(0.0, x))
    return x * x * x * (x * (6 * x - 15) + 10)


def pulse(t, at, width):
    return math.exp(-(((t - at) / width) ** 2))


def place(x=0.0, y=0.0, z=0.0, turn=0.0, scale=1.0, stretch=1.0):
    wide = scale / math.sqrt(stretch)
    return np.array(
        Matrix.Translation((x, y, z))
        @ Matrix.Rotation(turn, 4, "Z")
        @ Matrix.Diagonal((wide, wide, scale * stretch, 1))
    )


# ---------------------------------------------------------------- set


def backdrop(depth=5.5, curve=3.5):
    """A seamless paper sweep. Its colour is set per frame by `paint`."""
    profile = [(-14.0, 0.0), (depth - curve, 0.0)]
    profile += [
        (depth - curve + curve * math.sin(a), curve - curve * math.cos(a))
        for a in np.linspace(0, math.pi / 2, 28)[1:]
    ]
    profile.append((depth, 26.0))
    points, faces = [], []
    for y, z in profile:
        points += [(-34, y, z), (34, y, z)]
    for i in range(len(profile) - 1):
        faces.append((i * 2, i * 2 + 1, i * 2 + 3, i * 2 + 2))
    item = b.new_object("backdrop", b.mesh_from(np.array(points), faces))
    item.data.polygons.foreach_set("use_smooth", [True] * len(faces))
    n = b.Nodes("paper")
    # Bots standing on strong colour pick up its tint and go muddy, so bounced light sees a paler paper.
    seen = n.add("ShaderNodeRGB")
    seen.name = "seen"
    bounced = n.add("ShaderNodeRGB")
    bounced.name = "bounced"
    path = n.add("ShaderNodeLightPath")
    mix = n.add("ShaderNodeMix", data_type="RGBA")
    n.link(path.outputs["Is Camera Ray"], mix.inputs["Factor"])
    n.link(bounced.outputs[0], mix.inputs["A"])
    n.link(seen.outputs[0], mix.inputs["B"])
    bsdf = n.add("ShaderNodeBsdfDiffuse")
    # The floor faces the lights and would bleach next to the wall.
    info = n.add("ShaderNodeNewGeometry")
    axes = n.add("ShaderNodeSeparateXYZ")
    n.link(info.outputs["Normal"], axes.inputs[0])
    level = n.math("SUBTRACT", 1.0, n.math("MULTIPLY", n.math("ABSOLUTE", axes.outputs["Z"]), 0.17))
    even = n.add("ShaderNodeVectorMath", operation="SCALE")
    n.link(mix.outputs["Result"], even.inputs[0])
    n.link(level, even.inputs["Scale"])
    n.link(even.outputs[0], bsdf.inputs["Color"])
    item.data.materials.append(n.finish(bsdf.outputs[0]))
    return item


def paint(item, color):
    nodes = item.data.materials[0].node_tree.nodes
    # The lights lift the paper by about half, so it starts darker to land on `color`.
    base = b.linear(color) * PAPER_EXPOSURE
    nodes["seen"].outputs[0].default_value = (*base, 1)
    nodes["bounced"].outputs[0].default_value = (*(base * 0.45 + 0.4), 1)


# ---------------------------------------------------------------- props


def part(kind, size, material, at=(0, 0, 0), turn=(0, 0, 0), bevel=0.0, segments=3):
    import bmesh

    form = bmesh.new()
    if kind == "box":
        bmesh.ops.create_cube(form, size=1)
    elif kind == "ball":
        bmesh.ops.create_uvsphere(form, u_segments=40, v_segments=24, radius=0.5)
    elif kind == "cylinder":
        bmesh.ops.create_cone(form, cap_ends=True, segments=56, radius1=0.5, radius2=0.5, depth=1)
    elif kind == "cone":
        bmesh.ops.create_cone(form, cap_ends=True, segments=40, radius1=0.5, radius2=0.12, depth=1)
    elif kind == "flap":
        flat = [(-0.5, 0.5), (0.5, 0.5), (0, -0.5)]
        low = [form.verts.new((x, y, 0)) for x, y in flat]
        high = [form.verts.new((x, y, 1)) for x, y in flat]
        form.faces.new(reversed(low))
        form.faces.new(high)
        for i in range(3):
            j = (i + 1) % 3
            form.faces.new((low[i], low[j], high[j], high[i]))
    bmesh.ops.scale(form, vec=size, verts=form.verts)
    if bevel:
        sharp = [e for e in form.edges if e.calc_face_angle(0) > 0.6]
        bmesh.ops.bevel(
            form, geom=sharp, offset=bevel, segments=segments, profile=0.5, affect="EDGES"
        )
    form.transform(Matrix.Translation(at) @ Euler(turn).to_matrix().to_4x4())
    mesh = bpy.data.meshes.new(kind)
    form.to_mesh(mesh)
    form.free()
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.set_sharp_from_angle(angle=0.6)
    mesh.materials.append(material)
    return b.new_object(kind, mesh)


def joined(parts):
    bpy.ops.object.select_all(action="DESELECT")
    for item in parts:
        item.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    if len(parts) > 1:
        bpy.ops.object.join()
    mesh = parts[0].data
    bpy.data.objects.remove(parts[0])
    return mesh


def matte(color, roughness=0.55):
    return b.vinyl_material(color, roughness=roughness, coat=0.0, soft=0.0, shine=0.25)


def glowing(color, strength):
    n = b.Nodes("glow")
    light = n.add("ShaderNodeEmission")
    light.inputs["Color"].default_value = b.rgba(color)
    light.inputs["Strength"].default_value = strength
    return n.finish(light.outputs[0])


PAPER, SEAL = b.hexed("#f3ebe4"), b.hexed("#ff5d73")
INK = b.hexed("#3a2b52")


def envelope():
    w, h, d = 0.66, 0.45, 0.032
    line = matte(b.hexed("#a99bb8"))
    back = [
        part("box", (w * long, 0.022, 0.006), line, (x * w, y * h, -d / 2 - 0.001), bevel=0.002)
        for long, x, y in ((0.36, 0.04, -0.02), (0.36, 0.04, -0.15), (0.22, 0.11, -0.28))
    ]
    stamp = part(
        "box",
        (0.1, 0.12, 0.008),
        matte(b.hexed("#56b8ff")),
        (-w * 0.37, h * 0.27, -d / 2 - 0.001),
        bevel=0.003,
    )
    return joined(
        [
            *back,
            stamp,
            part("box", (w, h, d), matte(PAPER), bevel=0.013),
            part(
                "flap",
                (w * 0.96, h * 0.6, 0.012),
                matte(b.hexed("#e6d8d2")),
                (0, h * 0.18, d / 2 - 0.004),
            ),
            part("ball", (0.1, 0.1, 0.05), matte(SEAL, 0.3), (0, -h * 0.1, d / 2 + 0.006)),
        ]
    ), (w, h, d)


def note(color):
    s, d = 0.5, 0.035
    lines = [
        part(
            "box",
            (s * w, 0.028, 0.008),
            matte(INK),
            (-(0.72 - w) * s / 2, y * s, d / 2 + 0.002),
            bevel=0.003,
        )
        for w, y in ((0.72, 0.2), (0.72, 0.0), (0.42, -0.2))
    ]
    return joined([part("box", (s, s, d), matte(b.hexed(color)), bevel=0.012), *lines]), (s, s, d)


def parcel(color, size):
    w, h, d = size
    tape = matte(b.hexed("#f4dfae"), 0.35)
    return joined(
        [
            part("box", size, matte(b.hexed(color)), bevel=0.025),
            part("box", (w * 0.2, h * 1.012, d * 1.012), tape, bevel=0.024),
            part(
                "box",
                (w * 0.26, 0.012, d * 0.3),
                matte(PAPER),
                (w * 0.27, -h / 2 - 0.002, d * 0.12),
                bevel=0.004,
            ),
        ]
    ), size


def card(color):
    w, h, d = 0.46, 0.4, 0.05
    white = matte(PAPER)
    return joined(
        [
            part("box", (w, h, d), matte(b.hexed(color)), bevel=0.02),
            part("box", (w * 0.7, 0.04, 0.012), white, (0, h * 0.2, d / 2), bevel=0.005),
            part("box", (w * 0.46, 0.035, 0.012), white, (-w * 0.12, 0, d / 2), bevel=0.005),
        ]
    ), (w, h, d)


def coin():
    r, d = 0.5, 0.09
    gold = b.vinyl_material(b.hexed("#ffc52e"), roughness=0.28, coat=0.5, soft=0.0, shine=0.6)
    dark = b.vinyl_material(b.hexed("#f29a1f"), roughness=0.35, coat=0.3, soft=0.0, shine=0.5)
    return joined(
        [
            part("cylinder", (r, r, d), gold, bevel=0.016),
            part("cylinder", (r * 0.72, r * 0.72, d * 1.06), dark, bevel=0.006),
            part("cylinder", (r * 0.64, r * 0.64, d * 1.16), gold, bevel=0.008),
        ]
    ), (r, r, d)


def tomato():
    red = b.vinyl_material(b.hexed("#ff3b30"), roughness=0.22, coat=0.5, soft=0.1)
    leaf = matte(b.hexed("#3fae3a"))
    leaves = [
        part(
            "ball",
            (0.05, 0.17, 0.03),
            leaf,
            (0.055 * math.sin(a), 0.055 * math.cos(a), 0.165),
            (-0.35, 0, -a),
        )
        for a in np.linspace(0, 2 * math.pi, 5, endpoint=False)
    ]
    stem = part("cylinder", (0.03, 0.03, 0.08), leaf, (0, 0, 0.19), bevel=0.008)
    return joined([part("ball", (0.42, 0.42, 0.35), red), *leaves, stem]), (0.42, 0.42, 0.36)


def carrot():
    orange = b.vinyl_material(b.hexed("#ff8420"), roughness=0.35, coat=0.2, soft=0.1)
    leaf = matte(b.hexed("#45b83d"))
    tops = [
        part("ball", (0.05, 0.05, 0.24), leaf, (0.05 * x, 0.05 * y, 0.38), (-0.35 * y, 0.35 * x, 0))
        for x, y in ((1, 0), (-0.6, 0.8), (-0.6, -0.8))
    ]
    body = part("cone", (0.21, 0.21, 0.52), orange, turn=(math.pi, 0, 0), bevel=0.045, segments=5)
    return joined([body, *tops]), (0.21, 0.21, 0.6)


def lemon():
    yellow = b.vinyl_material(b.hexed("#fff0c9"), roughness=0.3, coat=0.3, soft=0.2)
    return joined([part("ball", (0.27, 0.27, 0.35), yellow)]), (0.27, 0.27, 0.35)


# ---------------------------------------------------------------- piles


def body_proxy(name, draws):
    """The bot's solid body and feet, as a collider."""
    bot = b.Boop(name).pose(draws)
    keep = [
        item
        for item, draw in zip(bot.parts, bot.draws)
        if draw.get("style") in (0, 3) and draw["kind"] == "mesh"
    ]
    for item in keep[2:]:
        # Pieces rest on the fur, not on the skin under it.
        points = np.empty(len(item.data.vertices) * 3, dtype=np.float32)
        item.data.vertices.foreach_get("co", points)
        points = points.reshape(-1, 3)
        middle = points.mean(axis=0)
        item.data.vertices.foreach_set("co", (middle + (points - middle) * 1.08).ravel())
    for item in bot.parts:
        if item not in keep:
            bpy.data.objects.remove(item, do_unlink=True)
    return keep


def rigid(item, kind, shape, **values):
    bpy.context.view_layer.objects.active = item
    bpy.ops.rigidbody.object_add(type=kind)
    body = item.rigid_body
    body.collision_shape = shape
    body.friction = 0.9
    body.restitution = 0.05
    body.use_margin = True
    body.collision_margin = 0.012
    for key, value in values.items():
        setattr(body, key, value)


def drop(key, items, spawns, colliders, frames, pen=None):
    """Drops each item from its spawn (frame, position, rotation); returns matrices per frame.

    `pen` is (half width, front, back, height): low walls that hold the heap while it settles.
    Results are kept in out/piles; delete a file there to drop that pile again.
    """
    saved = b.OUT / "piles" / f"{key}.npy"
    if saved.exists():
        for item in colliders:
            bpy.data.objects.remove(item, do_unlink=True)
        return [[Matrix(m) for m in frame] for frame in np.load(saved).tolist()]
    scene = bpy.context.scene
    walls = []
    if pen:
        half, front, back, high = pen
        deep, middle = back - front, (back + front) / 2
        for x, y, w, d in (
            (-half - 0.5, middle, 1, deep + 2),
            (half + 0.5, middle, 1, deep + 2),
            (0, front - 0.5, half * 2 + 2, 1),
            (0, back + 0.5, half * 2 + 2, 1),
        ):
            wall = part("box", (w, d, high), matte(PAPER))
            wall.location = (x, y, high / 2)
            walls.append(wall)
    bpy.ops.rigidbody.world_add()
    world = scene.rigidbody_world
    world.substeps_per_frame = 14
    world.solver_iterations = 24
    world.point_cache.frame_start, world.point_cache.frame_end = 1, frames + 1
    ground = b.new_object(
        "ground",
        b.mesh_from(
            np.array(
                [
                    (x, y, z)
                    for z in (-1, 1)
                    for x, y in ((-20, -20), (20, -20), (20, 20), (-20, 20))
                ],
                dtype=float,
            ),
            [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)],
        ),
    )
    # A box collider is centred on its object, so the floor's top sits at zero.
    ground.location.z = -1
    rigid(ground, "PASSIVE", "BOX")
    for wall in walls:
        rigid(wall, "PASSIVE", "BOX", friction=0.2)
    for item in colliders:
        rigid(item, "PASSIVE", "CONVEX_HULL")
    for item, (start, position, turn) in zip(items, spawns):
        item.location, item.rotation_euler = position, turn
        rigid(item, "ACTIVE", "CONVEX_HULL", mass=0.2, linear_damping=0.12, angular_damping=0.25)
        item.rigid_body.kinematic = True
        item.keyframe_insert("rigid_body.kinematic", frame=1)
        item.rigid_body.kinematic = False
        item.keyframe_insert("rigid_body.kinematic", frame=max(2, start + 1))
        for curve_owner in (item.animation_data.action,):
            for layer in curve_owner.layers:
                for strip in layer.strips:
                    for bag in strip.channelbags:
                        for curve in bag.fcurves:
                            for point in curve.keyframe_points:
                                point.interpolation = "CONSTANT"
    track = []
    for frame in range(1, frames + 1):
        scene.frame_set(frame)
        graph = bpy.context.evaluated_depsgraph_get()
        track.append([item.evaluated_get(graph).matrix_world.copy() for item in items])
    scene.frame_set(1)
    bpy.ops.rigidbody.world_remove()
    for item in (ground, *walls, *colliders):
        bpy.data.objects.remove(item, do_unlink=True)
    for item in items:
        item.animation_data_clear()
        item.scale = (1, 1, 1)
    saved.parent.mkdir(parents=True, exist_ok=True)
    np.save(saved, np.array([[np.array(m) for m in frame] for frame in track]))
    return track


def gathered(matrices):
    """Tucks pieces the physics flung away back into the heap."""
    rng = random.Random(3)
    lost = [
        i
        for i, m in enumerate(matrices)
        if (m.translation.z > 1.7 and math.hypot(m.translation.x, m.translation.y) > 1)
        or abs(m.translation.x) > 2.45
        or not -2.0 < m.translation.y < 1.0
    ]
    homes = [m for i, m in enumerate(matrices) if i not in lost and m.translation.z < 0.5]
    out = list(matrices)
    for i in lost:
        home = rng.choice(homes)
        out[i] = (
            Matrix.Translation((rng.uniform(-0.1, 0.1), rng.uniform(-0.05, 0.05), 0.07))
            @ home
            @ Matrix.Rotation(rng.uniform(-1, 1), 4, "Z")
        )
    return out


def rest(items, matrices):
    for item, matrix in zip(items, matrices):
        item.matrix_world = matrix


def clear_of_face(p, strength=1.0):
    """Slides a point sideways or up out of the space between the bot's eyes and the camera."""
    if p.y > -0.2:
        return p
    x, z = p.x / 1.14, (p.z - 1.5) / 1.02
    near = math.hypot(x, z)
    if near >= 1 or strength <= 0:
        return p
    x, z = (x, max(z, 0.1)) if near > 0.05 else (0.05, 0.1)
    push = 1 / math.hypot(x, z)
    return p.lerp(Vector((x * push * 1.14, p.y, 1.5 + z * push * 1.02)), strength)


class Tidy:
    """Throws a pile in the air, then lands every piece in its slot."""

    def __init__(self, start, slots, seed, delays, lift=8.2, spread=2.3, flight=15, swirl=0.0):
        rng = random.Random(seed)
        self.flight, self.swirl = flight, swirl
        self.paths = []
        for matrix, slot, delay in zip(start, slots, delays):
            origin, spin = matrix.to_translation(), matrix.to_quaternion()
            away = Vector((origin.x, min(origin.y, 0) * 0.35, 0))
            away = away.normalized() if away.length > 0.05 else Vector((rng.choice((-1, 1)), 0, 0))
            speed = away * spread * rng.uniform(0.35, 1.0)
            speed.z = lift * rng.uniform(0.75, 1.15)
            axis = Vector(
                (rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-0.4, 0.4))
            ).normalized()
            self.paths.append(
                (
                    origin,
                    spin,
                    speed,
                    axis,
                    rng.uniform(4, 9),
                    slot.to_translation(),
                    slot.to_quaternion(),
                    delay,
                )
            )

    def at(self, frame):
        """Matrices `frame` frames after the boop."""
        out = []
        t = max(0.0, frame) / FPS
        for origin, spin, speed, axis, rate, goal, facing, delay in self.paths:
            # Thrown up fast, then it hangs instead of falling back to the floor.
            rise = 1 - math.exp(-t * 4.4)
            thrown = (
                origin
                + Vector((speed.x, speed.y, 0)) * rise * 0.62
                + Vector((0, 0, speed.z * rise * 0.44))
            )
            thrown.z += 0.05 * math.sin(t * 5 + rate)
            thrown.rotate(Quaternion((0, 0, 1), self.swirl * t))
            tumbling = Quaternion(axis, rate * (1 - math.exp(-t * 1.6))) @ spin
            k = ease((frame - delay) / self.flight)
            position = thrown.lerp(goal, k)
            position.z += math.sin(k * math.pi) * 0.22
            position = clear_of_face(position, ease(frame / 4) * (1 - ease((k - 0.93) / 0.07)))
            out.append(Matrix.LocRotScale(position, tumbling.slerp(facing, k), None))
        return out


# ---------------------------------------------------------------- films

PASTELS = ("#ffd84d", "#ff9ec8", "#8fd8ff", "#b6f09c")
FILMS = {
    "jarvis": "#ffcb3d",
    "domino": "#ff9cc7",
    "laci": "#2fb9ac",
    "hearth": "#8f7bf2",
    "picasso": "#5cc0ff",
    "ledger": "#ff9a86",
}


def flat(x, y, z, turn=0.0):
    return Matrix.Translation((x, y, z)) @ Matrix.Rotation(turn, 4, "Z")


def facing(x, y, z, lean=0.0, turn=0.0):
    """Upright and turned toward the camera."""
    return Matrix.Translation((x, y, z)) @ Euler((math.pi / 2 - lean, 0, turn)).to_matrix().to_4x4()


def stacks(count, columns, step, seed, wobble=0.05):
    """Fills columns [(x, y)] evenly from the ground up."""
    rng = random.Random(seed)
    out = []
    for i in range(count):
        x, y = columns[i % len(columns)]
        z = (i // len(columns) + 0.5) * step
        out.append(
            flat(
                x + rng.uniform(-0.012, 0.012),
                y + rng.uniform(-0.012, 0.012),
                z,
                rng.uniform(-wobble, wobble),
            )
        )
    return out


def film_props(name):
    """(meshes with sizes, slots) for one film; piece i lands in slot i."""
    rng = random.Random(name)
    if name == "jarvis":
        made = [envelope()] * 171
        slots = stacks(168, [(-1.72, 0.1), (1.72, 0.1), (-2.0, -0.5), (2.0, -0.5)], 0.036, 1)
        slots += [
            facing(x, -1.62 - 0.03 * i, 0.235, 0.35, t)
            for i, (x, t) in enumerate(((-0.5, 0.16), (0.5, -0.16), (0, 0)))
        ]
        return made, slots
    if name == "domino":
        kinds = [note(c) for c in PASTELS]
        made = [kinds[i % 4] for i in range(184)]
        spots = [(-2.0, -0.5), (1.68, -0.2), (-1.62, 0.15), (2.02, -0.75)]
        return made, stacks(184, spots, 0.039, 2, 0.12)
    if name == "laci":
        kinds = [
            parcel(c, s)
            for c, s in (
                ("#d9a066", (0.5, 0.42, 0.36)),
                ("#c98d52", (0.5, 0.42, 0.36)),
                ("#e3b17c", (0.5, 0.42, 0.36)),
            )
        ]
        made = [kinds[i % 3] for i in range(46)]
        columns = [
            (sx * (1.8 + dx), dy) for dy in (-0.4, 0.05, 0.5) for dx in (0, 0.52) for sx in (-1, 1)
        ]
        slots = [
            flat(x + rng.uniform(-0.02, 0.02), y, 0.182 + 0.365 * level, rng.uniform(-0.06, 0.06))
            for level in range(4)
            for x, y in columns
        ]
        return made, slots[:46]
    if name == "hearth":
        t, c, e = tomato(), carrot(), lemon()

        def heap(x, y, step, high, rows):
            return [
                flat(
                    x + (i - (row - 1) / 2) * step,
                    y + (j - (row - 1) / 2) * step,
                    high * (0.5 + 0.74 * level),
                    rng.uniform(0, 6),
                )
                for level, row in enumerate(range(rows, 0, -1))
                for i in range(row)
                for j in range(row)
            ]

        tomatoes = heap(-1.85, -0.3, 0.4, 0.36, 4)
        eggs = heap(1.72, -1.15, 0.265, 0.33, 4)
        lying = [
            Matrix.Translation((1.9, 0.12 + (i - (row - 1) / 2) * 0.22, 0.11 + level * 0.18))
            @ Euler((0, math.pi / 2, 0)).to_matrix().to_4x4()
            for level, row in enumerate((7, 6, 5, 4, 3, 2))
            for i in range(row)
        ]
        made = [t] * len(tomatoes) + [e] * len(eggs) + [c] * len(lying)
        return made, tomatoes + eggs + lying
    if name == "picasso":
        colors = ("#ff8fbd", "#ffd84d", "#a5ec8a", "#fff3dc", "#c4a6ff")
        kinds = [card(c) for c in colors]
        order = [rng.randrange(5) for _ in range(28)]
        # Four weeks of seven days, hanging above the bot.
        slots = [
            facing((c - 3) * 0.6, 0.75, 4.86 - r * 0.5, -0.05) for r in range(4) for c in range(7)
        ]
        extra = [rng.randrange(5) for _ in range(120)]
        return [kinds[i] for i in order + extra], slots + stacks(
            120, [(-1.75, 0.1), (1.75, 0.1), (-2.0, -0.55), (2.0, -0.55)], 0.055, 5
        )
    # Ledger's coins end as a bar chart.
    made, slots = [], []
    for y in (-0.55, 0.02):
        for x, high in ((-2.22, 6), (-1.68, 11), (1.66, 17), (2.2, 23)):
            slots += [
                flat(x + rng.uniform(-0.012, 0.012), y, (i + 0.5) * 0.107, rng.uniform(0, 3))
                for i in range(high)
            ]
    return [coin()] * len(slots), slots


def buried_spawns(count, seed):
    """Where a film's pile falls from: deep at the sides, eye-high in front, a few on the head."""
    rng = random.Random(seed)
    out = []
    for i in range(count):
        when = 1 + int(i * 88 / count)
        if i >= count - 5:
            position = (rng.uniform(-0.55, 0.55), rng.uniform(-0.3, 0.2), 3.0 + 0.3 * (i % 5))
        elif i % 10 < 4:
            position = (rng.uniform(-1.35, 1.35), rng.uniform(-1.6, -1.3), 0.35 + 0.8 * i / count)
        else:
            side = 1 if i % 2 else -1
            position = (
                side * rng.uniform(1.25, 1.8),
                rng.uniform(-1.2, 0.3),
                rng.uniform(1.8, 2.7),
            )
        lean = 0.9 if i % 3 else 1.5
        out.append(
            (
                when,
                position,
                (rng.uniform(-lean, lean), rng.uniform(-lean, lean), rng.uniform(-3, 3)),
            )
        )
    return out


def film_pose(f):
    """Frames 0-25 wait and glance around; 38 is the boop; then a hop and a proud look."""
    if f < 38:
        t = min(f, 26) / 26
        glance = math.sin(t * 2 * math.pi)
        there = 0.5 - 0.5 * math.cos(t * 2 * math.pi)
        return {
            "gx": 0.72 + 1.0 * glance,
            "gy": -0.2 + 0.75 * there,
            "nod": 0.05 * there,
            "tilt": 0.03 * glance,
            "turn": 0.12 * glance,
            "stretch": 0.955 + 0.012 * math.cos(t * 4 * math.pi),
            "blink": 1 - 0.95 * pulse(f, 13, 1.1),
        }, False
    t = (f - 38) / 27
    happy = 55 <= f < 79
    if t < 1:
        pose = {"motion": "hop", "t": 0.09 + 0.91 * t}
        if happy:
            pose["blink"] = 1
        return pose, happy
    sway = math.sin((f - 65) / 31 * 2 * math.pi)
    calm = ease((f - 65) / 6)
    return {
        "tilt": 0.05 * sway * calm,
        "stretch": 1 + 0.014 * math.sin((f - 65) / 12 * math.pi) * calm,
        "wind": 0.05 * sway * calm,
        "gx": 0.72,
        "gy": 0.1,
        "blink": 1 - 0.95 * pulse(f, 79, 0.8),
    }, happy


def film(name, frames):
    draws = b.capture([(name, [film_pose(f)[0] for f in range(96)])], body=110_000, trim=20_000)[0]
    b.reset(samples=96, threshold=0.025)
    sweep = backdrop()
    paint(sweep, b.hexed(FILMS[name]))
    made, slots = film_props(name)
    items = [b.new_object("piece", mesh) for mesh, _ in made]
    track = drop(
        f"film-{name}",
        items,
        buried_spawns(len(items), name),
        body_proxy(name, draws[0]),
        135,
        (2.12, -1.72, 0.7, 3.6),
    )
    settled = gathered(track[-1])
    rng = random.Random(name + "late")
    order = sorted(range(len(items)), key=lambda i: (slots[i].translation.z, rng.random()))
    delays = [0.0] * len(items)
    for rank, i in enumerate(order):
        delays[i] = 13 + 21 * rank / len(items)
    tidy = Tidy(settled, slots, name, delays)
    lights(sweep)
    width = 5.35
    b.camera((0, 0, 2.02), 22, width, pitch=0.17)
    bot = b.Boop(name)
    folder = b.OUT / "scenes" / f"film-{name}"
    for f in frames:
        path = folder / f"{f:03}.png"
        if path.exists():
            continue
        # The page never shows 27-37: it pauses at 25 and jumps to the boop at 38.
        if 26 < f < 38 and (folder / "026.png").exists():
            shutil.copy(folder / "026.png", path)
            continue
        rest(items, settled if f < 40 else tidy.at(f - 40))
        pose = film_pose(f)
        bot.pose(draws[f], happy=pose[1], drift=button_drift(pose[0]))
        b.render(path, 720, 900)


def button_drift(pose):
    return ((pose.get("gx", 0.72) - 0.72) * 0.24, -(pose.get("gy", 0)) * 0.2)


def lights(sweep, power=1.0):
    b.ambient((1, 1, 1), 0.5 * power)
    b.spare(b.studio(0.8 * power)[2:], sweep)
    b.softbox((0, -3, 11), (0, 3, 2.5), 9, 420 * power)


def frame_range(count):
    text = b.arg("frames", f"0-{count - 1}")
    if "," in text or text.isdigit():
        return [int(v) for v in text.split(",")]
    first, last = text.split("-")
    return list(range(int(first), int(last) + 1))


# ---------------------------------------------------------------- the inbox story

CALM, SWAMPED, SORTED = "#aab8ff", "#7d88ea", "#ffcb3d"
PILE_FRAMES, SORT_FRAMES = 67, 145
MAIL = 400
SPILLED = 18


def blend(a, b_, k):
    return tuple(x + (y - x) * k for x, y in zip(b.hexed(a), b.hexed(b_)))


def pile_pose(f):
    """One frame per scroll step, so no blink is long enough to get stuck on."""
    q = f / (PILE_FRAMES - 1)
    watch = math.sin(f * 0.42) * (0.5 + 0.7 * q)
    return {
        "gx": 0.72 + 1.15 * watch,
        "gy": -0.75 * math.sin(math.pi * min(1, q * 1.5))
        + 0.45 * ease((q - 0.45) / 0.4)
        - 0.5 * ease((q - 0.85) / 0.15),
        "turn": 0.12 * watch,
        "tilt": 0.035 * math.sin(f * 0.3) * (0.4 + q),
        "stretch": 1 - 0.055 * ease(q) + 0.008 * math.sin(f * 0.9),
        "wind": 0.05 * math.sin(f * 0.35),
    }


def sort_pose(f):
    """Finger lands at 12; hop to 40; watch the mail fly; the app's own spin; a proud look."""
    if f < 12:
        k = ease(f / 7)
        last = pile_pose(PILE_FRAMES - 1)
        rest_pose = {"gx": 2.1, "gy": -0.1, "turn": 0.14, "tilt": 0.0, "stretch": 0.95, "wind": 0.0}
        pose = {key: last[key] + (rest_pose[key] - last[key]) * k for key in rest_pose}
        press = ease((f - 9) / 3)
        pose["tilt"] += 0.09 * press
        pose["stretch"] -= 0.03 * press
        return pose, False
    if f < 40:
        return {"motion": "hop", "t": 0.1 + 0.9 * (f - 12) / 28}, False
    if f < 98:
        t = (f - 40) / 58
        calm = ease(t / 0.1) * ease((1 - t) / 0.1)
        round_ = t * 2 * math.pi * 2.2
        return {
            "gx": 0.72 * (1 - calm) + calm * (0.72 + 1.15 * math.sin(round_)),
            "gy": calm * (-0.72 + 0.85 * ease((t - 0.55) / 0.4)),
            "turn": 0.16 * calm * math.sin(round_),
            "tilt": 0.05 * calm * math.sin(round_ * 0.5),
            "stretch": 1 + 0.016 * calm * math.sin(f * 0.55),
            "wind": 0.07 * calm * math.sin(f * 0.4),
            "blink": 1 - 0.95 * max(pulse(f, 61, 0.9), pulse(f, 97, 0.9)),
        }, False
    if f < 128:
        return {"motion": "spin", "t": (f - 98) / 29}, f >= 121
    # The page holds the last frame, so it ends on the beam.
    return {
        "tilt": 0.075 * ease((f - 128) / 9),
        "stretch": 1 + 0.015 * math.sin((f - 128) / 17 * math.pi),
        "gx": 0.72,
        "gy": -0.05,
    }, True


def hand():
    """A white pointer hand, like a cursor that came along to help. Its fingertip is the origin."""
    glove = b.vinyl_material(b.hexed("#fff6ec"), roughness=0.5, coat=0.0, soft=0.2, shine=0.3)

    def finger(points, radius):
        shape, faces, normals = b.tube(np.array(points, dtype=float), radius, sides=28)
        item = b.new_object("finger", b.mesh_from(shape, faces, normals))
        item.data.materials.append(glove)
        return item

    def bend(points, count=16):
        a, m, c = (np.array(p, dtype=float) for p in points)
        return [
            (1 - t) ** 2 * a + 2 * t * (1 - t) * m + t * t * c for t in np.linspace(0, 1, count)
        ]

    index = finger(bend(((0.2, 0, 0), (0.9, 0, 0.05), (1.75, 0, 0))), 0.2)
    curled = [
        finger(bend(((1.7, -0.32, z), (1.05, -0.42, z - 0.02), (1.36, -0.05, z - 0.03)), 14), 0.19)
        for z in (-0.36, -0.7)
    ]
    thumb = finger(bend(((1.95, -0.42, 0.18), (1.45, -0.5, 0.1), (1.12, -0.36, -0.12))), 0.17)
    palm = part("box", (1.0, 0.62, 1.16), glove, (2.02, 0, -0.32), bevel=0.27, segments=8)
    cuff = part(
        "cylinder",
        (0.98, 0.98, 0.34),
        b.vinyl_material(b.hexed("#56dcff"), roughness=0.4),
        (2.68, 0, -0.3),
        (0, math.pi / 2, 0),
        bevel=0.12,
        segments=6,
    )
    arm = part(
        "cylinder",
        (0.76, 0.76, 3.0),
        b.vinyl_material(b.hexed("#3a2b52"), roughness=0.6, coat=0.0),
        (4.2, 0, -0.3),
        (0, math.pi / 2, 0),
    )
    item = b.new_object("hand", joined([index, *curled, thumb, palm, cuff, arm]))
    return item


def aside(matrix, strength):
    """Keeps mail off the fingertip and its path in from the right."""
    p = matrix.translation
    if strength <= 0 or p.x < 0.75 or abs(p.z - 1.75) > 0.75 or p.y > 0.4:
        return matrix
    out = matrix.copy()
    up = 1 if p.z > 1.62 else -1
    out.translation.z += (1.75 + up * 0.78 - p.z) * strength
    return out


def roughened(track, rng):
    """Nudges the pieces that settled against the walls outward, each by its own amount."""
    nudges = []
    for matrix in track[-1]:
        x, y, _ = matrix.translation
        out = Vector((0, 0, 0))
        if abs(x) > 1.75:
            out.x = math.copysign(rng.uniform(0, 0.34), x)
        if y < -1.35:
            out.y = -rng.uniform(0, 0.26)
        nudges.append((out, Matrix.Rotation(rng.uniform(-0.3, 0.3) if out.length else 0, 4, "Z")))
    moved = []
    for frame in track:
        pieces = []
        for matrix, (out, turn) in zip(frame, nudges):
            piece = matrix @ turn
            piece.translation += out
            pieces.append(piece)
        moved.append(pieces)
    return moved


def spilled(i, rng, frames, landed):
    """One letter's fall to a spot outside the heap: when it starts, and where it is each frame.

    It rests on top of any letter in `landed` that it overlaps, then joins the list itself.
    """
    if i % 3:
        spot = Vector(
            ((1 if i % 2 else -1) * rng.uniform(2.55, 3.7), rng.uniform(-1.7, 0.5), 0.025)
        )
    else:
        spot = Vector((rng.uniform(-2.2, 2.2), rng.uniform(-2.35, -2.05), 0.025))
    below = [other.z for other in landed if (other - spot).to_2d().length < 0.8]
    if below:
        spot.z = max(below) + 0.05
    landed.append(spot)
    when = 14 + int(115 * i / SPILLED)
    start = Euler([rng.uniform(-2.5, 2.5) for _ in range(3)]).to_quaternion()
    lying = Euler((0, 0 if rng.random() < 0.6 else math.pi, rng.uniform(-3, 3))).to_quaternion()
    height = 7.2 - spot.z
    falling = []
    for frame in range(frames):
        fallen = min(1, 4.9 * (max(0, frame - when) / FPS) ** 2 / height)
        position = spot + Vector((0, 0, height * (1 - fallen)))
        falling.append(Matrix.LocRotScale(position, start.slerp(lying, ease(fallen)), None))
    return when, falling


def story(shape, frames):
    """Frames 0-66 are the scroll; 67 on are the sorting video."""
    tall = shape == "tall"
    poses = [(pile_pose(f), False) for f in range(PILE_FRAMES)] + [
        sort_pose(f) for f in range(SORT_FRAMES)
    ]
    draws = b.capture([("jarvis", [pose for pose, _ in poses])], body=110_000, trim=20_000)[0]
    b.reset(samples=96, threshold=0.025)
    sweep = backdrop()
    rng = random.Random("mail")
    mesh = envelope()[0]
    items = [b.new_object("mail", mesh) for _ in range(MAIL)]
    spawns = []
    for i in range(MAIL):
        when = 4 + int(150 * (i / MAIL) ** 0.62)
        roll = rng.random()
        if roll < 0.4:
            position = (rng.uniform(-1.35, 1.35), rng.uniform(-1.6, -1.3), 7.2)
        elif roll < 0.92:
            position = (rng.choice((-1, 1)) * rng.uniform(1.25, 1.7), rng.uniform(-1.3, 0.2), 7.2)
        else:
            position = (rng.uniform(-0.5, 0.5), rng.uniform(-0.3, 0.3), 7.2)
        spawns.append(
            (when, position, (rng.uniform(-1.2, 1.2), rng.uniform(-1.2, 1.2), rng.uniform(-3, 3)))
        )
    track = drop(
        "story", items, spawns, body_proxy("jarvis", draws[0]), 175, (2.18, -1.76, 0.66, 8)
    )

    # Some pieces get squeezed out of the heap and shoot away. They never appear at all.
    held = [
        i
        for i in range(MAIL)
        if all(
            abs(frame[i].translation.x) < 2.4 and -2.0 < frame[i].translation.y < 0.95
            for frame in track[: (PILE_FRAMES - 1) * 2 + 14]
        )
    ]
    for i, item in enumerate(items):
        if i not in held:
            bpy.data.objects.remove(item, do_unlink=True)
    items, spawns = [items[i] for i in held], [spawns[i] for i in held]
    track = roughened([[frame[i] for i in held] for frame in track], rng)
    # A few land outside the heap, so it doesn't look poured into a box.
    landed = []
    for i in range(SPILLED):
        when, falling = spilled(i, rng, len(track), landed)
        items.append(b.new_object("mail", mesh))
        spawns.append((when, None, None))
        for frame, matrix in zip(track, falling):
            frame.append(matrix)
    count = len(items)

    columns = [
        (side * x, y) for x, y in ((1.63, 0.05), (1.68, -0.62), (2.36, -0.3)) for side in (-1, 1)
    ]
    slots = stacks(count - 3, columns, 0.036, 1)
    slots += [
        facing(x, -1.62 - 0.03 * i, 0.235, 0.35, t)
        for i, (x, t) in enumerate(((-0.5, 0.16), (0.5, -0.16), (0, 0)))
    ]
    shuffled = sorted(
        range(count),
        key=lambda i: (slots[i].translation.z + (9 if i >= count - 3 else 0), rng.random()),
    )
    delays = [0.0] * count
    for rank, i in enumerate(shuffled):
        delays[i] = 16 + 48 * rank / count + (4 if i >= count - 3 else 0)
    # The loop above drops mail at two physics frames per scroll step, then one per video frame.
    burst = track[(PILE_FRAMES - 1) * 2 + 13]
    tidy = Tidy(burst, slots, "sort", delays, lift=8.0, spread=2.0, flight=17, swirl=0.75)

    lights(sweep)
    pointer = hand()
    if tall:
        b.camera((0, 0, 2.35), 22, 4.35, pitch=0.17)
    else:
        # Small enough that the headline clears the antennae.
        b.camera((0, 0, 2.45), 22, 10.8, pitch=0.17)
    bot = b.Boop("jarvis")
    size = (720, 1280) if tall else (1600, 900)
    for f in frames:
        path = b.OUT / "scenes" / f"story-{shape}" / f"{f:03}.png"
        if path.exists():
            continue
        v = f - PILE_FRAMES
        if v < 0:
            rest(items, track[f * 2])
            paint(sweep, blend(CALM, SWAMPED, ease(f / (PILE_FRAMES - 1))))
        else:
            pieces = track[(PILE_FRAMES - 1) * 2 + v] if v < 13 else tidy.at(v - 13)
            rest(items, [aside(m, ease(v / 4) * (1 - ease((v - 16) / 8))) for m in pieces])
            paint(sweep, blend(SWAMPED, SORTED, ease((v - 11) / 7)))
        away = 1 - ease(v / 10) if v < 12 else ease((v - 14) / 13)
        pointer.hide_render = v < 0 or away >= 1
        pointer.matrix_world = Matrix.LocRotScale(
            Vector((1.2 - 0.12 * ease((v - 9) / 3) + away * 5.2, -0.62, 1.62 + away * 0.5)),
            Euler((0, 0.1, -0.24)),
            None,
        )
        waiting = [item for item, (when, *_) in zip(items, spawns) if v < 0 and f * 2 < when]
        for item in items:
            item.hide_render = item in waiting
        _, happy = poses[f]
        bot.pose(draws[f], place(x=-0.07 * pulse(v, 12, 2.5) if v >= 0 else 0), happy=happy)
        b.render(path, *size)


# ---------------------------------------------------------------- the night

NIGHT_FRAMES = 96


def typing(f):
    t = f / NIGHT_FRAMES * 2 * math.pi
    line = (f % 32) / 32
    across = -0.75 + 1.5 * ease(line / 0.82) - 1.5 * ease((line - 0.86) / 0.14)
    return {
        "gx": 0.72 + across,
        "gy": 0.62,
        "nod": 0.05 + 0.014 * math.sin(t * 6),
        "tilt": 0.02 * math.sin(t),
        "stretch": 1 + 0.01 * math.sin(t * 2),
        "wind": 0.04 * math.sin(t + 1),
        "blink": 1 - 0.95 * pulse(f, 58, 1.1),
    }


def busy(f, order, toward=0.72):
    """Eyes on whatever sits in front of the bot. Every wave closes its loop over the clip."""
    t = f / NIGHT_FRAMES * 2 * math.pi
    return {
        "gx": toward + 0.42 * math.sin(t * 2 + order),
        "gy": 0.55 + 0.1 * math.sin(t * 3 + order * 2),
        "turn": 0.14 * (toward - 0.72),
        "nod": 0.05 + 0.02 * math.sin(t * 2 + order),
        "tilt": 0.035 * math.sin(t + order * 1.7),
        "stretch": 1 + 0.012 * math.sin(t * 2 + order),
        "wind": 0.04 * math.sin(t + order),
        "blink": 1 - 0.95 * pulse(f, 14 + 17 * order, 1.1),
    }


def dozing(f):
    t = f / NIGHT_FRAMES * 2 * math.pi
    return {
        "stretch": 0.975 + 0.028 * math.sin(t),
        "nod": 0.1 + 0.03 * math.sin(t),
        "wind": 0.03 * math.sin(t),
    }


# Name, x, y and turn. The headline says they work, so at most one of them may doze.
NIGHT_SHIFT = {
    "wide": [
        ("jarvis", -0.6, 0, 0),
        ("ledger", 1.8, 0.3, 0),
        ("domino", 4.1, 0.4, -0.08),
        ("picasso", 6.35, 0.6, -0.14),
        ("laci", -5.95, 0.6, 0.1),
        ("hearth", -3.1, 0.4, 0.08),
    ],
    "tall": [("jarvis", 0, 0, 0), ("domino", -2.25, 1.5, 0.04), ("picasso", 2.25, 1.5, 0)],
}


def night(shape, frames):
    tall = shape == "tall"
    shift = NIGHT_SHIFT[shape]
    spot = {name: (x, y) for name, x, y, _ in shift}
    poses = {"jarvis": typing, "hearth": dozing}
    # Ledger reads over Jarvis's shoulder.
    toward = {"ledger": -0.3, "domino": 0.5, "picasso": 0.72, "laci": 0.8}
    shots = [
        (
            name,
            [
                poses[name](f) if name in poses else busy(f, order, toward[name])
                for f in range(NIGHT_FRAMES)
            ],
        )
        for order, (name, *_) in enumerate(shift)
    ]
    drawn = b.capture(shots, body=100_000, trim=18_000)
    b.reset(samples=112, threshold=0.025)
    sweep = backdrop(depth=8.5, curve=4)
    paint(sweep, b.hexed("#232a66"))
    # Near-white light at night strength: coloured light would turn one bot into another.
    b.ambient(b.hexed("#c4ccff"), 0.15)
    desk = spot["jarvis"][0]
    glow = (desk + (0 if tall else 0.3), 0, 1.5)
    b.softbox((desk, -1.72, 0.95), glow, 1.3, 42, b.hexed("#b9f4ff"), "SQUARE")
    b.softbox((-5.5, -9, 6.5), (0, 0, 1.2), 7, 980, b.hexed("#f1efff"))
    moonlight = b.softbox((8, 4.4, 8), (0.8, 0.5, 1.4), 3.5, 3000, b.hexed("#e3e9ff"))
    b.softbox((-8, 4, 5), (-1, 0.5, 1.4), 3, 420, b.hexed("#d5d0ff"))
    b.spare([moonlight], sweep)

    shell = b.vinyl_material(b.hexed("#4a5196"), roughness=0.35, coat=0.3, soft=0.0)
    dark = b.vinyl_material(b.hexed("#2b2f5e"), roughness=0.3, coat=0.4, soft=0.0)
    mint = glowing(b.hexed("#86ffcf"), 1.0)

    def put(name, parts, at, turn=(0, 0, 0)):
        item = b.new_object(name, joined(parts))
        item.location, item.rotation_euler = at, turn

    eyes = [
        part("box", (0.1, 0.02, 0.22), mint, (x, -0.036, 0.02), bevel=0.009) for x in (-0.13, 0.13)
    ]
    lid = part("box", (1.72, 0.07, 0.9), shell, bevel=0.034, segments=5)
    put("laptop", [lid, *eyes], (desk, -1.95, 0.49), (0.14, 0, 0))
    base = part("box", (1.72, 1.1, 0.07), shell, bevel=0.03)
    put("base", [base], (desk, -1.42, 0.05))
    lamps = [part("ball", (0.06, 0.03, 0.06), mint, (x, -0.33, 0)) for x in (-0.27, -0.14)]
    case = part("box", (0.86, 0.66, 0.32), dark, bevel=0.07, segments=5)
    put("server", [case, *lamps], (1.42 if tall else 2.95, -1.5, 0.16), (0, 0, -0.16))

    # What the others are busy with: a book, a stack of to-dos, a parcel and some coins.
    x, y = spot["picasso"]
    cover = part("box", (1.15, 0.09, 0.78), matte(b.hexed("#ffd84d")), bevel=0.02)
    pages = part("box", (1.07, 0.09, 0.7), matte(PAPER), (0, 0.05, 0.02), bevel=0.01)
    put("book", [cover, pages], (x, y - 1.55, 0.42), (0.2, 0, 0))
    x, y = spot["domino"]
    for i in range(9):
        mesh, _ = note(PASTELS[i % 4])
        sheet = b.new_object("note", mesh)
        sheet.matrix_world = flat(x - 0.35, y - 1.5, 0.02 + 0.039 * i, 0.3 * math.sin(i * 2.1))
    if not tall:
        x, y = spot["laci"]
        box = b.new_object("parcel", parcel("#d9a066", (0.62, 0.5, 0.42))[0])
        box.matrix_world = flat(x + 0.1, y - 1.6, 0.21, 0.2)
        x, y = spot["ledger"]
        for i in range(5):
            money = b.new_object("coin", coin()[0])
            money.matrix_world = flat(x - 0.2, y - 1.6, 0.05 + 0.1 * i, i * 0.7)

    wide, distance, pitch = (8.4, 26, 0.13) if tall else (17.2, 28, 0.13)
    high = wide * 1280 / 720 if tall else wide * 900 / 1600
    middle = 0.3 * high if tall else 0.335 * high
    b.camera((0, 0, middle), distance, wide, pitch=pitch)

    def sky(across, down):
        """A point by the back wall that shows at these picture fractions."""
        depth = 8.2
        shrink = distance / (distance + depth)
        rise = (0.5 - down) * high / shrink - depth * math.sin(pitch)
        return ((across - 0.5) * wide / shrink, depth, middle + rise / math.cos(pitch))

    rng = random.Random(11)
    star = glowing((1, 0.98, 0.94), 1.0)
    # On a phone the text fills the top of the picture, so the sky's lights keep below it.
    first, last = (0.43, 0.56) if tall else (0.04, 0.5)
    for _ in range(18 if tall else 46):
        size = rng.choice((0.04, 0.05, 0.05, 0.08))
        put(
            "star",
            [part("ball", (size, size, size), star)],
            sky(rng.random(), rng.uniform(first, last)),
        )
    moon = part("ball", (1.35, 0.2, 1.35), glowing(b.hexed("#ffe9a3"), 1.0))
    put("moon", [moon], sky(0.77, 0.47) if tall else sky(0.87, 0.4))

    bots = [
        (b.Boop(name), draws, place(x, y, turn=turn, scale=0.92 if name == "laci" else 1))
        for (name, x, y, turn), draws in zip(shift, drawn)
    ]
    for f in frames:
        path = b.OUT / "scenes" / f"night-{shape}" / f"{f:03}.png"
        if path.exists():
            continue
        for bot, draws, where in bots:
            bot.pose(draws[f], where, happy="asleep" if bot.name == "hearth" else False)
        b.render(path, *((720, 1280) if tall else (1600, 900)))


if __name__ == "__main__":
    scene = b.arg("scene")
    kind, _, which = scene.partition("-")
    if kind == "film":
        film(which, frame_range(96))
    elif kind == "story":
        story(which, frame_range(PILE_FRAMES + SORT_FRAMES))
    elif kind == "night":
        night(which, frame_range(NIGHT_FRAMES))
    else:
        raise SystemExit(f"Unknown scene {scene}")
