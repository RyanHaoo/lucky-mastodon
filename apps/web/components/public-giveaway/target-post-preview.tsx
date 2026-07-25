import parse from "html-react-parser";
import { ExternalLink, Globe2 } from "lucide-react";
import sanitizeHtml from "sanitize-html";

interface TargetPostPreviewProps {
  authorAcct: string;
  content: string;
  contentWarning?: string;
  contentWarningLabel?: string;
  openLabel: string;
  targetPostUrl: string;
  visibilityLabel: string;
}

export function TargetPostPreview({
  authorAcct,
  content,
  contentWarning = "",
  contentWarningLabel = "",
  openLabel,
  targetPostUrl,
  visibilityLabel,
}: TargetPostPreviewProps) {
  const sanitizedContent = sanitizePostHtml(content);
  const sanitizedContentWarning = sanitizePostHtml(contentWarning);

  return (
    <article className="overflow-hidden rounded-2xl border bg-card shadow-sm">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b px-5 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden="true"
            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-semibold"
          >
            @
          </span>
          <div className="min-w-0">
            <p className="truncate font-medium">@{authorAcct}</p>
            <p className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
              <Globe2 aria-hidden="true" className="size-3.5" />
              {visibilityLabel}
            </p>
          </div>
        </div>
        <a
          className="inline-flex items-center gap-1 text-sm font-medium text-sky-700 underline underline-offset-4"
          href={targetPostUrl}
          rel="noreferrer"
        >
          {openLabel}
          <ExternalLink aria-hidden="true" className="size-4" />
        </a>
      </header>

      <div className="space-y-4 px-5 py-5">
        {sanitizedContentWarning ? (
          <section className="rounded-lg border border-amber-600/30 bg-amber-50/70 p-3 dark:bg-amber-950/20">
            <p className="text-xs font-semibold text-amber-900 dark:text-amber-100">
              {contentWarningLabel}
            </p>
            <div className="mt-1 text-sm leading-6 text-amber-950/80 dark:text-amber-50/80 [&_a]:underline [&_a]:underline-offset-4">
              {parse(sanitizedContentWarning)}
            </div>
          </section>
        ) : null}
        <div className="break-words text-[0.95rem] leading-7 [&_a]:text-sky-700 [&_a]:underline [&_a]:underline-offset-4 [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5">
          {parse(sanitizedContent)}
        </div>
      </div>
    </article>
  );
}

function sanitizePostHtml(value: string): string {
  return sanitizeHtml(value, {
    allowedTags: [
      "p",
      "br",
      "a",
      "strong",
      "em",
      "ul",
      "ol",
      "li",
      "blockquote",
      "code",
    ],
    allowedAttributes: { a: ["href", "rel"] },
    allowedSchemes: ["http", "https"],
    transformTags: {
      a: (_tagName, attributes) => ({
        tagName: "a",
        attribs: { href: attributes.href ?? "", rel: "noreferrer" },
      }),
    },
  });
}
