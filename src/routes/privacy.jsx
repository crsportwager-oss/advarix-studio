// The privacy policy as a page of the site, at /privacy, with the same text as the always-public copy at
// /api/public-routes/legal/privacy. Not under _authed: no sign-in needed. While the Base44 app is Private,
// only /api/public-routes/ opens without signing in, so platform reviewers get that address until launch.
// The text is rendered by renderLegalText, which escapes everything, so the HTML it returns is safe to insert.
import { createFileRoute } from "@tanstack/react-router";
import { AdvarixLogo } from "@/components/studio/Brand";
import { LEGAL_PAGES, LEGAL_PATH, renderLegalText } from "@/lib/legal-pages";

export const Route = createFileRoute("/privacy")({
  head: () => ({ meta: [{ title: "Privacy Policy · Advarix Studio" }, { name: "description", content: "What Advarix Studio collects, how it's used, and how to delete your data." }] }),
  component: PrivacyPage,
});

const PROSE = [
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

function PrivacyPage() {
  const html = renderLegalText(LEGAL_PAGES.privacy.raw);
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="mx-auto flex max-w-3xl items-center px-5 py-5 sm:px-6">
        <AdvarixLogo />
      </header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-3xl px-5 pb-16 pt-4 sm:px-6">
        <article className={PROSE} dangerouslySetInnerHTML={{ __html: html }} />
      </main>
      <footer className="border-t border-border">
        <nav aria-label="Legal" className="mx-auto flex max-w-3xl flex-wrap gap-x-4 gap-y-2 px-5 py-6 text-xs text-muted-foreground sm:px-6">
          <a href="/" className="hover:text-foreground">Home</a>
          <a href={`${LEGAL_PATH}/terms`} className="hover:text-foreground">Terms</a>
          <a href={`${LEGAL_PATH}/data-deletion`} className="hover:text-foreground">Deleting your data</a>
        </nav>
      </footer>
    </div>
  );
}
