/** Runs the Nakdimon model off the UI thread. Bundled as `nakdimonWorker.js`; the files beside it are local. */
import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm';
import { pointTexts, type RunModel } from './model.js';

const scope = self as unknown as {
  postMessage(message: unknown): void;
  onmessage: ((event: MessageEvent<{ id: number; texts: string[] }>) => void) | null;
};

const urlOf = (name: string) => new URL(`./assets/nakdimon/${name}`, self.location.href).href;

async function read(name: string): Promise<Uint8Array> {
  const response = await fetch(urlOf(name));
  if (!response.ok) throw new Error(`${name}: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

async function start(): Promise<RunModel> {
  const [model, wasm] = await Promise.all([read('Nakdimon.onnx'), read('ort-wasm-simd-threaded.wasm')]);
  env.wasm.numThreads = 1;
  env.wasm.wasmBinary = wasm;
  env.wasm.wasmPaths = { mjs: urlOf('ort-wasm-simd-threaded.mjs') };
  const session = await InferenceSession.create(model);
  return async (ids, rows, width) => {
    const result = await session.run({ [session.inputNames[0]]: new Tensor('int32', ids, [rows, width]) });
    return session.outputNames.map((name) => result[name].data as Float32Array);
  };
}

let ready: Promise<RunModel> | null = null;

scope.onmessage = async ({ data: { id, texts } }) => {
  try {
    ready ??= start();
    scope.postMessage({ id, result: await pointTexts(texts, await ready) });
  } catch (err) {
    scope.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
