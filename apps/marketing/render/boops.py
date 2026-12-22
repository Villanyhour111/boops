"""Path-traces the app's boops. Geometry comes from capture.mjs, never from here."""

import colorsys
import json
import math
import os
import subprocess
import sys
from pathlib import Path

import bpy
import numpy as np

HERE = Path(__file__).resolve().parent
OUT = Path(os.environ.get("BOOPS_RENDER_OUT", HERE / "out"))
CAST = json.loads((HERE / "cast.json").read_text())

# The renderer is y-up and looks down -z; Blender is z-up and looks along y.
TO_BLENDER = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]], dtype=np.float64)
CAMERA_PITCH = 0.205
VIEW_YAW = -0.11
SHADOW = 6
FUR_POINTS = 5
FUR_LIFT = 0.5
FUR_GLOSS = 0.3
FUR_GLOW = 0.09


def linear(color):
    c = np.clip(np.asarray(color, dtype=np.float64), 0, 1)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def hexed(text):
    return tuple(int(text[i : i + 2], 16) / 255 for i in (1, 3, 5))


def deepened(color, more=1.12, dim=0.94):
    """Shifts saturation and value, never hue. By default a little richer, so a lit surface lands on
    the swatch instead of past it."""
    h, s, v = colorsys.rgb_to_hsv(*color)
    return colorsys.hsv_to_rgb(h, min(1, s * more), min(1, v * dim))


def arg(name, default=None):
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    return argv[argv.index(f"--{name}") + 1] if f"--{name}" in argv else default


def capture(shots, body=150_000, trim=26_000):
    """Asks the app's renderer what it would draw. `shots` is [(cast id, [pose, ...]), ...]."""
    folder = OUT / "geometry"
    request = {
        "out": str(folder),
        "shotsFile": f"shots-{os.getpid()}.json",
        "bodyStrands": body,
        "trimStrands": trim,
        "shots": [{"look": CAST[name], "frames": frames} for name, frames in shots],
    }
    node = os.environ.get("NODE", "node")
    subprocess.run(
        [node, str(HERE / "capture.mjs")], input=json.dumps(request).encode(), check=True, cwd=HERE
    )
    found = folder / request["shotsFile"]
    shots_drawn = json.loads(found.read_text())
    found.unlink()
    return shots_drawn


_loaded = {}


def geometry(file, kind):
    if file not in _loaded:
        _loaded[file] = np.fromfile(OUT / "geometry" / file, dtype=kind)
    return _loaded[file]


def column_major(values, size):
    return np.array(values, dtype=np.float64).reshape(size, size).T


# ---------------------------------------------------------------- materials


class Nodes:
    def __init__(self, name):
        self.material = bpy.data.materials.new(name)
        self.material.use_nodes = True
        self.tree = self.material.node_tree
        self.tree.nodes.clear()

    def add(self, kind, **values):
        node = self.tree.nodes.new(kind)
        for key, value in values.items():
            setattr(node, key, value)
        return node

    def link(self, source, target):
        self.tree.links.new(source, target)

    def math(self, operation, a, b=None, clamp=False):
        node = self.add("ShaderNodeMath", operation=operation, use_clamp=clamp)
        for index, value in enumerate((a, b)):
            if value is None:
                continue
            if isinstance(value, (int, float)):
                node.inputs[index].default_value = value
            else:
                self.link(value, node.inputs[index])
        return node.outputs[0]

    def finish(self, shader):
        output = self.add("ShaderNodeOutputMaterial")
        self.link(shader, output.inputs["Surface"])
        return self.material


def rgba(color):
    return (*linear(color), 1)


_materials = {}


def cached(key, make):
    if key not in _materials:
        _materials[key] = make()
    return _materials[key]


