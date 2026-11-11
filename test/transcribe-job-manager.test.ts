import { mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { TranscribeJobManager } from "../src/transcribe-job-manager.js";
import type {
  StructuredTranscriptionResult,
  SubtitleGenerator,
} from "../src/subtitle-generator.js";

const result: StructuredTranscriptionResult = {
  text: "hello",
  segments: [],
  language: "en",
  duration_s: 1,
  engine: "local",
  compressed_bytes: 1,
  original_bytes: 1,
};

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: Error) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function tempContext() {
  const tempDir = await mkdtemp(join(tmpdir(), "transcribe-job-"));
  return {
    tempDir,
    workWavPath: join(tempDir, "work.wav"),
    originalBytes: 4,
  };
}

describe("TranscribeJobManager", () => {
  it("keeps a cancel that arrives while transcription is in flight", async () => {
    const pending = deferred<StructuredTranscriptionResult>();
    const generator = {
      transcribeWorkWavWindowedStructured: () => pending.promise,
    } as unknown as SubtitleGenerator;
    const manager = new TranscribeJobManager(generator);
    const ctx = await tempContext();

    const id = manager.enqueueAndStart(ctx);
    await Promise.resolve();
    expect(manager.cancelJob(id)).toEqual({ ok: true });
    expect(manager.getJob(id).status).toBe("cancelled");

    pending.resolve(result);
    await pending.promise;
    await new Promise((resolve) => setImmediate(resolve));

    expect(manager.getJob(id)).toEqual({
      status: "cancelled",
      error: "Job was cancelled.",
    });
    await rm(ctx.tempDir, { recursive: true, force: true });
  });

  it("does not cancel a job that already finished", async () => {
    const generator = {
      transcribeWorkWavWindowedStructured: async () => result,
    } as unknown as SubtitleGenerator;
    const manager = new TranscribeJobManager(generator);
    const ctx = await tempContext();
    const id = manager.enqueueAndStart(ctx);

    await new Promise((resolve) => setImmediate(resolve));
    expect(manager.getJob(id).status).toBe("completed");
    expect(manager.cancelJob(id)).toEqual({ ok: false });
    expect(manager.getJob(id).status).toBe("completed");
  });

  it("records failure on the status field", async () => {
    const generator = {
      transcribeWorkWavWindowedStructured: async () => {
        throw new Error("whisper down");
      },
    } as unknown as SubtitleGenerator;
    const manager = new TranscribeJobManager(generator);
    const ctx = await tempContext();
    const id = manager.enqueueAndStart(ctx);

    await new Promise((resolve) => setImmediate(resolve));
    expect(manager.getJob(id)).toEqual({
      status: "failed",
      error: "whisper down",
    });
  });
});
