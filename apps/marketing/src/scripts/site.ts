import "./common.ts";
import BOXES from "./boxes.json";

const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const near = (el: Element, cb: () => void, margin = "900px") => {
  const o = new IntersectionObserver(
    (e) => {
      if (e.some((x) => x.isIntersecting)) {
        o.disconnect();
        cb();
      }
    },
    { rootMargin: margin },
  );
  o.observe(el);
};
const visible = (el: Element, cb: (on: boolean) => void, threshold = 0) =>
  new IntersectionObserver((e) => cb(e[e.length - 1].isIntersecting), { threshold }).observe(el);

// Safari only plays video from hosts that answer range requests, and static hosts often don't.
// Loading the whole (small) file first works everywhere and makes seeking instant.
async function loadVideo(v: HTMLVideoElement, src: string) {
  const res = await fetch(src);
  if (!res.ok) throw new Error(`${src}: ${res.status}`);
  v.preload = "auto";
  v.src = URL.createObjectURL(await res.blob());
  v.load();
}

let soundOn = true,
  ctx: AudioContext | undefined,
  boopBuf: AudioBuffer | undefined,
  raw: Promise<ArrayBuffer> | undefined;
const soundBtn = document.querySelector<HTMLButtonElement>(".sound")!;
soundBtn.hidden = false;
try {
  soundOn = localStorage.getItem("boop-sound") !== "off";
} catch {}
const paintSound = () => soundBtn.setAttribute("aria-pressed", String(soundOn));
paintSound();
addEventListener("load", () => {
  raw = fetch("/media/boop.mp3").then((r) => r.arrayBuffer());
  raw.catch(() => {});
});
async function sound() {
  if (!soundOn) return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") ctx.resume();
    boopBuf ??= await ctx.decodeAudioData(
      (await (raw ??= fetch("/media/boop.mp3").then((r) => r.arrayBuffer()))).slice(0),
    );
    const s = ctx.createBufferSource(),
      g = ctx.createGain();
    g.gain.value = 0.8;
    s.buffer = boopBuf;
    s.connect(g).connect(ctx.destination);
    s.start();
  } catch {}
}
soundBtn.addEventListener("click", () => {
  soundOn = !soundOn;
  paintSound();
  try {
    localStorage.setItem("boop-sound", soundOn ? "on" : "off");
  } catch {}
  if (soundOn) sound();
});

type Box = { x: number; y: number; w: number; h: number };
const load = (src: string) =>
  new Promise<HTMLImageElement>((ok, no) => {
    const i = new Image();
    i.onload = () =>
      i.decode().then(
        () => ok(i),
        () => ok(i),
      );
    i.onerror = no;
    i.src = src;
  });
const cache = new Map<string, Promise<HTMLImageElement>>();
const img = (s: string) => {
  if (!cache.has(s)) cache.set(s, load(s));
  return cache.get(s)!;
};
const N = 960;
let pointer: { x: number; y: number; t: number } | null = null;
addEventListener(
  "pointermove",
  (e) => {
    pointer = { x: e.clientX, y: e.clientY, t: performance.now() };
  },
  { passive: true },
);
addEventListener(
  "pointerdown",
  (e) => {
    pointer = { x: e.clientX, y: e.clientY, t: performance.now() };
  },
  { passive: true },
);