def fur_material(color):
    def make():
        n = Nodes("fur")
        hair = n.add("ShaderNodeHairInfo")
        shade = n.add("ShaderNodeAttribute", attribute_name="shade")
        form = n.add("ShaderNodeAttribute", attribute_name="form")
        crown = n.add("ShaderNodeAttribute", attribute_name="crown")
        # The app lightens each strand toward its tip and varies strands by a tenth.
        along = n.math("MULTIPLY", hair.outputs["Intercept"], 0.75)
        vary = n.math("MULTIPLY", shade.outputs["Fac"], 0.3)
        blend = n.math("ADD", along, vary, clamp=True)

        def ramp(low, high, lift):
            mix = n.add("ShaderNodeMix", data_type="RGBA")
            # Light bounces between strands and deepens with each bounce, so start from paler dye.
            base = linear(color) ** lift
            bright = linear(deepened(color, 0.86, 1.12)) ** lift
            mix.inputs["A"].default_value = (*np.clip(base * low, 0, 1), 1)
            mix.inputs["B"].default_value = (*np.clip(base * high, 0, 1), 1)
            n.link(blend, mix.inputs["Factor"])
            top = n.add("ShaderNodeMix", data_type="RGBA")
            n.link(crown.outputs["Fac"], top.inputs["Factor"])
            n.link(mix.outputs["Result"], top.inputs["A"])
            top.inputs["B"].default_value = (*np.clip(bright, 0, 1), 1)
            shaped = n.add("ShaderNodeVectorMath", operation="SCALE")
            n.link(top.outputs["Result"], shaped.inputs[0])
            n.link(form.outputs["Fac"], shaped.inputs["Scale"])
            return shaped.outputs[0]

        soft = ramp(0.86, 1.0, FUR_LIFT)
        diffuse = n.add("ShaderNodeBsdfDiffuse")
        through = n.add("ShaderNodeBsdfTranslucent")
        velvet = n.add("ShaderNodeMixShader")
        velvet.inputs[0].default_value = 0.38
        n.link(soft, diffuse.inputs["Color"])
        n.link(soft, through.inputs["Color"])
        n.link(diffuse.outputs[0], velvet.inputs[1])
        n.link(through.outputs[0], velvet.inputs[2])
        gloss = n.add("ShaderNodeBsdfHairPrincipled", parametrization="COLOR")
        gloss.inputs["Roughness"].default_value = 0.6
        gloss.inputs["Radial Roughness"].default_value = 0.85
        gloss.inputs["IOR"].default_value = 1.2
        n.link(ramp(0.86, 1.0, 1.0), gloss.inputs["Color"])
        mix = n.add("ShaderNodeMixShader")
        mix.inputs[0].default_value = FUR_GLOSS
        n.link(velvet.outputs[0], mix.inputs[1])
        n.link(gloss.outputs[0], mix.inputs[2])
        glow = n.add("ShaderNodeEmission")
        glow.inputs["Strength"].default_value = FUR_GLOW
        n.link(ramp(0.8, 1.0, 1.0), glow.inputs["Color"])
        both = n.add("ShaderNodeAddShader")
        n.link(mix.outputs[0], both.inputs[0])
        n.link(glow.outputs[0], both.inputs[1])
        return n.finish(both.outputs[0])

    return cached(("fur", tuple(color)), make)


def undercoat_material(color):
    """The skin between the strands."""

    def make():
        n = Nodes("undercoat")
        bsdf = n.add("ShaderNodeBsdfDiffuse")
        bsdf.inputs["Color"].default_value = (*(linear(color) ** 0.7 * 0.72), 1)
        return n.finish(bsdf.outputs[0])

    return cached(("undercoat", tuple(color)), make)


