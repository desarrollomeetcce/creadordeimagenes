/// <reference lib="webworker" />
import { pipeline, env } from "@huggingface/transformers";
env.allowLocalModels = false;
env.allowRemoteModels = true;
if (env.backends.onnx.wasm) {
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.wasmPaths = new URL(
    "/api/editor-runtime/",
    self.location.origin,
  ).href;
}
let transcriber:
  ReturnType<typeof pipeline<"automatic-speech-recognition">> | undefined;
let running = false;
self.onmessage = async (
  event: MessageEvent<{ audio: Float32Array; language: string }>,
) => {
  if (running) return;
  running = true;
  try {
    const { audio, language } = event.data;
    if (
      !(audio instanceof Float32Array) ||
      !audio.length ||
      audio.length > 16000 * 120 ||
      !["spanish", "english", "portuguese"].includes(language)
    )
      throw new Error("Audio fuera del límite de dos minutos.");
    transcriber ??= pipeline<"automatic-speech-recognition">(
      "automatic-speech-recognition",
      "Xenova/whisper-tiny",
      {
        device: "wasm",
        dtype: "q8",
        progress_callback: (p) => {
          if ("progress" in p)
            self.postMessage({ type: "progress", progress: p.progress });
        },
      },
    );
    const model = await transcriber;
    self.postMessage({ type: "working" });
    const result = await model(audio, {
      language,
      task: "transcribe",
      return_timestamps: true,
      chunk_length_s: 30,
      stride_length_s: 5,
    });
    self.postMessage({ type: "result", result });
  } catch {
    transcriber = undefined;
    self.postMessage({
      type: "error",
      message:
        "No se pudo transcribir. Revisa la conexión para descargar el modelo y prueba con un tramo de hasta dos minutos. No se ha enviado tu video a un proveedor.",
    });
  } finally {
    running = false;
  }
};
