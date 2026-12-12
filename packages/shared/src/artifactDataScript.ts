// Runs before the theme script removes the fragment. Previews and thumbnails have no host.
export const ARTIFACT_DATA_SCRIPT = `(() => {
  const token = new URLSearchParams(location.hash.slice(1)).get("boops-data");
  let current, send, nextId = 0;
  const listeners = new Set(), pending = new Map();
  let resolveReady;
  const ready = new Promise(resolve => { resolveReady = resolve; });
  async function read() {
    await ready;
    if (!current) throw new Error("Could not load artifact data.");
    return current;
  }
  function receive(message) {
    if (message.id !== undefined) {
      const request = pending.get(message.id);
      if (!request) return;
      pending.delete(message.id);
      if (message.error) return request.reject(new Error(message.error));
      request.resolve(message.revision);
      message = { revision: message.revision, json: request.json };
    }
    if (message.error) return resolveReady();
    if (current && message.revision <= current.revision) return;
    current = { value: JSON.parse(message.json), revision: message.revision };
    resolveReady();
    for (const listener of listeners) listener(current);
  }
  window.boopsData = {
    read,
    subscribe(listener) {
      listeners.add(listener);
      if (current) listener(current);
      return () => listeners.delete(listener);
    },
    async write(value, revision) {
      const json = JSON.stringify(value);
      if (json === undefined || !Number.isSafeInteger(revision)) throw new Error("Expected JSON and a revision.");
      if (!send) throw new Error("Open this artifact in Boops to save changes.");
      if (revision !== (await read()).revision) throw new Error("Data changed. Read again before saving.");
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject, json });
        send({ id, revision, json });
      });
    }
  };
  if (!token) {
    receive({ revision: 0, json: "null" });
  } else if (parent !== window) {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = event => receive(event.data);
    send = message => port1.postMessage(message);
    parent.postMessage({ type: "boops-data", token }, "*", [port2]);
  } else {
    window.__boopsReceive = receive;
    send = message => window.ReactNativeWebView.postMessage(JSON.stringify({ token, message }));
    send(null);
  }
})();`;
