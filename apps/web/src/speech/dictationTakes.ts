import { encodeSpeechPcm16, speechPcm16ToFloat32 } from "@t3tools/shared/speech";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

import {
  readLocalStorageValue,
  useLocalStorage,
  writeLocalStorageValue,
} from "../hooks/useLocalStorage";
import type { AssistantCitationOccurrence } from "../components/chat/assistantCitationCommentDismissal";
import { randomUUID } from "../lib/utils";

// A take is the audio of one dictation, saved here while it records and removed once its
// transcript reaches the draft. Whatever is left after a quit, reload or crash can be recovered.
// Its own database: raising the version of the voice recordings one would lock out older clients.
const DATABASE_NAME = "t3code:dictation-takes";
const TAKES = "takes";
const CHUNKS = "chunks";
const KEEP_TAKES_KEY = "t3code:keep-dictation-takes:v1";
const CONTINUE_TAKES_KEY = "t3code:continue-dictation-takes:v1";
const SAMPLE_RATE = 16_000;
/** The most audio a crash can lose. */
const FLUSH_SAMPLES = SAMPLE_RATE / 2;
/** Anything shorter is a stray press, not speech worth offering back. */
const MIN_RECOVERABLE_MS = 1_000;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1_000;
/** Opening the microphone unasked is only expected right after the interruption. */
const CONTINUE_WINDOW_MS = 10 * 60 * 1_000;
/** 50 ms frames for detecting whether the speaker paused before being interrupted. */
const PAUSE_FRAME_SAMPLES = SAMPLE_RATE / 20;
/** At least a second of trailing silence suggests the speaker had finished the sentence. */
const TRAILING_PAUSE_FRAMES = 20;
const MIN_SPEECH_RMS = 0.003;
const ABBREVIATION_END = /(?:^|[\s([{"'“‘])(?:\p{L}\.){2,}$/u;

/** Whether a 16 kHz PCM recording ended with a clear pause after speech rather than mid-speech. */
export function endedAfterPause(samples: Float32Array): boolean {
  const frameCount = Math.floor(samples.length / PAUSE_FRAME_SAMPLES);
  if (frameCount <= TRAILING_PAUSE_FRAMES) return false;

  const rms = new Float32Array(frameCount);
  for (let frame = 0; frame < frameCount; frame++) {
    let energy = 0;
    const offset = frame * PAUSE_FRAME_SAMPLES;
    for (let i = 0; i < PAUSE_FRAME_SAMPLES; i++) {
      const sample = samples[offset + i]!;
      energy += sample * sample;
    }
    rms[frame] = Math.sqrt(energy / PAUSE_FRAME_SAMPLES);
  }

  const sorted = Float32Array.from(rms).sort();
  const speechLevel = sorted[Math.floor((frameCount - 1) * 0.9)]!;
  if (speechLevel < MIN_SPEECH_RMS) return false;
  const lowLevel = sorted[Math.floor((frameCount - 1) * 0.1)]!;
  // Ignore the 10th percentile when the whole clip is continuous speech with no pauses.
  const noiseFloor = lowLevel < speechLevel * 0.35 ? lowLevel : 0;
  const threshold = Math.max(
    MIN_SPEECH_RMS,
    speechLevel * 0.18,
    Math.min(speechLevel * 0.5, noiseFloor * 2.5),
  );

  let silentFrames = 0;
  for (let frame = frameCount - 1; frame >= 0; frame--) {
    if (rms[frame]! >= threshold) break;
    silentFrames += 1;
  }
  return silentFrames >= TRAILING_PAUSE_FRAMES;
}

/** Removes a single trailing period added by transcription when speech was cut off mid-sentence. */
export function stripInterruptedTrailingPeriod(transcript: string): string {
  const trimmed = transcript.trimEnd();
  if (!trimmed.endsWith(".") || trimmed.endsWith("..") || ABBREVIATION_END.test(trimmed)) {
    return transcript;
  }
  return trimmed.slice(0, -1);
}

export interface DictationTake {
  readonly id: string;
  /** The draft the dictation was recorded into. */
  readonly ownerKey: string;
  /** Names that draft where it is not on screen. */
  readonly label: string | null;
  readonly startedAt: number;
  readonly durationMs: number;
}

export interface SavedDictation {
  readonly id: string;
  readonly thenRecord: boolean;
}

export type CitedComment = Pick<AssistantCitationOccurrence, "baseHref" | "index">;

/** Exclusive use of a take, across every tab and window, until it is kept or discarded. */
export interface DictationTakeClaim {
  readonly ownerKey: string;
  readonly append: (pcm: Float32Array) => void;
  /** The take so far, or null when it could not be saved in full. */
  readonly read: () => Promise<Float32Array<ArrayBuffer> | null>;
  /** Ends the claim and offers the take for recovery. */
  readonly keep: () => void;
  readonly discard: () => void;
}

let database: Promise<IDBDatabase> | undefined;

function openDatabase() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.addEventListener("upgradeneeded", () => {
      request.result.createObjectStore(TAKES, { keyPath: "id" });
      request.result.createObjectStore(CHUNKS);
    });
    request.addEventListener("success", () => {
      const db = request.result;
      const forget = () => {
        database = undefined;
        db.close();
      };
      db.addEventListener("close", forget);
      db.addEventListener("versionchange", forget);
      resolve(db);
    });
    request.addEventListener("error", () => {
      database = undefined;
      reject(request.error);
    });
  }));
}

async function transact<A>(
  mode: IDBTransactionMode,
  use: (takes: IDBObjectStore, chunks: IDBObjectStore) => IDBRequest<A> | void,
): Promise<A | undefined> {
  const transaction = (await openDatabase()).transaction([TAKES, CHUNKS], mode);
  const request = use(transaction.objectStore(TAKES), transaction.objectStore(CHUNKS));
  await new Promise<void>((resolve, reject) => {
    transaction.addEventListener("complete", () => resolve());
    transaction.addEventListener("abort", () => reject(transaction.error));
    transaction.addEventListener("error", () => reject(transaction.error));
  });
  return request?.result;
}

const chunkRange = (id: string) => IDBKeyRange.bound([id, 0], [id, Infinity]);
const lockName = (id: string) => `${DATABASE_NAME}:${id}`;

function deleteTake(id: string) {
  return transact("readwrite", (takes, chunks) => {
    takes.delete(id);
    chunks.delete(chunkRange(id));
  });
}

let recoverable: readonly DictationTake[] = [];
const listeners = new Set<() => void>();
let refreshes = 0;

async function refresh(): Promise<void> {
  const current = ++refreshes;
  try {
    const now = Date.now();
    const stored: DictationTake[] =
      (await transact("readonly", (takes) => takes.getAll() as IDBRequest<DictationTake[]>)) ?? [];
    // The browser drops a lock with the page that held it, so a held one is still recording.
    const { held = [] } = await navigator.locks.query();
    const locked = new Set(held.map((lock) => lock.name));
    const idle = stored.filter((take) => !locked.has(lockName(take.id)));
    const stale = idle.filter(
      (take) => take.durationMs < MIN_RECOVERABLE_MS || now - take.startedAt > MAX_AGE_MS,
    );
    for (const take of stale) void deleteTake(take.id).catch(() => undefined);
    if (current !== refreshes) return;
    recoverable = idle
      .filter((take) => !stale.includes(take))
      .toSorted((a, b) => b.startedAt - a.startedAt);
    for (const listener of listeners) listener();
  } catch {
    // Without storage or locks there is nothing to recover.
  }
}

/** Resolves to the lock's release, or null when another tab or window holds it. */
function acquire(id: string): Promise<(() => void) | null> {
  return new Promise((resolve, reject) => {
    navigator.locks
      .request(lockName(id), { ifAvailable: true }, (lock) => {
        if (!lock) return resolve(null);
        const released = Promise.withResolvers<void>();
        resolve(released.resolve);
        return released.promise;
      })
      .catch(reject);
  });
}

function createClaim(
  identity: Omit<DictationTake, "durationMs">,
  lock: Promise<(() => void) | null>,
): DictationTakeClaim {
  const { id, ownerKey } = identity;
  let pending: Float32Array[] = [];
  let pendingSamples = 0;
  let savedSamples = 0;
  let sequence = 0;
  let ended = false;
  let complete = true;
  let writes: Promise<unknown> = lock;

  const flush = () => {
    if (pendingSamples === 0) return;
    const samples = new Float32Array(pendingSamples);
    let offset = 0;
    for (const pcm of pending) {
      samples.set(pcm, offset);
      offset += pcm.length;
    }
    pending = [];
    pendingSamples = 0;
    savedSamples += samples.length;
    const take: DictationTake = { ...identity, durationMs: (savedSamples / SAMPLE_RATE) * 1_000 };
    const key = [id, sequence++];
    writes = writes
      .then(() =>
        transact("readwrite", (takes, chunks) => {
          takes.put(take);
          chunks.put(encodeSpeechPcm16(samples), key);
        }),
      )
      .catch(() => {
        complete = false;
      });
  };
  const end = (settle: () => Promise<unknown>) => {
    if (ended) return;
    ended = true;
    void writes
      .then(settle)
      .catch(() => undefined)
      .then(async () => (await lock)?.())
      .catch(() => undefined)
      .then(refresh);
  };

  return {
    ownerKey,
    append: (pcm) => {
      if (ended) return;
      // The recognizer's stream may take the buffer, so keep a copy.
      pending.push(pcm.slice());
      pendingSamples += pcm.length;
      if (pendingSamples >= FLUSH_SAMPLES) flush();
    },
    read: async () => {
      flush();
      await writes;
      if (!complete) return null;
      const chunks = await transact(
        "readonly",
        (_, store) => store.getAll(chunkRange(id)) as IDBRequest<Uint8Array[]>,
      ).catch(() => undefined);
      if (!chunks?.length) return null;
      const pcm = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.byteLength, 0));
      let offset = 0;
      for (const chunk of chunks) {
        pcm.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return new Float32Array(speechPcm16ToFloat32(pcm).buffer);
    },
    keep: () => {
      if (!ended) flush();
      end(() => Promise.resolve());
    },
    discard: () => end(() => deleteTake(id)),
  };
}

