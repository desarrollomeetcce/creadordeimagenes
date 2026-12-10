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
  recordingDimensions,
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

import {
  parseSubtitleFile,
  activeCaption,
  captionStyle,
  webvtt,
} from "../lib/video-editor/captions";
test("SRT and WebVTT import preserve text/timing, sort cues and ignore styling metadata", () => {
  assert.deepEqual(
    parseSubtitleFile(
      "\ufeff1\r\n00:00:01,200 --> 00:00:02,500\r\n<i>Hola</i> mundo.\r\n\r\n2\r\n00:00:00,000 --> 00:00:01,000\r\nInicio",
      3,
    ),
    [
      { start: 0, end: 1, text: "Inicio" },
      { start: 1.2, end: 2.5, text: "Hola mundo." },
    ],
  );
  assert.deepEqual(
    parseSubtitleFile(
      "WEBVTT\n\nSTYLE\n::cue { color: red; }\n\nNOTE local\nno ejecutar\n\nprimero\n00:00.100 --> 00:01.000 align:center\nHola",
      3,
    ),
    [{ start: 0.1, end: 1, text: "Hola" }],
  );
});
test("subtitle import rejects malformed, oversized, empty and out-of-source cues atomically", () => {
  for (const raw of [
    "",
    "1\n00:00:01,000 --> 00:00:00,500\nFinal antes de inicio",
    "1\n00:61:00,000 --> 00:62:00,000\nMinutos inválidos",
    "1\n00:00:03,040 --> 00:00:03,045\nFuera del video",
    "1\n00:00:00,000 --> 00:00:04,000\nExceso",
    "x".repeat(262145),
  ])
    assert.throws(() => parseSubtitleFile(raw, 3));
  assert.throws(() =>
    parseSubtitleFile(
      Array.from(
        { length: 1001 },
        () => `1\n00:00:00,000 --> 00:00:01,000\nTexto`,
      ).join("\n\n"),
      3,
    ),
  );
});
test("overlapping captions remain visible together; blank manual cues are omitted from timeline files", () => {
  assert.equal(
    activeCaption(
      [
        { start: 0, end: 2, text: "Uno" },
        { start: 1, end: 3, text: "Dos" },
        { start: 1, end: 2, text: "" },
      ],
      1.5,
    ),
    "Uno Dos",
  );
  assert.deepEqual(
    captionsForTimeline(
      [{ ...clip, start: 0, end: 2 }],
      [
        {
          ...asset,
          cues: [
            { start: 0, end: 1, text: "  " },
            { start: 0, end: 1, text: "Hola\n\nmundo" },
          ],
        },
      ],
    ),
    [{ start: 0, end: 1, text: "Hola mundo" }],
  );
});
test("caption presets restore legacy safely and WebVTT exports portable escaped text", () => {
  assert.equal(captionStyle(undefined), "classic");
  assert.equal(captionStyle("__proto__"), "classic");
  assert.equal(captionStyle("accent"), "accent");
  assert.equal(
    webvtt([{ start: 0.2, end: 2.005, text: "1 < 2 & listo" }]),
    "WEBVTT\n\n1\n00:00:00.200 --> 00:00:02.005\n1 &lt; 2 &amp; listo\n",
  );
});

test("recording resolution preserves aspect, stays bounded and never upscales the source", () => {
  assert.deepEqual(recordingDimensions(1920, 1080, 720), [1280, 720]);
  assert.deepEqual(recordingDimensions(1920, 1080, 1080), [1920, 1080]);
  assert.deepEqual(recordingDimensions(1080, 1920, 480), [480, 852]);
  assert.deepEqual(recordingDimensions(640, 360, 1080), [640, 360]);
  assert.deepEqual(recordingDimensions(3840, 1080, 1080), [1920, 540]);
  for (const invalid of [NaN, Infinity, 0, 20000])
    assert.throws(() => recordingDimensions(invalid, 1080, 720));
});

import { compressionPlan } from "../lib/video-editor/compression";
import { exportVideo } from "../lib/video-editor/export";
test("compression targets preserve portrait/landscape aspect and reduce bitrate without upscaling", () => {
  for (const [w, h] of [
    [3840, 2160],
    [2160, 3840],
    [320, 240],
  ]) {
    const plans = (["high", "balanced", "light"] as const).map((p) =>
      compressionPlan(w, h, 60, 60 * 1048576, p),
    );
    for (const p of plans) {
      assert(p.size[0] <= w && p.size[1] <= h);
      assert.equal(p.size[0] % 2, 0);
      assert.equal(p.size[1] % 2, 0);
      assert(Math.abs(p.size[0] / p.size[1] - w / h) < 0.01);
      assert(p.estimatedBytes < 60 * 1048576);
      assert(p.videoBitsPerSecond >= 80000);
    }
    assert(plans[0].estimatedBytes > plans[1].estimatedBytes);
    assert(plans[1].estimatedBytes > plans[2].estimatedBytes);
  }
});
test("compression estimates adapt to the source and do not promise savings for already tiny files", () => {
  const small = compressionPlan(320, 240, 10, 4096, "balanced");
  assert(small.estimatedBytes > 4096);
  const source = compressionPlan(1280, 720, 20, 1048576, "balanced");
  assert(source.estimatedBytes < 1048576);
  assert(source.videoBitsPerSecond < 1600000);
  for (const duration of [0, 0.1, NaN, Infinity, 301])
    assert.throws(() => compressionPlan(640, 480, duration, 1048576, "light"));
  for (const bytes of [0, -1, Infinity, 101 * 1048576])
    assert.throws(() => compressionPlan(640, 480, 10, bytes, "light"));
  assert.throws(() => compressionPlan(0, 480, 10, 1048576, "light"));
  assert.throws(() => compressionPlan(640, 480, 10, 1048576, "bad" as never));
});
test("invalid compression parameters fail before any browser encoder or media resource is allocated", async () => {
  for (const patch of [
    { videoBitsPerSecond: NaN },
    { videoBitsPerSecond: 9000000 },
    { audioBitsPerSecond: 0 },
    { frameRate: 200 },
  ]) {
    await assert.rejects(
      () =>
        exportVideo(
          [],
          [],
          "16:9",
          false,
          new AbortController().signal,
          () => {},
          "classic",
          [640, 480],
          {
            videoBitsPerSecond: 650000,
            audioBitsPerSecond: 64000,
            frameRate: 24,
            ...patch,
          },
        ),
      /compresión inválidos/,
    );
  }
});