class Sprite {
  id: string;
  c: CanvasRenderingContext2D;
  box: Box;
  body?: HTMLImageElement;
  eyes?: HTMLImageElement;
  strip?: HTMLImageElement;
  shade?: HTMLImageElement;
  gx = 0;
  gy = 0;
  tx = 0;
  ty = 0;
  start = -1;
  blinkAt = 0;
  last = "";
  constructor(public el: HTMLButtonElement) {
    this.id = el.dataset.bot!;
    this.c = el.querySelector("canvas")!.getContext("2d")!;
    this.box = (BOXES as Record<string, Box>)[this.id];
    this.blinkAt = performance.now() + 1500 + Math.random() * 4000;
  }
  async load() {
    const p = `/media/bots/${this.id}`;
    [this.body, this.eyes] = await Promise.all([img(p + ".webp"), img(p + "-eyes.webp")]);
    [this.shade, this.strip] = await Promise.all([
      img(p + "-boop-shadow.webp"),
      img(p + "-boop.webp"),
    ]);
  }
  boop() {
    this.start = performance.now();
    this.el.classList.add("talk");
  }
  tick(now: number, target: { x: number; y: number } | null) {
    if (!this.body || !this.eyes) return;
    if (this.start >= 0) {
      // A frame's timestamp can predate the click that started the boop.
      const f = Math.max(0, Math.floor((now - this.start) / (1000 / 24)));
      if (this.strip && !still && f < 44) return this.draw("p" + Math.min(19, f));
      if (now - this.start > 2200) {
        this.start = -1;
        this.el.classList.remove("talk");
      }
    }
    if (target && !still) {
      const r = this.el.getBoundingClientRect();
      this.tx = clamp((target.x - (r.left + r.width / 2)) / (innerWidth * 0.32), -1, 1);
      this.ty = clamp((target.y - (r.top + r.height * 0.55)) / (innerHeight * 0.42), -1, 1);
    }
    this.gx += (this.tx - this.gx) * 0.2;
    this.gy += (this.ty - this.gy) * 0.2;
    if (now > this.blinkAt && !still) {
      if (now > this.blinkAt + 130) this.blinkAt = now + 2200 + Math.random() * 4500;
      return this.draw("b");
    }
    this.draw(`g${Math.round(this.gx * 3 + 3)}${Math.round(2 - this.gy * 2)}`);
  }
  draw(k: string) {
    if (k === this.last) return;
    this.last = k;
    const { c, box } = this;
    c.clearRect(0, 0, N, N);
    this.el.querySelector("canvas")!.style.backgroundImage = "none";
    if (k[0] === "p") {
      const f = +k.slice(1);
      for (const s of [this.shade!, this.strip!]) {
        const T = s.width / 5;
        c.drawImage(s, (f % 5) * T, Math.floor(f / 5) * T, T, T, 0, 0, N, N);
      }
      return;
    }
    c.drawImage(this.body!, 0, 0, N, N);
    const w = this.eyes!.width / 7,
      h = this.eyes!.height / 6,
      [i, j] = k === "b" ? [0, 5] : [+k[1], +k[2]];
    c.drawImage(this.eyes!, i * w, j * h, w, h, box.x * N, box.y * N, w, h);
  }
}

const met = new Set<string>();
let heroReady = () => {};
const ready = new Promise<void>((ok) => {
  heroReady = ok;
  setTimeout(ok, 6000);
});
document.querySelectorAll<HTMLElement>("[data-lineup]").forEach((line) => {
  const root = line.closest<HTMLElement>("[data-stage-root]")!,
    flood = root.querySelector<HTMLElement>(".flood")!;
  const hint = root.querySelector<HTMLElement>("[data-hint]");
  const sprites = [...line.querySelectorAll<HTMLButtonElement>("[data-bot]")].map(
    (b) => new Sprite(b),
  );
  let on = false,
    raf = 0,
    wander: { x: number; y: number } | null = null,
    next = 0;
  const loop = (now: number) => {
    // no mouse, or it has been quiet for a while: they look around on their own
    const fresh = pointer && now - pointer.t < 4000;
    if (!fresh && now > next) {
      next = now + 1400 + Math.random() * 1800;
      wander =
        Math.random() < 0.3
          ? { x: innerWidth / 2, y: innerHeight * 0.9 }
          : { x: Math.random() * innerWidth, y: Math.random() * innerHeight };
    }
    for (const s of sprites) s.tick(now, fresh ? pointer : wander);
    if (on) raf = requestAnimationFrame(loop);
  };
  near(line, () => {
    const all = Promise.allSettled(sprites.map((s) => s.load()));
    if (hint) all.then(() => heroReady());
  });
  visible(line, (v) => {
    on = v;
    cancelAnimationFrame(raf);
    if (v) raf = requestAnimationFrame(loop);
  });

  let anim: Animation | undefined;
  sprites.forEach((s) =>
    s.el.addEventListener("click", () => {
      sprites.forEach((o) => o !== s && o.el.classList.remove("talk"));
      sound();
      s.boop();
      const col = s.el.dataset.stage!,
        a = root.getBoundingClientRect(),
        b = s.el.getBoundingClientRect();
      const x = b.left + b.width / 2 - a.left,
        y = b.top + b.height * 0.6 - a.top;
      const done = () => {
        root.style.setProperty("--stage", col);
        flood.style.opacity = "0";
      };
      if (anim) {
        anim.onfinish = null;
        root.style.setProperty("--stage", flood.style.backgroundColor);
        anim.cancel();
      }
      flood.style.backgroundColor = col;
      flood.style.opacity = "1";
      const R = Math.hypot(Math.max(x, a.width - x), Math.max(y, a.height - y));
      anim = still
        ? flood.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150 })
        : flood.animate(
            [
              { clipPath: `circle(0 at ${x}px ${y}px)` },
              { clipPath: `circle(${R}px at ${x}px ${y}px)` },
            ],
            { duration: 620, delay: 110, easing: "cubic-bezier(.3,.7,.2,1)", fill: "backwards" },
          );
      anim.onfinish = () => {
        done();
        anim = undefined;
      };
      if (hint) {
        met.add(s.id);
        hint.textContent =
          met.size < sprites.length
            ? `${met.size} of ${sprites.length} booped`
            : "All six booped. They like you.";
      }
    }),
  );
});

