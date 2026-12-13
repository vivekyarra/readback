export type LanguageCode =
  | "en"
  | "es"
  | "tl"
  | "ne"
  | "vi"
  | "hi"
  | "ml"
  | "ta"
  | "bn"
  | "pt"
  | "ht"
  | "ar"
  | "pl"
  | "uk"
  | "so"
  | "zh"
  | "fr";

export type LanguageInfo = {
  code: LanguageCode;
  name: string;
  nativeName: string;
  dir: "ltr" | "rtl";
  speech: string;
  /** Languages with a recorded demo translation available offline. */
  demo: boolean;
};

export const LANGUAGES: readonly LanguageInfo[] = [
  { code: "en", name: "English", nativeName: "English", dir: "ltr", speech: "en-US", demo: true },
  { code: "es", name: "Spanish", nativeName: "Español", dir: "ltr", speech: "es-ES", demo: true },
  { code: "tl", name: "Tagalog", nativeName: "Tagalog", dir: "ltr", speech: "fil-PH", demo: true },
  { code: "ne", name: "Nepali", nativeName: "नेपाली", dir: "ltr", speech: "ne-NP", demo: true },
  { code: "vi", name: "Vietnamese", nativeName: "Tiếng Việt", dir: "ltr", speech: "vi-VN", demo: true },
  { code: "hi", name: "Hindi", nativeName: "हिन्दी", dir: "ltr", speech: "hi-IN", demo: false },
  { code: "ml", name: "Malayalam", nativeName: "മലയാളം", dir: "ltr", speech: "ml-IN", demo: false },
  { code: "ta", name: "Tamil", nativeName: "தமிழ்", dir: "ltr", speech: "ta-IN", demo: false },
  { code: "bn", name: "Bengali", nativeName: "বাংলা", dir: "ltr", speech: "bn-BD", demo: false },
  { code: "pt", name: "Portuguese", nativeName: "Português", dir: "ltr", speech: "pt-BR", demo: false },
  { code: "ht", name: "Haitian Creole", nativeName: "Kreyòl ayisyen", dir: "ltr", speech: "fr-FR", demo: false },
  { code: "ar", name: "Arabic", nativeName: "العربية", dir: "rtl", speech: "ar-SA", demo: false },
  { code: "pl", name: "Polish", nativeName: "Polski", dir: "ltr", speech: "pl-PL", demo: false },
  { code: "uk", name: "Ukrainian", nativeName: "Українська", dir: "ltr", speech: "uk-UA", demo: false },
  { code: "so", name: "Somali", nativeName: "Soomaali", dir: "ltr", speech: "so-SO", demo: false },
  { code: "zh", name: "Chinese (Simplified)", nativeName: "简体中文", dir: "ltr", speech: "zh-CN", demo: false },
  { code: "fr", name: "French", nativeName: "Français", dir: "ltr", speech: "fr-FR", demo: false },
] as const;

const BY_CODE = new Map(LANGUAGES.map((language) => [language.code, language]));

export function languageByCode(code: string | null | undefined): LanguageInfo | undefined {
  if (!code) return undefined;
  return BY_CODE.get(code as LanguageCode);
}

export function languageName(code: string | null | undefined): string {
  return languageByCode(code)?.name ?? "Unknown";
}

export function isRtlLanguage(code: string | null | undefined): boolean {
  return languageByCode(code)?.dir === "rtl";
}

export function isDemoLanguage(code: string | null | undefined): boolean {
  return languageByCode(code)?.demo === true;
}

export function demoLanguages(): LanguageInfo[] {
  return LANGUAGES.filter((language) => language.demo);
}