// Per page: a take that could not be recovered by itself once waits for the user.
const continuedTakes = new Set<string>();
let newestStartedAt = 0;

/** Whether nobody has tried this take yet, nor dictated anything after it. */
export function awaitsContinuation(take: DictationTake): boolean {
  return !continuedTakes.has(take.id) && take.startedAt >= newestStartedAt;
}

export function markContinued(take: DictationTake): void {
  continuedTakes.add(take.id);
  if (requested?.id === take.id) requested = null;
}

let requested: SavedDictation | null = null;

/** The field the take was dictated into is not on screen yet, so it recovers the take once it is. */
export function requestRecovery(saved: SavedDictation): void {
  requested = saved;
  recoverable = [...recoverable];
  for (const listener of listeners) listener();
}

export function requestedRecovery(take: DictationTake): SavedDictation | null {
  return requested?.id === take.id ? requested : null;
}

const CitationOwner = Schema.fromJsonString(
  Schema.Tuple([Schema.Literal("citation"), Schema.String, Schema.String, Schema.Number]),
);
const decodeCitationOwner = Schema.decodeUnknownOption(CitationOwner);

/** A citation's comment is its own dictation target, inside the draft that holds the citation. */
export function citationDictationKey(draftKey: string, citation: CitedComment): string {
  return JSON.stringify(["citation", draftKey, citation.baseHref, citation.index]);
}