def vinyl_material(color, roughness=0.36, coat=0.2, soft=0.15, shine=0.3):
    """The app's toy plastic: paler on top; below, warm colours turn orange and cream turns pink."""

    def make():
        n = Nodes("vinyl")
        info = n.add("ShaderNodeNewGeometry")
        axes = n.add("ShaderNodeSeparateXYZ")
        n.link(info.outputs["Normal"], axes.inputs[0])
        up = axes.outputs["Z"]
        below = n.math("POWER", n.math("MAXIMUM", n.math("MULTIPLY", up, -1), 0), 1.4)
        warm = n.add("ShaderNodeMix", data_type="RGBA")
        cream = color[0] > 0.9 and color[2] > 0.6
        tint = 0.5 if cream else 0.6 * color[0] * (1 - color[2])
        n.link(n.math("MULTIPLY", below, tint), warm.inputs["Factor"])
        warm.inputs["A"].default_value = rgba(deepened(color))
        warm.inputs["B"].default_value = rgba((1, 0.6, 0.58) if cream else (1, 0.5, 0.06))
        pale = n.add("ShaderNodeMix", data_type="RGBA")
        n.link(n.math("MULTIPLY", n.math("MAXIMUM", up, 0), 0.08), pale.inputs["Factor"])
        n.link(warm.outputs["Result"], pale.inputs["A"])
        pale.inputs["B"].default_value = (1, 1, 1, 1)
        bsdf = n.add("ShaderNodeBsdfPrincipled")
        n.link(pale.outputs["Result"], bsdf.inputs["Base Color"])
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Specular IOR Level"].default_value = shine
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.16
        bsdf.inputs["Subsurface Weight"].default_value = soft
        bsdf.inputs["Subsurface Radius"].default_value = (1, 0.6, 0.4)
        bsdf.inputs["Subsurface Scale"].default_value = 0.05
        return n.finish(bsdf.outputs[0])

    return cached(("vinyl", tuple(color), roughness, coat, soft, shine), make)


def pupil_material(button):
    """The app's pupil, unlit: near-black glass, faintly paler at the rim, with two catchlights.

    The app places catchlights by the surface normal. Here they are pinned to where that puts them
    at rest, so they keep their size when the eye turns a long way to follow the pointer.
    """

    def make():
        n = Nodes("pupil")
        info = n.add("ShaderNodeNewGeometry")
        view = n.add(
            "ShaderNodeVectorTransform",
            vector_type="NORMAL",
            convert_from="WORLD",
            convert_to="CAMERA",
        )
        n.link(info.outputs["Normal"], view.inputs[0])
        axes = n.add("ShaderNodeSeparateXYZ")
        n.link(view.outputs[0], axes.inputs[0])
        above = n.math("MAXIMUM", axes.outputs["Y"], 0)
        below = n.math("POWER", n.math("MAXIMUM", n.math("MULTIPLY", axes.outputs["Y"], -1), 0), 3)
        facing = n.math("ABSOLUTE", axes.outputs["Z"])
        rim = n.math(
            "MULTIPLY", n.math("POWER", n.math("SUBTRACT", 1, facing, clamp=True), 2), 0.067
        )
        shade = n.add("ShaderNodeCombineColor")
        for channel, base, up, down in (
            ("Red", 0.034, 0.05, 0.087),
            ("Green", 0.019, 0.048, 0.049),
            ("Blue", 0.066, 0.061, 0.048),
        ):
            glass = n.math("ADD", n.math("MULTIPLY", above, up), n.math("MULTIPLY", below, down))
            n.link(n.math("ADD", n.math("ADD", glass, rim), base), shade.inputs[channel])
        # The app mixes these numbers as display values.
        display = n.add("ShaderNodeGamma")
        display.inputs["Gamma"].default_value = 2.2
        n.link(shade.outputs[0], display.inputs["Color"])

        ball = n.add("ShaderNodeAttribute", attribute_name="ball")
        unit = n.add("ShaderNodeVectorMath", operation="NORMALIZE")
        n.link(ball.outputs["Vector"], unit.inputs[0])
        spots = (
            (((-0.12, 0.54, 0.84), 0.135, 1.0), ((0.43, 0.32, 0.84), 0.075, 0.72))
            if button
            else (((-0.05, 0.57, 0.81), 0.235, 1.0), ((0.73, 0.18, 0.66), 0.105, 0.72))
        )
        glow = None
        for towards, radius, strength in spots:
            dot = n.add("ShaderNodeVectorMath", operation="DOT_PRODUCT")
            n.link(unit.outputs[0], dot.inputs[0])
            dot.inputs[1].default_value = tuple(np.array(towards) / np.linalg.norm(towards))
            spot = n.add("ShaderNodeMapRange", interpolation_type="SMOOTHSTEP")
            n.link(dot.outputs["Value"], spot.inputs["Value"])
            spot.inputs["From Min"].default_value = math.cos(radius * 1.12)
            spot.inputs["From Max"].default_value = math.cos(radius * 0.88)
            lit = n.math("MULTIPLY", spot.outputs[0], strength)
            glow = lit if glow is None else n.math("MAXIMUM", glow, lit)
        mix = n.add("ShaderNodeMix", data_type="RGBA")
        n.link(glow, mix.inputs["Factor"])
        n.link(display.outputs[0], mix.inputs["A"])
        mix.inputs["B"].default_value = (1, 0.985, 0.96, 1)
        light = n.add("ShaderNodeEmission")
        n.link(mix.outputs["Result"], light.inputs["Color"])
        return n.finish(light.outputs[0])

    return cached(("pupil", button), make)


