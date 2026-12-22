"""The line-up: a still, 7x5 gazes, a blink and a 20-frame boop for each bot.

blender -b --factory-startup -P lineup.py -- [--who jarvis,domino] [--samples 160] [--percent 100]
"""

import json
import sys
from pathlib import Path

from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import boops as b
import numpy as np

STILL, BOOP = 960, 640
# The square cell in world units, with the ground at 85% of its height.
CELL, GROUND = 4.1, 0.85
COLUMNS, ROWS, FRAMES = 7, 5, 20
# The app draws winged bots smaller too, so the wings fit.
SIZES = {"laci": 0.88}


def gaze(column, row):
    """Turns the app's eyes so the middle cell looks straight out. Row 0 looks down.

    A pupil turned too far sinks into its eyeball and shows as a bean, so the reach shrinks upward
    and at the corners.
    """
    across, down = (column - 3) / 3, (2 - row) / 2
    reach = 1 - 0.2 * abs(across * down)
    pose = {
        "gx": 0.72 + across * 1.12 * reach,
        "gy": 0.02 + down * (0.95 if down > 0 else 0.62) * reach,
    }
    return pose, (across * 0.34 + 0.12, -down * 0.27 + 0.04)


def boop(frame):
    """The app's hop, a little quicker, then a happy squint that the page holds."""
    t = min(1.0, (frame + 1) / 19)
    eyes = {} if t < 0.62 else {"blink": 1}
    return {"motion": "hop", "t": t, **eyes}, t >= 0.62


def eye_reach(name):
    """What a gaze or a blink can change, in cell fractions: the eyes plus the fur they part."""
    mono = b.CAST[name]["face"] == "mono"
    half = 0.66 if mono else 0.8
    return half, 0.62 if mono else 0.52


def snapped(value):
    """Rounds to 6 px, so the page's copy of the box lands on whole pixels."""
    return round(value * STILL / 6) * 6 / STILL


class Booth:
    """One bot in front of the camera, over a floor only its shadow and bounced light show."""

    def __init__(self, name):
        self.name = name
        self.folder = b.OUT / "lineup" / name
        self.scene = b.reset(samples=256, threshold=0.01)
        self.scene.render.film_transparent = True
        self.scene.render.use_persistent_data = True
        # The eye box is measured against these, even when the still is already rendered.
        self.scene.render.resolution_x = self.scene.render.resolution_y = STILL
        b.ambient((1, 1, 1), 0.52)
        b.studio(0.84)
        self.floor = b.floor()
        b.camera((0, 0, (GROUND - 0.5) * CELL / 0.979), 18, CELL)
        self.bot = b.Boop(name)
        self.size = SIZES.get(name, 1)

    def pose(self, draws, **look):
        self.bot.pose(draws, np.diag([self.size, self.size, self.size, 1]), **look)

    def shoot(self, file, pixels, region=None):
        path = self.folder / f"{file}.png"
        if not path.exists():
            b.render(path, pixels, pixels, region)

    def shoot_shadow(self, file):
        path = self.folder / f"{file}-shadow.png"
        if path.exists():
            return
        floor, cycles = self.floor, self.scene.cycles
        floor.visible_camera = floor.is_shadow_catcher = True
        samples, cycles.samples = cycles.samples, 48
        for item in self.bot.objects():
            item.visible_camera = False
        b.render(path, 320, 320)
        for item in self.bot.objects():
            item.visible_camera = True
        floor.visible_camera = floor.is_shadow_catcher = False
        cycles.samples = samples

    def eye_box(self):
        centres = [
            world_to_camera_view(self.scene, self.scene.camera, Vector(m[:3, 3]))
            for m in self.bot.eyes
        ]
        x = sum(c.x for c in centres) / len(centres)
        y = 1 - sum(c.y for c in centres) / len(centres)
        half, tall = (v * self.size / CELL for v in eye_reach(self.name))
        box = tuple(snapped(v) for v in (x - half, y - tall, x + half, y + tall))
        (self.folder / "box.json").write_text(json.dumps(box))
        return box


def main():
    names = b.arg("who", ",".join(b.CAST)).split(",")
    cells = [(column, row) for row in range(ROWS) for column in range(COLUMNS)]
    gazes = [gaze(*cell) for cell in cells]
    boops = [boop(frame) for frame in range(FRAMES)]
    poses = [{}, {"blink": 0.05}, *(pose for pose, _ in gazes), *(pose for pose, _ in boops)]
    for name, draws in zip(names, b.capture([(name, poses) for name in names])):
        booth = Booth(name)
        booth.pose(draws[0])
        booth.shoot("still", STILL)
        booth.shoot_shadow("still")
        box = booth.eye_box()
        for (column, row), (_, drift), drawn in zip(cells, gazes, draws[2:]):
            booth.pose(drawn, drift=drift)
            booth.shoot(f"gaze-{column}{row}", STILL, box)
        booth.pose(draws[1])
        booth.shoot("blink", STILL, box)
        for frame, ((_, happy), drawn) in enumerate(zip(boops, draws[2 + len(cells) :])):
            booth.pose(drawn, happy=happy)
            booth.shoot(f"boop-{frame:02}", BOOP)
            booth.shoot_shadow(f"boop-{frame:02}")


if __name__ == "__main__":
    main()
