import { Fragment, memo, useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { useT } from "../lib/i18n.js";

const BLOCK_RE = /```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g;
const INLINE_RE = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\|\|[^|\n]+\|\||~~[^~\n]+~~|\*[^*\n]+\*|https?:\/\/[^\s<>"'`]+|@[a-zA-Z0-9_.-]{3,32})/g;

/** Safe zero-HTML rich text renderer supporting Markdown (bold, italic, strike,
 *  inline/fenced code, quotes, spoilers), clickable HTTPS links, and @mentions. */
export const RichText = memo(function RichText({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let lastIndex = 0;
  let key = 0;

  for (const match of text.matchAll(BLOCK_RE)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      blocks.push(<Fragment key={key++}>{renderLines(text.slice(lastIndex, index), key)}</Fragment>);
    }
    blocks.push(<CodeBlock key={key++} language={match[1] ?? ""} code={(match[2] ?? "").replace(/\n$/, "")} />);
    lastIndex = index + match[0].length;
  }

  if (lastIndex < text.length) {
    blocks.push(<Fragment key={key++}>{renderLines(text.slice(lastIndex), key)}</Fragment>);
  }
  return <>{blocks}</>;
});

function renderLines(segment: string, seed: number): ReactNode[] {
  const lines = segment.split("\n");
  return lines.map((line, idx) => {
    const suffix = idx < lines.length - 1 ? "\n" : null;
    if (line.startsWith("> ")) {
      return <blockquote key={`${seed}-q-${idx}`} className="rich-quote">{renderInline(line.slice(2), `${seed}-${idx}`)}</blockquote>;
    }
    return <Fragment key={`${seed}-l-${idx}`}>{renderInline(line, `${seed}-${idx}`)}{suffix}</Fragment>;
  });
}

function renderInline(line: string, seed: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let idx = 0;

  for (const match of line.matchAll(INLINE_RE)) {
    const start = match.index ?? 0;
    if (start > cursor) nodes.push(line.slice(cursor, start));
    const token = match[0];
    const key = `${seed}-${idx++}`;

    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(<code key={key} className="rich-code">{token.slice(1, -1)}</code>);
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("||") && token.endsWith("||")) {
      nodes.push(<Spoiler key={key}>{token.slice(2, -2)}</Spoiler>);
    } else if (token.startsWith("~~") && token.endsWith("~~")) {
      nodes.push(<del key={key}>{token.slice(2, -2)}</del>);
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith("http://") || token.startsWith("https://")) {
      const cleaned = token.replace(/[.,!?;:)\]]+$/, "");
      const trailing = token.slice(cleaned.length);
      nodes.push(
        <Fragment key={key}>
          <a className="rich-link" href={cleaned} target="_blank" rel="noopener noreferrer nofollow">{cleaned}</a>
          {trailing}
        </Fragment>,
      );
    } else if (token.startsWith("@")) {
      nodes.push(<span key={key} className="rich-mention">{token}</span>);
    } else {
      nodes.push(token);
    }
    cursor = start + token.length;
  }

  if (cursor < line.length) nodes.push(line.slice(cursor));
  return nodes;
}

function Spoiler({ children }: { children: string }) {
  const [revealed, setRevealed] = useState(false);
  return (
    <span
      role="button"
      tabIndex={0}
      className={`rich-spoiler ${revealed ? "is-revealed" : ""}`}
      aria-label={revealed ? undefined : "Spoiler"}
      onClick={() => setRevealed(true)}
      onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setRevealed(true); } }}
    >
      {children}
    </span>
  );
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <div className="rich-code-block">
      <div className="rich-code-header">
        <span>{language || "code"}</span>
        <button
          type="button"
          className="rich-code-copy"
          aria-label={copied ? t("Copied") : t("Copy code")}
          onClick={() => {
            void navigator.clipboard?.writeText(code).then(() => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            }).catch(() => undefined);
          }}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
        </button>
      </div>
      <pre><code>{code}</code></pre>
    </div>
  );
}
