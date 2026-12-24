import { analyze, type Request } from "./language";

self.onmessage = async ({ data }: MessageEvent<Request & { id: number }>) => {
  try {
    self.postMessage({ id: data.id, result: await analyze(data) });
  } catch {
    self.postMessage({ id: data.id, result: { warning: "JSON assistance unavailable. Check the schema." } });
  }
};