def pupil_black():
    return vinyl_material((0.085, 0.045, 0.1), roughness=0.6, coat=0.0, soft=0.0, shine=0.08)


def material_for(draw, dye, button=False):
    style, ink = draw["style"], draw["ink"]
    if draw["kind"] == "fur":
        return fur_material(dye or ink)
    if style == 0:
        return undercoat_material(dye or ink)
    if style == 2:
        return pupil_material(button)
    if style == 1:
        return vinyl_material(ink, roughness=0.3, coat=0.35, soft=0.0)
    if style == 4:
        return pupil_black()
    if ink[0] == 1 and ink[2] < 0.06:
        # The star's glaze bleaches toward apricot; this lands on the app's lemon.
        return vinyl_material((1, 0.8, 0.02), roughness=0.5, coat=0.08)
    return vinyl_material(ink)


# ---------------------------------------------------------------- geometry


def new_object(name, data):
    item = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(item)
    return item


def mesh_from(points, faces, normals=None, name="mesh"):
    mesh = bpy.data.meshes.new(name)
    mesh.vertices.add(len(points))
    mesh.vertices.foreach_set("co", np.asarray(points, dtype=np.float32).ravel())
    faces = np.asarray(faces, dtype=np.int32)
    mesh.loops.add(faces.size)
    mesh.loops.foreach_set("vertex_index", faces.ravel())
    mesh.polygons.add(len(faces))
    mesh.polygons.foreach_set(
        "loop_start", np.arange(0, faces.size, faces.shape[1], dtype=np.int32)
    )
    mesh.update(calc_edges=True)
    if normals is not None:
        mesh.polygons.foreach_set("use_smooth", np.ones(len(faces), dtype=bool))
        mesh.normals_split_custom_set_from_vertices(normals.tolist())
    return mesh


