// Copy buttons, on every page that has one.
document.querySelectorAll<HTMLButtonElement>("[data-copy]").forEach((b) => {
  let t = 0;
  b.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(b.dataset.copy!);
    } catch {
      const r = document.createRange();
      r.selectNodeContents(b.querySelector("code")!);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(r);
      return;
    }
    b.dataset.done = "";
    clearTimeout(t);
    t = window.setTimeout(() => delete b.dataset.done, 1500);
  });
});
