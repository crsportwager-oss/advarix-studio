import { Link, createFileRoute, notFound } from "@tanstack/react-router";
import { ArrowLeft, LifeBuoy } from "lucide-react";
import { AccountMenu } from "@/components/studio/AccountMenu";
import { AdvarixLogo } from "@/components/studio/Brand";
import { Button } from "@/components/ui/button";
import { HELP_ARTICLES, getArticle } from "@/lib/help-articles";

export const Route = createFileRoute("/_authed/help_/$slug")({
  loader: ({ params }) => {
    const article = getArticle(params.slug);
    if (!article) throw notFound();
    return article;
  },
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.title ?? "Help"} · Advarix Studio` }] }),
  component: ArticlePage,
});

function ArticlePage() {
  const article = Route.useLoaderData();
  const others = HELP_ARTICLES.filter((a) => a.slug !== article.slug).slice(0, 4);
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-6 py-4">
          <AdvarixLogo to="/workspaces" />
          <AccountMenu />
        </div>
      </header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-3xl px-6 py-10">
        <Link to="/help" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" aria-hidden /> Help and support</Link>
        <article className="space-y-6">
          <header>
            <h1 className="text-3xl font-semibold tracking-tight">{article.title}</h1>
            <p className="mt-2 text-muted-foreground">{article.summary}</p>
          </header>
          {article.sections.map((s) => (
            <section key={s.heading} className="space-y-2">
              <h2 className="text-lg font-medium">{s.heading}</h2>
              {s.body.length > 2 ? (
                <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-muted-foreground">{s.body.map((p) => <li key={p}>{p}</li>)}</ul>
              ) : s.body.map((p) => <p key={p} className="text-sm leading-relaxed text-muted-foreground">{p}</p>)}
            </section>
          ))}
        </article>
        <aside className="mt-10 rounded-2xl border border-border bg-card p-6" aria-labelledby="more-h">
          <h2 id="more-h" className="font-medium">Still stuck?</h2>
          <p className="mt-1 text-sm text-muted-foreground">Ask us and we'll reply by email and on your Help page.</p>
          <Button asChild size="sm" className="mt-3"><Link to="/help"><LifeBuoy className="mr-1 h-4 w-4" aria-hidden /> Ask for help</Link></Button>
          <h3 className="mt-6 text-sm font-medium">Other guides</h3>
          <ul className="mt-2 space-y-1 text-sm">
            {others.map((a) => <li key={a.slug}><Link to="/help/$slug" params={{ slug: a.slug }} className="text-primary underline underline-offset-2 hover:decoration-2">{a.title}</Link></li>)}
          </ul>
        </aside>
      </main>
    </div>
  );
}
