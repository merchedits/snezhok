import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RichText } from "./RichText.js";

afterEach(cleanup);

describe("RichText", () => {
  it("renders bold, italic, strike, inline code, links, mentions, quotes, and spoilers safely", () => {
    const sample = "> Quote line\nHello **world** *italics* ~~old~~ `code()` https://merchedits.xyz/chat. @vika ||secret||";
    const { container } = render(<RichText text={sample} />);
    expect(container.querySelector("blockquote.rich-quote")).toHaveTextContent("Quote line");
    expect(container.querySelector("strong")).toHaveTextContent("world");
    expect(container.querySelector("em")).toHaveTextContent("italics");
    expect(container.querySelector("del")).toHaveTextContent("old");
    expect(container.querySelector("code.rich-code")).toHaveTextContent("code()");
    const link = container.querySelector("a.rich-link");
    expect(link).toHaveAttribute("href", "https://merchedits.xyz/chat");
    expect(link).toHaveAttribute("rel", "noopener noreferrer nofollow");
    expect(container.querySelector(".rich-mention")).toHaveTextContent("@vika");

    const spoiler = screen.getByRole("button", { name: "Spoiler" });
    expect(spoiler).not.toHaveClass("is-revealed");
    fireEvent.click(spoiler);
    expect(spoiler).toHaveClass("is-revealed");
  });

  it("renders fenced code blocks without interpreting HTML tags", () => {
    const sample = "```ts\nconst x = '<script>alert(1)</script>';\n```";
    const { container } = render(<RichText text={sample} />);
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector(".rich-code-block pre code")).toHaveTextContent("const x = '<script>alert(1)</script>';");
  });
});
