// A public legal page: the published text if there is one, otherwise a short "not published yet" notice.
// The text is rendered by renderLegalText, which escapes everything, so the HTML it returns is safe to insert.
import { useQuery } from "@tanstack/react-query";
import { AdvarixLogo } from "@/components/studio/Brand";
import { LEGAL_PATH, renderLegalText } from "@/lib/legal-pages";
import { listPublishedLegal } from "@/lib/legal-fns";

export const PROSE = [
  "text-[15px] leading-7 text-muted-foreground sm:text-base",
  "[&_h1]:mb-6 [&_h1]:text-3xl [&_h1]:font-bold [&_h1]:tracking-tight [&_h1]:text-foreground sm:[&_h1]:text-4xl",
  "[&_h2]:mt-10 [&_h2]:mb-3 [&_h2]:scroll-mt-6 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-foreground",
  "[&_h3]:mt-6 [&_h3]:mb-2 [&_h3]:scroll-mt-6 [&_h3]:font-medium [&_h3]:text-foreground",
  "[&_p]:my-3 [&_strong]:font-semibold [&_strong]:text-foreground [&_ul]:my-3 [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5",
  "[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-2 [&_a:hover]:opacity-80 break-words",
  "[&_.legal-table]:my-4 [&_.legal-table]:overflow-x-auto [&_.legal-table]:rounded-xl [&_.legal-table]:border [&_.legal-table]:border-border",
  "[&_table]:w-full [&_table]:min-w-[36rem] [&_table]:border-collapse [&_table]:text-sm",
  "[&_th]:bg-card [&_th]:px-4 [&_th]:py-2.5 [&_th]:text-left [&_th]:font-medium [&_th]:text-foreground",
  "[&_td]:border-t [&_td]:border-border [&_td]:px-4 [&_td]:py-3 [&_td]:align-top",
].join(" ");

/** Links to the legal pages that are live, for footers. */
export function LegalLinks({ className = "", exclude }) {
  const { data } = useQuery({ queryKey: ["legal", "published"], queryFn: () => listPublishedLegal(), staleTime: 300_000 });
  const pages = (data?.pages ?? [{ key: "privacy", title: "Privacy Policy", route: "/privacy" }]).filter((p) => p.key !== exclude);
  return (
    <>
      {pages.map((p) => <a key={p.key} href={p.route} className={className}>{p.title}</a>)}
      <a href={`${LEGAL_PATH}/data-deletion`} className={className}>Deleting your data</a>
    </>
  );
}

export function LegalDocPage({ doc }) {
  const html = doc?.body ? renderLegalText(doc.body) : null;
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="mx-auto flex max-w-3xl items-center px-5 py-5 sm:px-6">
        <AdvarixLogo />
      </header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-3xl px-5 pb-16 pt-4 sm:px-6">
        {html ? (
          <>
            {doc.effective_date && <p className="mb-4 text-xs text-muted-foreground">Version {doc.version} · effective {doc.effective_date}</p>}
            <article className={PROSE} dangerouslySetInnerHTML={{ __html: html }} />
          </>
        ) : (
          <article className={PROSE}>
            <h1>{doc?.title}</h1>
            <p>This page isn't published yet. It's being prepared and reviewed, and it isn't in effect.</p>
            <p>Questions? Write to us from the Help page after signing in, or read our <a href="/privacy">Privacy Policy</a>.</p>
          </article>
        )}
      </main>
      <footer className="border-t border-border">
        <nav aria-label="Legal" className="mx-auto flex max-w-3xl flex-wrap gap-x-4 gap-y-2 px-5 py-6 text-xs text-muted-foreground sm:px-6">
          <a href="/" className="hover:text-foreground">Home</a>
          <LegalLinks className="hover:text-foreground" exclude={doc?.key} />
        </nav>
      </footer>
    </div>
  );
}
