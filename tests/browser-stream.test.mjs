// The live stream's input path (Stream.send) against a socket that behaves like Herdr's: its command queue holds a
// few operations, and a write beyond that is refused ("WebSocket command queue is full").
import { test } from "node:test";
import assert from "node:assert/strict";
import "./fixtures/host-stubs.mjs";

const { Stream } = await import("../src/mods/dock-browser/stream.js");

// Holds at most `room` writes at once; each finishes on a later turn of the event loop.
function herdrSocket(room = 7) {
  const sock = { written: [], refused: 0, pending: 0 };
  sock.write = (data) => {
    if (sock.pending >= room) { sock.refused++; return Promise.reject(new Error("WebSocket command queue is full")); }
    sock.pending++;
    return new Promise((done) => setImmediate(() => { sock.pending--; sock.written.push(JSON.parse(data)); done(); }));
  };
  sock.close = async () => {};
  return sock;
}
const settle = () => new Promise((r) => setTimeout(r, 50));

test("a paste's burst of key events reaches the socket whole and in order, never more than one write at a time", async () => {
  const s = new Stream({ port: 1, framesRel: "herdr-dock/browser/frames/t" });
  const sock = herdrSocket();
  s.ws = sock;
  const msgs = [..."abcdefghijklmnopqrst"].map((ch, i) => ({ type: "input_keyboard", key: ch, i }));
  for (const m of msgs) s.send(m);
  await settle();
  assert.equal(sock.refused, 0);
  assert.deepEqual(sock.written, msgs);
});

test("a refused write doesn't stop the ones after it", async () => {
  const s = new Stream({ port: 1, framesRel: "herdr-dock/browser/frames/t" });
  const sock = herdrSocket();
  let first = true;
  const write = sock.write;
  sock.write = (data) => (first ? ((first = false), Promise.reject(new Error("WebSocket connection is closed"))) : write(data));
  s.ws = sock;
  s.send({ n: 1 }); s.send({ n: 2 }); s.send({ n: 3 });
  await settle();
  assert.deepEqual(sock.written, [{ n: 2 }, { n: 3 }]);
});

test("writes queued for a socket that was replaced are not sent to it", async () => {
  const s = new Stream({ port: 1, framesRel: "herdr-dock/browser/frames/t" });
  const old = herdrSocket();
  s.ws = old;
  for (let n = 0; n < 5; n++) s.send({ n });
  s.ws = null; // stopped or lost
  await settle();
  assert.ok(old.written.length <= 1, `sent ${old.written.length} after the socket went away`);
});
