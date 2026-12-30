import type { ReadAloudSettings } from "@t3tools/contracts/readAloud";

/** The Kokoro voice read aloud uses for replies written in each language. */
export const KOKORO_LANGUAGE_VOICES = { pt: "pf_dora", en: "af_heart" } as const;
type VoiceLanguage = keyof typeof KOKORO_LANGUAGE_VOICES;

// Words that appear in almost every sentence of one language and never in the other. Words both
// languages use, such as "a", "as", "no" and "do", are left out.
const FUNCTION_WORDS: Record<VoiceLanguage, ReadonlySet<string>> = {
  pt: new Set(
    "o os e de da das dos em na nas nos ao que não para pra uma um uns umas com por pelo pela mais mas como você vocês é está estão isso esse essa este esta também já ou quando muito ele ela eles elas são foi tem sem então aqui ainda só sobre porque até onde depois cada mesmo outro eu meu minha seu sua fazer ser".split(
      " ",
    ),
  ),
  en: new Set(
    "the and is are of to it that this with for you not be on was were have has had but or if from by can will at an they which what there when would should does don't it's into only also these those their your we our been being than then".split(
      " ",
    ),
  ),
};

/** The language most of `markdown` is written in, or undefined when it is unclear. */
export function replyLanguage(markdown: string): VoiceLanguage | undefined {
  const prose = markdown.replace(/```[\s\S]*?(```|$)/g, " ").replace(/`[^`\n]*`/g, " ");
  const score = { pt: 0, en: 0 };
  for (const word of prose.toLowerCase().match(/[\p{L}']+/gu) ?? []) {
    if (FUNCTION_WORDS.pt.has(word)) score.pt++;
    else if (FUNCTION_WORDS.en.has(word)) score.en++;
    if (/[ãõç]/.test(word)) score.pt++;
  }
  return score.pt > score.en ? "pt" : score.en > score.pt ? "en" : undefined;
}

/** `settings` with the Kokoro voice for the reply's language; unchanged for other models. */
export function withLanguageVoice(markdown: string, settings: ReadAloudSettings) {
  if (settings.provider !== "local" || (settings.model && settings.model !== "kokoro-82m"))
    return settings;
  const language = replyLanguage(markdown);
  if (!language) return settings;
  // Kokoro reads in its voice's language when none is given.
  return { ...settings, voice: KOKORO_LANGUAGE_VOICES[language], language: "auto" };
}
