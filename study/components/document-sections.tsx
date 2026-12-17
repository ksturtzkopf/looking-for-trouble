import Link from "next/link";
import type { TextSection } from "@/lib/study-text";


const SPLIT_RE = /([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g;
const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

export function LinkifyEmails({ text }: { text: string }) {
  const parts = text.split(SPLIT_RE);
  return (
    <>
      {parts.map((part, i) =>
        EMAIL_RE.test(part) ? (
          <Link
            key={i}
            href={`mailto:${part}`}
            className="text-sf-ink underline underline-offset-2"
          >
            {part}
          </Link>
        ) : (
          part
        ),
      )}
    </>
  );
}

export function DocumentSections({ sections }: { sections: TextSection[] }) {
  return (
    <div className="space-y-6">
      {sections.map((section) => (
        <section key={section.heading} className="space-y-2">
          <h2 className="text-base font-bold text-sf-ink">{section.heading}</h2>
          {section.blocks.map((block, i) => {
            if (block.kind === "p") {
              return (
                <p key={i} className="leading-relaxed text-sf-ink-soft">
                  <LinkifyEmails text={block.text} />
                  {block.link ? (
                    <>
                      {" "}
                      <Link
                        href={block.link.href}
                        className="text-sf-ink underline underline-offset-2"
                      >
                        {block.link.label}
                      </Link>
                    </>
                  ) : null}
                </p>
              );
            }
            const ListTag = block.kind === "ul" ? "ul" : "ol";
            return (
              <ListTag
                key={i}
                className={`space-y-1 pl-5 text-sf-ink-soft ${
                  block.kind === "ul" ? "list-disc" : "list-decimal"
                }`}
              >
                {block.items.map((item, j) => (
                  <li key={j} className="leading-relaxed">
                    <LinkifyEmails text={item} />
                  </li>
                ))}
              </ListTag>
            );
          })}
        </section>
      ))}
    </div>
  );
}
