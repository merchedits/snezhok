import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { LanguageContext, translate, useT } from "./i18n.js";

function SearchLabel() {
  const t = useT();
  return <button>{t("Search")}</button>;
}

it("defaults to Russian and switches rendered copy when language changes", () => {
  const { rerender } = render(<SearchLabel />);
  expect(screen.getByRole("button", { name: "Поиск" })).toBeInTheDocument();
  rerender(<LanguageContext.Provider value="en"><SearchLabel /></LanguageContext.Provider>);
  expect(screen.getByRole("button", { name: "Search" })).toBeInTheDocument();
  expect(translate("ru", "{name} is typing", { name: "Саша" })).toBe("Саша печатает");
});