const story = document.querySelector<HTMLElement>("[data-story]")!;
{
  const cv = story.querySelector<HTMLCanvasElement>("[data-pile]")!,
    c = cv.getContext("2d")!;
  const vid = story.querySelector<HTMLVideoElement>("[data-sorted]")!,
    count = story.querySelector<HTMLElement>("[data-count]")!;
  const btn = story.querySelector<HTMLButtonElement>("[data-boop-lead]")!;
  const tall = matchMedia("(max-aspect-ratio: 4/5)").matches,
    dir = tall ? "tall" : "wide",
    LAST = 66;
  const frames: (HTMLImageElement | undefined)[] = [];
  let shown = -1,
    sorted = false,
    p = 0;
  [cv.width, cv.height] = tall ? [720, 1280] : [1600, 900];
  const paint = (i: number) => {
    let k = i;
    while (k >= 0 && !frames[k]) k--; // nearest loaded frame
    if (k < 0 || k === shown) return;
    shown = k;
    c.drawImage(frames[k]!, 0, 0, cv.width, cv.height);
  };
  near(
    story,
    async () => {
      if (document.readyState !== "complete")
        await new Promise((ok) => addEventListener("load", ok, { once: true }));
      await ready; // the bots on the first screen load first
      loadVideo(vid, `/media/story/sorted-${dir}.mp4`).catch(() => {});
      const order = [
        0,
        ...[8, 4, 2, 1].flatMap((s) =>
          Array.from({ length: Math.floor(LAST / s) }, (_, i) => (i + 1) * s),
        ),
      ].filter((v, i, a) => a.indexOf(v) === i);
      let at = 0;
      const work = async () => {
        while (at < order.length) {
          const i = order[at++];
          try {
            frames[i] = await load(`/media/story/${dir}/${String(i).padStart(2, "0")}.webp`);
            update();
          } catch {}
        }
      };
      for (let k = 0; k < 6; k++) work();
    },
    "1400px",
  );
  const setSorted = (v: boolean) => {
    sorted = v;
    story.classList.toggle("sorted", v);
  };
  let timer = 0;
  const finish = () => {
    count.textContent = "3";
    story.classList.add("landed");
    load(`/media/story/end-${dir}.webp`)
      .then((i) => {
        if (sorted) {
          shown = -1;
          c.drawImage(i, 0, 0, cv.width, cv.height);
        }
      })
      .catch(() => {});
  };
  const run = (from: number, loud: boolean) => {
    if (sorted) return;
    setSorted(true);
    if (still) {
      finish();
      if (loud) sound();
      return;
    }
    vid.currentTime = from;
    vid.play().catch(() => finish()); // e.g. iPhone low power mode
    vid.addEventListener("playing", () => story.classList.add("playing"), { once: true });
    if (loud) {
      clearTimeout(timer);
      timer = window.setTimeout(sound, 90);
    }
    // the number drops while Jarvis sorts
    const t0 = performance.now(),
      n0 = +count.textContent!;
    const drop = (now: number) => {
      if (!sorted || story.classList.contains("landed")) return;
      const u = clamp((now - t0 - 700) / 2300);
      count.textContent = String(Math.round(3 + (n0 - 3) * (1 - u) ** 2));
      if (u < 1) requestAnimationFrame(drop);
      else story.classList.add("landed");
    };
    requestAnimationFrame(drop);
  };
  const reset = () => {
    setSorted(false);
    vid.pause();
    story.classList.remove("playing", "landed");
  };
  const update = () => {
    const r = story.getBoundingClientRect();
    p = clamp(-r.top / (r.height - innerHeight));
    const q = clamp(p / 0.66);
    if (sorted) {
      if (p < 0.5) reset();
      else return;
    }
    paint(Math.round(q * LAST));
    count.textContent = String(Math.round(3 + 252 * q * q));
    story.classList.toggle("full", q > 0.55);
    if (p > 0.86) run(0.1, false); // scrolled past without booping: a finger does it
  };
  addEventListener("scroll", update, { passive: true });
  addEventListener("resize", update);
  update();
  btn.addEventListener("click", () => run(0.4, true));
}

