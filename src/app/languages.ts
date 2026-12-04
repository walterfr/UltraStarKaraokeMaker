// Idiomas que o whisperx alinha por palavra (DEFAULT_ALIGN_MODELS_TORCH/HF).
// Só estes têm modelo de alinhamento; fora daqui a Etapa 4 quebra. Nome no
// próprio idioma (endônimo) - nome de idioma dispensa tradução. pt/en/es no
// topo (comuns), resto alfabético. Ver python-sidecar align + whisperx.
export const LANGUAGES: { code: string; name: string }[] = [
  { code: "pt", name: "Português" },
  { code: "en", name: "English" },
  { code: "es", name: "Español" },
  { code: "ar", name: "العربية" },
  { code: "ca", name: "Català" },
  { code: "cs", name: "Čeština" },
  { code: "da", name: "Dansk" },
  { code: "de", name: "Deutsch" },
  { code: "el", name: "Ελληνικά" },
  { code: "eu", name: "Euskara" },
  { code: "fa", name: "فارسی" },
  { code: "fi", name: "Suomi" },
  { code: "fr", name: "Français" },
  { code: "gl", name: "Galego" },
  { code: "he", name: "עברית" },
  { code: "hi", name: "हिन्दी" },
  { code: "hr", name: "Hrvatski" },
  { code: "hu", name: "Magyar" },
  { code: "id", name: "Bahasa Indonesia" },
  { code: "it", name: "Italiano" },
  { code: "ja", name: "日本語" },
  { code: "ka", name: "ქართული" },
  { code: "ko", name: "한국어" },
  { code: "lv", name: "Latviešu" },
  { code: "ml", name: "മലയാളം" },
  { code: "nl", name: "Nederlands" },
  { code: "nn", name: "Nynorsk" },
  { code: "no", name: "Norsk" },
  { code: "pl", name: "Polski" },
  { code: "ro", name: "Română" },
  { code: "ru", name: "Русский" },
  { code: "sk", name: "Slovenčina" },
  { code: "sl", name: "Slovenščina" },
  { code: "sv", name: "Svenska" },
  { code: "te", name: "తెలుగు" },
  { code: "tl", name: "Tagalog" },
  { code: "tr", name: "Türkçe" },
  { code: "uk", name: "Українська" },
  { code: "ur", name: "اردو" },
  { code: "vi", name: "Tiếng Việt" },
  { code: "zh", name: "中文" },
];

export function languageName(code: string): string {
  return LANGUAGES.find((l) => l.code === code)?.name ?? code;
}

// Idiomas de escrita NÃO-latina: aqui a letra precisa ser digitada no script
// nativo (한국어, 日本語, кириллица...), não romanizada - o Whisper transcreve no
// script nativo e o casamento com a letra falha se ela vier romanizada.
export const NON_LATIN_LANGS = new Set([
  "ar", "el", "fa", "he", "hi", "ja", "ka", "ko", "ml", "ru", "te", "uk", "ur", "zh",
]);

// Idiomas com conversor de romanização no backend (main._make_romanize_converter).
// Hebraico/persa ficam de fora: script sem vogal marcada dá só um esqueleto
// de consoantes, não a pronúncia real - baixa demanda não justifica o risco.
export const ROMANIZABLE_LANGS = new Set(["ja", "zh", "ko", "ru", "uk", "hi", "el"]);
