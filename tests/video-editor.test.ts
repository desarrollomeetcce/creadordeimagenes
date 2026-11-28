import test from "node:test";
import assert from "node:assert/strict";
import {
  splitClip,
  normalizeCues,
  suggestClips,
  srt,
  captionsForTimeline,
  validateClip,
  dimensions,
  safeName,
  projectDuration,
  type Clip,
  type MediaAsset,
} from "../lib/video-editor/model";
const clip: Clip = {
  id: "c",
  assetId: "a",
  start: 5,
  end: 25,
  title: "",
  look: "original",
  volume: 0.7,
};
const asset = {
  id: "a",
  duration: 100,
  cues: [
    { start: 3, end: 8, text: "Inicio" },
    { start: 10, end: 14, text: "Mensaje" },
    { start: 24, end: 29, text: "Final" },
  ],
} as MediaAsset;
test("splitting preserves source ranges and rejects cuts at the edges", () => {
  assert.deepEqual(splitClip(clip, 10, "second"), [
    { ...clip, end: 15 },
    { ...clip, id: "second", start: 15 },
  ]);
  for (const offset of [0, 0.1, 20, NaN, Infinity])
    assert.equal(splitClip(clip, offset, "x"), null);
});
test("timeline captions clip at boundaries and account for reordered/reused media", () => {
  const result = captionsForTimeline(
    [clip, { ...clip, id: "second", start: 10, end: 14 }],
    [asset],
  );
  assert.deepEqual(result, [
    { start: 0, end: 3, text: "Inicio" },
    { start: 5, end: 9, text: "Mensaje" },
    { start: 19, end: 20, text: "Final" },
    { start: 20, end: 24, text: "Mensaje" },
  ]);
  assert.equal(projectDuration([clip, { ...clip, start: 10, end: 14 }]), 24);
});
test("ASR normalization bounds timestamps and rejects malformed/empty segments", () => {
  assert.deepEqual(
    normalizeCues(
      [
        { timestamp: [-1, 2], text: " hola   mundo " },
        { timestamp: [4, null], text: "fin" },
        { timestamp: [NaN, 8], text: "bad" },
        { timestamp: [10, 9], text: "bad" },
        { timestamp: [0, 2], text: "" },
      ],
      8,
    ),
    [
      { start: 0, end: 2, text: "hola mundo" },
      { start: 4, end: 8, text: "fin" },
    ],
  );
  assert.deepEqual(normalizeCues({}, 8), []);
});
test("suggested cuts follow transcript boundaries and never exceed the source duration", () => {
  const cues = Array.from({ length: 12 }, (_, i) => ({
    start: i * 5,
    end: i * 5 + 5,
    text: `Frase ${i}.`,
  }));
  const result = suggestClips(cues, 60);
  assert.deepEqual(
    result.map((x) => [x.start, x.end]),
    [
      [0, 20],
      [20, 40],
      [40, 60],
    ],
  );
  assert.equal(suggestClips([], 60).length, 0);
  assert.equal(
    suggestClips([{ start: 0, end: 1, text: "corto" }], 1).length,
    0,
  );
});
test("SRT preserves hours and milliseconds, and neutralizes arrow syntax inside captions", () => {
  const text = srt([{ start: 3661.234, end: 3663.5, text: "hola --> mundo" }]);
  assert.equal(text, "1\n01:01:01,234 --> 01:01:03,500\nhola → mundo\n");
});
test("invalid trims and volume are rejected before export", () => {
  assert.ok(validateClip(clip, asset));
  for (const patch of [
    { end: 4 },
    { start: -1 },
    { end: 101 },
    { volume: 2 },
    { start: NaN },
    { volume: Infinity },
  ])
    assert.equal(validateClip({ ...clip, ...patch }, asset), false);
});
test("aspect dimensions and download names remain bounded", () => {
  assert.deepEqual(dimensions("9:16"), [720, 1280]);
  assert.deepEqual(dimensions("16:9"), [1280, 720]);
  assert.deepEqual(dimensions("1:1"), [1080, 1080]);
  assert.equal(safeName("../../Mi película?"), "-Mi-película-");
  assert.ok(safeName("x".repeat(200)).length <= 70);
});

import { canUseVideoEditor } from "../lib/video-editor/access";
test("editor follows creative roles and the existing AI access gate", () => {
  for (const role of ["ADVISOR", "SUPERVISOR", "OBSERVER", "unknown"])
    assert.equal(canUseVideoEditor({ role }), false);
  for (const role of ["OWNER", "SUPERADMIN", "ADMIN", "USER"])
    assert.equal(canUseVideoEditor({ role }), true);
  assert.equal(
    canUseVideoEditor({ role: "USER", aiAccessEnabled: false }),
    false,
  );
  assert.equal(
    canUseVideoEditor({ role: "OWNER", aiAccessEnabled: false }),
    true,
  );
});

import {
  firstWebmCluster,
  preserveWebmCluster,
} from "../lib/video-editor/webm";
test("WebM header repair preserves unknown cluster boundaries without rewriting payload", async () => {
  const prefix = [
    0x18, 0x53, 0x80, 0x67, 0xff, 0x15, 0x49, 0xa9, 0x66, 0x80, 0x1f, 0x43,
    0xb6, 0x75,
  ];
  const payload = [
    0xe7, 0x81, 0x00, 0x1f, 0x43, 0xb6, 0x75, 0xff, 0xe7, 0x81, 0x10,
  ];
  const original = new Blob([new Uint8Array([...prefix, 0xff, ...payload])], {
    type: "video/webm",
  });
  const fixed = new Blob(
    [new Uint8Array([...prefix, 0x80 | payload.length, ...payload])],
    { type: "video/webm" },
  );
  const restored = await preserveWebmCluster(original, fixed);
  assert.deepEqual(
    new Uint8Array(await restored.arrayBuffer()),
    new Uint8Array(await original.arrayBuffer()),
  );
  assert.equal(
    firstWebmCluster(new Uint8Array(await restored.arrayBuffer()))?.unknown,
    true,
  );
  assert.equal(await preserveWebmCluster(fixed, fixed), fixed);
});
test("WebM header parsing fails closed for truncated or malformed markers", () => {
  for (const bytes of [
    [],
    [0],
    [0x18, 0x53, 0x80],
    [0x18, 0x53, 0x80, 0x67, 0],
    [0x18, 0x53, 0x80, 0x67, 0xff, 0x1f, 0x43, 0xb6],
  ])
    assert.equal(firstWebmCluster(new Uint8Array(bytes)), null);
});
