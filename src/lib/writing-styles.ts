// Shared Language & Writing Style options for Mwenendo long-form writing
// (News, eBook, and future text studios).

export const WRITING_STYLES = [
  { value: "en-GB", label: "British English (UK)", group: "English" },
  { value: "en-US", label: "American English (US)", group: "English" },
  { value: "en-AU", label: "Australian English", group: "English" },
  { value: "en-CA", label: "Canadian English", group: "English" },
  { value: "en-IE", label: "Irish English", group: "English" },
  { value: "en-NZ", label: "New Zealand English", group: "English" },
  { value: "en-ZA", label: "South African English", group: "English" },
  { value: "en-IN", label: "Indian English", group: "English" },
  { value: "en-INTL", label: "International English", group: "English" },
  { value: "fr-FR", label: "French (France)", group: "Other languages" },
  { value: "fr-CA", label: "French (Canadian)", group: "Other languages" },
  { value: "es-ES", label: "Spanish (Spain)", group: "Other languages" },
  { value: "es-LA", label: "Spanish (Latin America)", group: "Other languages" },
  { value: "pt-PT", label: "Portuguese (Portugal)", group: "Other languages" },
  { value: "pt-BR", label: "Portuguese (Brazil)", group: "Other languages" },
  { value: "de-DE", label: "German", group: "Other languages" },
  { value: "it-IT", label: "Italian", group: "Other languages" },
  { value: "nl-NL", label: "Dutch", group: "Other languages" },
  { value: "zh-CN", label: "Chinese (Simplified)", group: "Other languages" },
  { value: "zh-TW", label: "Chinese (Traditional)", group: "Other languages" },
  { value: "ja-JP", label: "Japanese", group: "Other languages" },
  { value: "ko-KR", label: "Korean", group: "Other languages" },
  { value: "ar-SA", label: "Arabic", group: "Other languages" },
  { value: "hi-IN", label: "Hindi", group: "Other languages" },
  { value: "tr-TR", label: "Turkish", group: "Other languages" },
  { value: "ru-RU", label: "Russian", group: "Other languages" },
] as const;

export type WritingStyleValue = (typeof WRITING_STYLES)[number]["value"];

export const DEFAULT_WRITING_STYLE: WritingStyleValue = "en-US";

export function getWritingStyleLabel(v?: string | null): string {
  if (!v) return getWritingStyleLabel(DEFAULT_WRITING_STYLE);
  return WRITING_STYLES.find((s) => s.value === v)?.label ?? v;
}

const STYLE_DETAIL: Record<string, string> = {
  "en-GB":
    "British English (UK). Use British spellings (colour, organisation, realise, centre, defence, programme). Use British punctuation (single quotation marks for primary quotes, full stops outside the closing quote when not part of the quoted sentence, no Oxford comma by default). British vocabulary (lift, lorry, mum, autumn, queue, holiday, mobile, postcode). Dates as DD Month YYYY, times in 24-hour format. Metric units. Currency in £.",
  "en-US":
    "American English (US). Use American spellings (color, organization, realize, center, defense, program). American punctuation (double quotation marks, period inside closing quote, Oxford comma allowed). American vocabulary (elevator, truck, mom, fall, line, vacation, cell phone, ZIP code). Dates as Month DD, YYYY, 12-hour clock with AM/PM. US customary units acceptable. Currency in $.",
  "en-AU":
    "Australian English. Follow Australian/British spellings (colour, organisation, realise, programme) with Australian vocabulary and idiom (mate, arvo, servo) where natural in editorial copy. Single quotes for primary quotes. Dates as DD Month YYYY. Metric units. Currency in A$.",
  "en-CA":
    "Canadian English. Mostly British spellings for -our (colour, behaviour) but US -ize endings (organize, realize). Canadian vocabulary, metric units, dates as DD Month YYYY, currency in C$. Use Oxford comma.",
  "en-IE":
    "Irish English. British spelling conventions with Irish vocabulary and turns of phrase where natural. Single quotes primary. DD Month YYYY. Metric units. Currency in €.",
  "en-NZ":
    "New Zealand English. British spelling with NZ vocabulary (dairy, bach, jandals) where natural. Single quotes primary. DD Month YYYY. Metric units. Currency in NZ$.",
  "en-ZA":
    "South African English. British spelling, South African vocabulary (robot for traffic light, bakkie, braai) where natural. DD Month YYYY. Metric units. Currency in R.",
  "en-IN":
    "Indian English. British spelling, Indian numbering conventions (lakh, crore) where appropriate, Indian vocabulary and idiom where natural. DD Month YYYY. Metric units. Currency in ₹.",
  "en-INTL":
    "International English. Neutral, widely understood English. Avoid region-specific slang and idiom. Prefer ISO-style dates (YYYY-MM-DD) or unambiguous DD Month YYYY. Metric units. Specify the currency code (e.g. USD 1,500) on first mention.",
};

export function writingStyleInstruction(v?: string | null): string {
  const value = v || DEFAULT_WRITING_STYLE;
  const label = getWritingStyleLabel(value);
  const detail =
    STYLE_DETAIL[value] ??
    `Write entirely in ${label}. Match its spelling, grammar, punctuation, vocabulary, idiom, date/number conventions, and editorial register throughout. Do not mix dialects.`;
  return `LANGUAGE & WRITING STYLE — ${detail}
Apply this consistently to every sentence, including headlines, deks, quotes (translate only when clearly necessary), captions, and metadata. Never mix it with another dialect.`;
}