export function dictationDraft(ownerKey: string): {
  readonly draftKey: string;
  readonly citation: CitedComment | null;
} {
  const owner = Option.getOrNull(decodeCitationOwner(ownerKey));
  if (!owner) return { draftKey: ownerKey, citation: null };
  const [, draftKey, baseHref, index] = owner;
  return { draftKey, citation: { baseHref, index } };
}

// `navigator.userActivation` can carry over from the page before a reload, so listen instead.
let userActed = false;
if (typeof window !== "undefined") {
  for (const type of ["pointerdown", "keydown"]) {
    window.addEventListener(type, () => (userActed = true), { capture: true, once: true });
  }
}

/** The take predates this page and nobody has touched the page yet, so the app is just opening. */
export function isFoundOnOpening(take: DictationTake): boolean {
  return take.startedAt < performance.timeOrigin && !userActed;
}

export function wasJustInterrupted(take: DictationTake): boolean {
  return Date.now() - (take.startedAt + take.durationMs) < CONTINUE_WINDOW_MS;
}

/** Starts saving a dictation as it records, or returns null when saving is off or unsupported. */
export function beginDictationTake(input: {
  readonly ownerKey: string;
  readonly label: string | null;
}): DictationTakeClaim | null {
  if (!readLocalStorageValue(KEEP_TAKES_KEY, true, Schema.Boolean)) return null;
  if (typeof indexedDB === "undefined" || !navigator.locks) return null;
  const id = randomUUID();
  newestStartedAt = Date.now();
  return createClaim({ ...input, id, startedAt: newestStartedAt }, acquire(id));
}

/** Takes over a saved dictation, or returns null when another window has it or it is gone. */
export async function claimDictationTake(id: string): Promise<DictationTakeClaim | null> {
  const release = await acquire(id).catch(() => null);
  if (release) {
    const take = await transact(
      "readonly",
      (takes) => takes.get(id) as IDBRequest<DictationTake | undefined>,
    ).catch(() => undefined);
    if (take) {
      const claim = createClaim(take, Promise.resolve(release));
      void refresh();
      return claim;
    }
    release();
  }
  await refresh();
  return null;
}

export async function discardDictationTake(id: string): Promise<void> {
  (await claimDictationTake(id))?.discard();
}

const refreshWhenVisible = () => {
  if (document.visibilityState === "visible") void refresh();
};

function subscribe(listener: () => void) {
  if (listeners.size === 0) {
    void refresh();
    document.addEventListener("visibilitychange", refreshWhenVisible);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) document.removeEventListener("visibilitychange", refreshWhenVisible);
  };
}

/** Saved dictations nothing is recording or transcribing, newest first. */
export function useRecoverableDictations(): readonly DictationTake[] {
  return useSyncExternalStore(subscribe, () => recoverable);
}

export function useKeepsDictationTakes(): boolean {
  return useLocalStorage(KEEP_TAKES_KEY, true, Schema.Boolean)[0];
}

export function useContinuesDictations(): boolean {
  return useLocalStorage(CONTINUE_TAKES_KEY, true, Schema.Boolean)[0];
}

export function chooseContinueDictations(automatic: boolean): void {
  writeLocalStorageValue(CONTINUE_TAKES_KEY, automatic, true, Schema.Boolean);
}

/** Turning this off also deletes what is already saved. */
export function chooseKeepDictationTakes(keep: boolean): void {
  writeLocalStorageValue(KEEP_TAKES_KEY, keep, true, Schema.Boolean);
  if (keep) return;
  void refresh().then(() => {
    for (const take of recoverable) void discardDictationTake(take.id);
  });
}
