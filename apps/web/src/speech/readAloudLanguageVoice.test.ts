import { DEFAULT_READ_ALOUD_SETTINGS } from "@t3tools/contracts/readAloud";
import { expect, it } from "vite-plus/test";

import { replyLanguage, withLanguageVoice } from "./readAloudLanguageVoice";

const kokoro = {
  ...DEFAULT_READ_ALOUD_SETTINGS,
  provider: "local" as const,
  model: "kokoro-82m",
  voice: "am_adam",
  language: "pt",
};

it("reads Portuguese replies with English terms in Portuguese, and English ones in English", () => {
  expect(
    replyLanguage("Não tem como fazer isso hoje: o `readAloud` usa o provider local com Kokoro."),
  ).toBe("pt");
  expect(replyLanguage("The patch keeps the chosen voice when the reply is only code.")).toBe("en");
  expect(replyLanguage("```ts\nconst voice = 'af_heart';\n```")).toBeUndefined();
});

it("picks the Kokoro voice for the language and keeps other settings", () => {
  expect(withLanguageVoice("Isso é um teste para você.", kokoro)).toEqual({
    ...kokoro,
    voice: "pf_dora",
    language: "auto",
  });
  expect(withLanguageVoice("This is a test for you.", kokoro).voice).toBe("af_heart");
  expect(withLanguageVoice("`x`", kokoro)).toBe(kokoro);
  const qwen = { ...kokoro, model: "qwen3-tts-1.7b" };
  expect(withLanguageVoice("This is a test for you.", qwen)).toBe(qwen);
});