def smoothstep(low, high, x):
    t = np.clip((x - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def arc(half=0.62, rise=0.42, points=22):
    """A closed eye on the unit eyeball: happy when it rises, asleep when it sags."""
    u = np.linspace(-1, 1, points)
    x = half * u
    y = rise * (1 - u * u) - rise * 0.55
    z = np.sqrt(np.maximum(1 - x * x - y * y, 0.05)) * 1.045
    return np.stack([x, y, z], axis=1)


def tube(path, radius, sides=14):
    """A round-ended tube along `path`, as points and quads."""
    ends = 5
    steps = np.gradient(path, axis=0)
    steps /= np.linalg.norm(steps, axis=1, keepdims=True)
    theta = np.linspace(0, math.pi / 2, ends + 1)[:-1]
    centres = [path[0] - steps[0] * radius * math.cos(a) for a in theta]
    sizes = [radius * math.sin(a) for a in theta]
    axes = [steps[0]] * ends
    centres += list(path)
    sizes += [radius] * len(path)
    axes += list(steps)
    centres += [path[-1] + steps[-1] * radius * math.cos(a) for a in theta[::-1]]
    sizes += [radius * math.sin(a) for a in theta[::-1]]
    axes += [steps[-1]] * ends
    side = np.array([0, -1.0, 0])
    angles = np.linspace(0, 2 * math.pi, sides, endpoint=False)
    rows, normals = [], []
    for centre, size, axis in zip(centres, sizes, axes):
        a = np.cross(axis, side)
        a /= np.linalg.norm(a)
        c = np.cross(a, axis)
        ring = np.cos(angles)[:, None] * a + np.sin(angles)[:, None] * c
        rows.append(centre + ring * max(size, 1e-4))
        normals.append(ring)
    points = np.concatenate(rows)
    faces = [
        (
            r * sides + i,
            (r + 1) * sides + i,
            (r + 1) * sides + (i + 1) % sides,
            r * sides + (i + 1) % sides,
        )
        for r in range(len(rows) - 1)
        for i in range(sides)
    ]
    return points, faces, np.concatenate(normals)


class Boop:
    """One bot: an object per draw call, re-posed by rewriting its points in world space."""

    def __init__(self, name):
        self.name = name
        # Light bouncing inside deep fur shifts some hues; a dye lands them back on the app's coat.
        self.dye = hexed(CAST[name]["dye"]) if "dye" in CAST[name] else None
        self.parts = []
        self.last = []
        self.smiles = []
        self.eyes = []

    def pose(self, draws, place=None, happy=False, drift=(0, 0)):
        """`place` is a 4x4 in Blender space that moves the whole bot, feet at the origin.

        `happy` closes the eyes under coat-coloured lids, like the app's sleepy face; "asleep" does
        the same with the lids' line hanging down. `drift` slides
        button eyes, which have no pupil to turn, over the face.
        """
        place = np.eye(4) if place is None else np.asarray(place, dtype=np.float64)
        # The first draw is the contact shadow: camera * T(0,0,.002) * S. Undo it to find the world.
        first = column_major(draws[0]["M"], 4)
        camera = first @ np.linalg.inv(
            np.array([[1.34, 0, 0, 0], [0, 0.002, 0, 0], [0, 0, 1.008, 0.002], [0, 0, 0, 1.0]])
        )
        turn = np.eye(4)
        turn[0, 0] = turn[2, 2] = math.cos(VIEW_YAW)
        turn[0, 2], turn[2, 0] = math.sin(VIEW_YAW), -math.sin(VIEW_YAW)
        world = np.eye(4)
        world[:3, :3] = TO_BLENDER
        base = place @ world @ turn @ np.linalg.inv(camera)
        self.draws = draws = [draw for draw in draws if draw["style"] != SHADOW]
        button = not any(draw["style"] == 1 for draw in draws)
        coat = next(draw["ink"] for draw in draws if draw["kind"] == "fur")
        balls = [
            i
            for i, draw in enumerate(draws)
            if draw["kind"] == "mesh" and draw["style"] == (2 if button else 1)
        ]
        # One closed eye reads as a nose with a frown, so cyclopes beam with a wide pupil instead.
        beam = bool(happy) and len(balls) == 1
        if not button:
            drift = (0, 0)
        self.eyes = []
        for index, draw in enumerate(draws):
            matrix = base @ column_major(draw["M"], 4)
            if happy and button and draw["kind"] == "fur":
                # The parting around an open eye would show as a bruise around a closed one.
                x, y, across, up = draw["mask"]
                draw = {**draw, "mask": [x, y, across, up * 0.3]}
            if beam and draw["style"] == 2 and draw["kind"] == "mesh":
                matrix = matrix @ np.diag([1.24, 1.2, 1.1, 1])
            if CAST[self.name]["extra"] == "ears" and draw["style"] == 8:
                # At this size the ear's own fur blotches its lining, so lift the lining clear.
                matrix = matrix @ np.array(
                    [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0.85], [0, 0, 0, 1.0]]
                )
            if index in balls:
                if button and any(drift):
                    # Unit-ball space, so the slide scales with the eye.
                    slide = np.eye(4)
                    slide[:3, 3] = (drift[0], drift[1], -0.32 * (drift[0] ** 2 + drift[1] ** 2))
                    matrix = matrix @ slide
                self.eyes.append(matrix)
            state = (
                draw["vertex"],
                tuple(draw["mask"]),
                draw.get("wind"),
                tuple(drift),
                matrix.round(7).tobytes(),
            )
            if index == len(self.parts):
                make = self._fur if draw["kind"] == "fur" else self._mesh
                self.parts.append(
                    make(draw, matrix, drift) if draw["kind"] == "fur" else make(draw, matrix)
                )
                self.last.append(state)
            elif state != self.last[index]:
                self.last[index] = state
                if draw["kind"] == "fur":
                    self._comb(self.parts[index], draw, matrix, drift)
                else:
                    self._move(self.parts[index], draw, matrix)
            if draw["style"] in (1, 2) and draw["kind"] == "mesh":
                self.parts[index].hide_render = bool(happy) and not beam
        for smile in self.smiles:
            bpy.data.objects.remove(smile, do_unlink=True)
        self.smiles = (
            self._smile(draws[balls[0]], coat, button, happy) if happy and not beam else []
        )
        return self

    def _smile(self, ball, coat, button, mood):
        made = []
        for matrix in self.eyes:
            size = np.linalg.norm(matrix[:3, 0])
            if not button:
                lid = matrix @ np.diag([1.03, 1.03, 1.03, 1])
                item = self._mesh(ball, lid)
                item.data.materials.clear()
                item.data.materials.append(
                    vinyl_material(
                        [v * 0.88 for v in self.dye or coat],
                        roughness=0.85,
                        coat=0.0,
                        soft=0.0,
                        shine=0.08,
                    )
                )
                made.append(item)
            rise = (0.75 if button else 0.42) * (-1 if mood == "asleep" else 1)
            path = arc(0.95 if button else 0.62, rise)
            path = path @ matrix[:3, :3].T + matrix[:3, 3]
            points, faces, normals = tube(path, size * (0.26 if button else 0.13))
            item = new_object(f"{self.name}-smile", mesh_from(points, faces, normals))
            item.data.materials.append(pupil_black())
            made.append(item)
        return made

    def objects(self):
        return [*self.parts, *self.smiles]

    def _points(self, draw, matrix):
        data = geometry(draw["vertex"], np.float32).reshape(-1, 6)
        points = data[:, :3] @ matrix[:3, :3].T + matrix[:3, 3]
        normals = data[:, 3:] @ np.linalg.inv(matrix[:3, :3])
        normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-9)
        return points, normals

    def _mesh(self, draw, matrix):
        points, normals = self._points(draw, matrix)
        faces = geometry(draw["index"], np.uint16).reshape(-1, 3)
        item = new_object(f"{self.name}-part", mesh_from(points, faces, normals))
        item.data.materials.append(
            material_for(draw, self.dye, CAST[self.name]["face"] == "button")
        )
        if draw["style"] == 2:
            unit = geometry(draw["vertex"], np.float32).reshape(-1, 6)[:, :3]
            item.data.attributes.new("ball", "FLOAT_VECTOR", "POINT").data.foreach_set(
                "vector", unit.ravel()
            )
        return item

    def _move(self, item, draw, matrix):
        points, normals = self._points(draw, matrix)
        item.data.vertices.foreach_set("co", points.astype(np.float32).ravel())
        item.data.normals_split_custom_set_from_vertices(normals.tolist())
        item.data.update()

    def _strands(self, draw, matrix, drift=(0, 0)):
        """The strand vertex shader, minus the camera."""
        data = geometry(draw["vertex"], np.float32).reshape(-1, 12).astype(np.float64)
        root, normal, bend, seed = data[:, :3], data[:, 3:6], data[:, 6:9], data[:, 9:]
        x, y, w, h = draw["mask"]
        side = np.abs(root[:, 0] - drift[0] * 0.18)
        near = np.hypot((side - x) / w, (root[:, 1] - drift[1] * 0.224 - y) / h)
        # A sliding button eye needs a wider parting; easing it in avoids a jump as the slide starts.
        near = near / (1 + 0.15 * min(1, math.hypot(*drift) * 6))
        masked = (1 - smoothstep(0.85, 1.34, near)) * smoothstep(0.42, 0.71, root[:, 2])
        length = (seed[:, 0] * (1 - 0.49 * masked))[:, None, None]
        curve = bend.copy()
        curve[:, 0] += draw["wind"] * (0.48 + root[:, 1] * 0.23)
        t = np.linspace(0, 1, FUR_POINTS)[None, :, None]
        points = (
            root[:, None]
            + normal[:, None] * (length * (t - 0.21 * t * t) - 0.012)
            + curve[:, None] * (length * t * (0.35 + 0.76 * t))
        )
        # Two of the app's shading terms that real light only hints at: undersides darken, which
        # parts the wing lobes, and a soft halo sits behind the eyes.
        up = normal @ np.linalg.inv(matrix[:3, :3])
        up /= np.maximum(np.linalg.norm(up, axis=1, keepdims=True), 1e-9)
        key = up @ np.array([-0.535, -0.427, 0.73])
        halo = (1 - smoothstep(0.63, 1.48, near)) * smoothstep(0.26, 0.64, root[:, 2])
        form = np.clip(0.88 + 0.1 * key + 0.13 * up[:, 2], 0.68, 1.04) * (1 - 0.42 * halo)
        # And one more: it pales steadily toward the crown.
        crown = 0.7 * smoothstep(0.0, 1.0, up[:, 2]) * (1 - halo)
        shading = {"form": form, "crown": crown, "shade": seed[:, 2]}
        return points @ matrix[:3, :3].T + matrix[:3, 3], seed, shading

    def _fur(self, draw, matrix, drift):
        points, seed, shading = self._strands(draw, matrix, drift)
        curves = bpy.data.hair_curves.new(f"{self.name}-fur")
        curves.add_curves([FUR_POINTS] * len(points))
        curves.position_data.foreach_set("vector", points.astype(np.float32).ravel())
        t = np.linspace(0, 1, FUR_POINTS)[None]
        # Denser fur than the app's needs thinner strands to keep the same coverage.
        density = 150_000 / 68_000
        width = seed[:, 1:2] * (1 - 0.93 * t) / math.sqrt(density)
        radius = curves.attributes.new("radius", "FLOAT", "POINT")
        radius.data.foreach_set("value", width.astype(np.float32).ravel())
        for key, values in shading.items():
            curves.attributes.new(key, "FLOAT", "CURVE").data.foreach_set(
                "value", values.astype(np.float32)
            )
        item = new_object(f"{self.name}-fur", curves)
        curves.materials.append(material_for(draw, self.dye))
        return item

    def _comb(self, item, draw, matrix, drift):
        points, _, shading = self._strands(draw, matrix, drift)
        item.data.position_data.foreach_set("vector", points.astype(np.float32).ravel())
        for key, values in shading.items():
            item.data.attributes[key].data.foreach_set("value", values.astype(np.float32))
        item.data.update_tag()


