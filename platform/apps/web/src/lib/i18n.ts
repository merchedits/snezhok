import { createContext, useCallback, useContext } from "react";
import { russian } from "./russian.js";

export type Language = "ru" | "en";

export function translate(language: Language | undefined, source: string, values?: Record<string, string | number>): string {
  const text = language === "en" ? source : (Object.hasOwn(russian, source) ? russian[source]! : source);
  return values ? text.replace(/\{(\w+)\}/g, (token, key: string) => String(values[key] ?? token)) : text;
}

export const LanguageContext = createContext<Language>("ru");

export function useLanguage(): Language { return useContext(LanguageContext); }

export function useT() {
  const language = useLanguage();
  return useCallback((source: string, values?: Record<string, string | number>) => translate(language, source, values), [language]);
}


export function errorCopy(error: unknown, fallback: string) {
  if (error instanceof TypeError) return "Check your internet connection and try again.";
  if (error && typeof error === "object") {
    if ("code" in error && error.code === "INVALID_PASSWORD") return "Current password is incorrect.";
    if ("status" in error) {
      if (error.status === 429) return "Too many attempts. Try again in a moment.";
      if (error.status === 403) return "You do not have permission for this action.";
    }
  }
  return fallback;
}
