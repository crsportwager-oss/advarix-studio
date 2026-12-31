import { Link } from "@tanstack/react-router";
import { BookOpen, ChevronRight, Search } from "lucide-react";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { searchArticles } from "@/lib/help-articles";

/** Searchable list of help articles. */
export function HelpArticles() {
  const [query, setQuery] = useState("");
  const results = searchArticles(query);
  return (
    <section aria-labelledby="guides-h" className="space-y-3">
      <h2 id="guides-h" className="flex items-center gap-2 font-medium"><BookOpen className="h-4 w-4 text-primary" aria-hidden /> Guides</h2>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input type="search" aria-label="Search the guides" placeholder="Search, e.g. credits, review link, consent" className="pl-9" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      <p className="sr-only" role="status">{results.length} guide{results.length === 1 ? "" : "s"} found</p>
      {results.length === 0 ? (
        <p className="text-sm text-muted-foreground">No guide matches that. Ask us below and we'll answer.</p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2">
          {results.map((a) => (
            <li key={a.slug}>
              <Link to="/help/$slug" params={{ slug: a.slug }} className="group flex h-full items-center gap-3 rounded-xl border border-border bg-card p-4 transition-colors hover:border-primary/50">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{a.title}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{a.summary}</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