# ---------------------------------------------------------------- stage


def reset(samples=192, threshold=0.012):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    _materials.clear()
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    preferences = bpy.context.preferences.addons["cycles"].preferences
    preferences.compute_device_type = "METAL"
    preferences.get_devices()
    for device in preferences.devices:
        device.use = device.type == "METAL"
    cycles = scene.cycles
    cycles.device = "GPU"
    cycles.samples = int(arg("samples", samples))
    cycles.use_adaptive_sampling = True
    cycles.adaptive_threshold = threshold
    cycles.use_denoising = True
    cycles.denoiser = "OPENIMAGEDENOISE"
    cycles.denoising_use_gpu = True
    cycles.max_bounces = 14
    cycles.diffuse_bounces = 5
    cycles.glossy_bounces = 6
    cycles.transmission_bounces = 12
    cycles.sample_clamp_indirect = 8
    cycles.caustics_reflective = False
    cycles.caustics_refractive = False
    scene.cycles_curves.shape = "RIBBONS"
    scene.cycles_curves.subdivisions = 2
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.render.use_persistent_data = False
    scene.render.image_settings.file_format = "PNG"
    scene.world = bpy.data.worlds.new("world")
    scene.world.use_nodes = True
    return scene


def ambient(color, strength):
    background = bpy.context.scene.world.node_tree.nodes["Background"]
    background.inputs["Color"].default_value = rgba(color)
    background.inputs["Strength"].default_value = strength


