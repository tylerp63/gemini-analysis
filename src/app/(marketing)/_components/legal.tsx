import type { ReactNode } from "react";
import { site } from "@/config/site";

/** A long text page: one readable column with a list of its sections. */
export function LegalPage({
  title,
  intro,
  sections,
}: {
  title: string;
  intro: ReactNode;
  sections: { id: string; title: string; body: ReactNode }[];
}) {
  return (
    <main id="main" className="page pt-8 pb-20 sm:pt-16">
      <h1 className="text-4xl font-semibold tracking-[-0.035em] sm:text-6xl">{title}</h1>
      <p className="mt-4 text-sm text-muted">Version {site.termsVersion}</p>
      <div className="mt-10 grid gap-10 lg:grid-cols-[14rem_minmax(0,42rem)] lg:gap-16">
        <nav aria-label="On this page" className="text-sm lg:sticky lg:top-6 lg:self-start">
          <ul className="border-t border-line lg:border-t-0">
            {sections.map((section) => (
              <li key={section.id}>
                <a
                  href={`#${section.id}`}
                  className="flex min-h-11 items-center border-b border-line underline-offset-4 hover:underline lg:min-h-8 lg:border-b-0"
                >
                  {section.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="grid gap-10 leading-relaxed">
          <div className="grid gap-4 text-lg">{intro}</div>
          {sections.map((section) => (
            <section key={section.id} id={section.id} className="grid scroll-mt-6 gap-4">
              <h2 className="text-xl font-semibold tracking-tight">{section.title}</h2>
              {section.body}
            </section>
          ))}
        </div>
      </div>
    </main>
  );
}

export function Bullets({ children }: { children: ReactNode }) {
  return <ul className="grid list-disc gap-2 pl-5 marker:text-muted">{children}</ul>;
}

export function SupportLink() {
  return (
    <a href={`mailto:${site.supportEmail}`} className="font-medium underline underline-offset-4">
      {site.supportEmail}
    </a>
  );
}