document.querySelectorAll<HTMLButtonElement>("[data-film]").forEach((card) => {
  const v = card.querySelector("video")!;
  let mode: "idle" | "boop" = "idle",
    back = 0,
    seen = false;
  const IDLE = 1.05,
    BOOP = 1.58;
  near(card, () => {
    loadVideo(v, v.dataset.src!).catch(() => {});
  });
  const idle = () => {
    if (mode === "idle" && !still && v.src) {
      v.currentTime = 0;
      v.play().catch(() => {});
    }
  };
  const watch = () => {
    if (mode === "idle" && v.currentTime > IDLE) v.pause();
    if (!v.paused) requestAnimationFrame(watch);
  };
  v.addEventListener("play", () => requestAnimationFrame(watch));
  v.addEventListener("loadeddata", () => {
    if (mode === "boop") boop();
    else if (seen && v.paused) idle();
  });
  visible(
    card,
    (on) => {
      seen = on;
      if (on) idle();
      else {
        v.pause();
        if (mode === "boop") {
          mode = "idle";
          card.classList.remove("done");
          v.currentTime = 0;
        }
      }
    },
    0.5,
  );
  const boop = () => {
    v.currentTime = still ? 3.9 : BOOP;
    if (!still) v.play().catch(() => {});
  };
  card.addEventListener("pointerenter", (e) => {
    if (e.pointerType === "mouse" && v.paused) idle();
  });
  card.addEventListener("click", () => {
    clearTimeout(back);
    mode = "boop";
    card.classList.add("done");
    sound();
    if (v.src) boop(); // otherwise it starts as soon as it has loaded
  });
  v.addEventListener("ended", () => {
    back = window.setTimeout(() => {
      mode = "idle";
      card.classList.remove("done");
      v.currentTime = 0;
    }, 2600);
  });
});

{
  const app = document.querySelector<HTMLElement>("[data-app]")!,
    tabs = [...app.querySelectorAll<HTMLButtonElement>("[role=tab]")];
  const pick = (t: HTMLButtonElement, focus = false) => {
    tabs.forEach((o) => {
      const on = o === t;
      o.setAttribute("aria-selected", String(on));
      o.tabIndex = on ? 0 : -1;
      document.getElementById(o.getAttribute("aria-controls")!)!.hidden = !on;
    });
    if (focus) t.focus();
  };
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => pick(t));
    t.addEventListener("keydown", (e) => {
      const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
      if (d) {
        e.preventDefault();
        pick(tabs[(i + d + tabs.length) % tabs.length], true);
      }
    });
  });
  const draft = app.querySelector<HTMLElement>("[data-draft]")!,
    text = draft.querySelector<HTMLElement>("[data-text]")!,
    edit = draft.querySelector<HTMLButtonElement>("[data-edit]")!;
  edit.addEventListener("click", () => {
    const on = text.contentEditable !== "true";
    text.contentEditable = String(on);
    edit.textContent = on ? "Done" : "Edit";
    if (on) {
      text.setAttribute("role", "textbox");
      text.setAttribute("aria-label", "Reply draft");
      text.focus();
    }
  });
  draft.querySelector("[data-send]")!.addEventListener("click", () => {
    text.contentEditable = "false";
    draft.classList.add("sent");
    draft.querySelector("small")!.textContent = "Sent to your landlord";
    draft.querySelector(".draft-acts")!.remove();
    const s = tabs[0].querySelector("small")!;
    s.textContent = "Dozing";
    s.dataset.state = "doze";
    sound();
    setTimeout(
      () => {
        app.querySelector<HTMLElement>("[data-sent]")!.hidden = false;
      },
      still ? 0 : 700,
    );
  });
}

{
  const v = document.querySelector<HTMLVideoElement>("[data-night]")!,
    k = matchMedia("(max-aspect-ratio: 4/5)").matches ? "tall" : "wide";
  v.poster = `/media/night/${k}.webp`;
  near(v, () => {
    loadVideo(v, `/media/night/${k}.mp4`).catch(() => {});
  });
  let on = false;
  const go = () => {
    if (on && !still) v.play().catch(() => {});
  };
  v.addEventListener("loadeddata", go);
  visible(v, (x) => {
    on = x;
    if (on) go();
    else v.pause();
  });
}