def look_at(item, target):
    from mathutils import Vector

    direction = Vector(target) - item.location
    item.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def softbox(location, target, size, power, color=(1, 1, 1), shape="DISK"):
    light = bpy.data.lights.new("softbox", "AREA")
    light.shape = shape
    light.size = size
    light.energy = power
    light.color = tuple(linear(color))
    item = new_object("softbox", light)
    item.location = location
    look_at(item, target)
    return item


def spare(lights, item):
    """Keeps `lights` off `item`."""
    group = bpy.data.collections.new("spared")
    group.objects.link(item)
    group.collection_objects[0].light_linking.link_state = "EXCLUDE"
    for light in lights:
        light.light_linking.receiver_collection = group


def studio(power=1.0, target=(0, 0, 1.1)):
    """The app's light: a warm-white key from the upper left, a soft fill, two kicks from behind."""
    return [
        softbox((-4.6, -5.2, 7.2), target, 5.0, 900 * power, (1, 0.985, 0.96)),
        softbox((5.5, -5.5, 3.2), target, 6.0, 260 * power, (0.95, 0.97, 1)),
        softbox((4.2, 4.6, 5.6), target, 3.4, 400 * power, (0.88, 0.94, 1)),
        softbox((-4.8, 4.2, 4.4), target, 3.4, 220 * power, (1, 0.95, 0.92)),
    ]


def camera(target, distance, width, pitch=CAMERA_PITCH, yaw=0.0):
    """A long lens at the app's downward tilt, framing `width` units across at the target."""
    data = bpy.data.cameras.new("camera")
    item = new_object("camera", data)
    x, y, z = target
    item.location = (
        x + distance * math.cos(pitch) * math.sin(yaw),
        y - distance * math.cos(pitch) * math.cos(yaw),
        z + distance * math.sin(pitch),
    )
    look_at(item, target)
    data.sensor_fit = "HORIZONTAL"
    data.angle = 2 * math.atan(width / 2 / distance)
    data.clip_end = 200
    bpy.context.scene.camera = item
    # Without a render first, the camera would still report sitting at the origin.
    bpy.context.view_layer.update()
    return item


def floor(catcher=False):
    """Bounces light and hides the void below. The page paints its own colour, so nobody sees it."""
    points = np.array([[-30, -30, 0], [30, -30, 0], [30, 30, 0], [-30, 30, 0]], dtype=float)
    item = new_object("floor", mesh_from(points, [[0, 1, 2, 3]]))
    n = Nodes("floor")
    bsdf = n.add("ShaderNodeBsdfDiffuse")
    bsdf.inputs["Color"].default_value = (0.5, 0.48, 0.47, 1)
    item.data.materials.append(n.finish(bsdf.outputs[0]))
    item.visible_camera = catcher
    item.is_shadow_catcher = catcher
    return item


def render(path, width, height, region=None):
    """`region` is (left, top, right, bottom) in 0..1, and crops the file to it."""
    scene = bpy.context.scene
    scene.render.resolution_x, scene.render.resolution_y = width, height
    scene.render.resolution_percentage = int(arg("percent", 100))
    scene.render.use_border = scene.render.use_crop_to_border = region is not None
    if region:
        left, top, right, bottom = region
        scene.render.border_min_x, scene.render.border_max_x = left, right
        scene.render.border_min_y, scene.render.border_max_y = 1 - bottom, 1 - top
    scene.render.filepath = str(path)
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.render.render(write_still=True)
