import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowRight, BadgeCheck, Clapperboard, Coins, Gauge, Image as ImageIcon, Megaphone, MessagesSquare, Mic, ShieldCheck, Sparkles, Users } from "lucide-react";
import { AdvarixLogo } from "@/components/studio/Brand";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/AuthContext";
import { FORMATS, FORMAT_STATUS } from "@/lib/formats";

const FORMAT_ICONS = { image: ImageIcon, video: Clapperboard, voice: Mic, ad: Megaphone };

export const Route = createFileRoute("/")({
  head: () => ({ meta: [{ title: "Advarix Studio · Build. Launch. Grow." }] }),
  component: HomePage,
});

const FEATURES = [
  { icon: Gauge, title: "Spending limits", body: "Set daily, monthly or lifetime budgets for a workspace, team, project or person. A job that would go over is stopped before anything is charged." },
  { icon: Coins, title: "Know the cost first", body: "Every job shows its price before it starts. Credits are held, not spent, until the work is done — and failed work isn't charged." },
  { icon: BadgeCheck, title: "On-brand by default", body: "Brand kits hold your colours, fonts, voice, banned words and disclaimers. Banned words are checked before any image is made." },
  { icon: Users, title: "Built for teams", body: "Owners, admins, editors, reviewers, viewers and billing roles, each with exactly the access they need." },
  { icon: ShieldCheck, title: "Consent and licences", body: "Track consent for every face and voice, and the licence for every asset you publish." },
  { icon: MessagesSquare, title: "Review with clients", body: "Share work through a private review link, with an optional password, and collect comments and approvals in one place." },
];

function HomePage() {
  const { isAuthenticated, isLoadingAuth, navigateToLogin } = useAuth();
  const primary = isAuthenticated ? (
    <Button asChild size="lg" className="advarix-gradient text-primary-foreground hover:opacity-90">
      <Link to="/workspaces">
        Open Studio <ArrowRight className="ml-1 h-4 w-4" />
      </Link>
    </Button>
  ) : (
    <Button asChild size="lg" className="advarix-gradient text-primary-foreground hover:opacity-90">
      <Link to="/register">
        Create a free account <ArrowRight className="ml-1 h-4 w-4" />
      </Link>
    </Button>
  );

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <AdvarixLogo />
        <nav className="flex items-center gap-2">
          {!isLoadingAuth &&
            (isAuthenticated ? (
              <Button asChild variant="secondary" size="sm">
                <Link to="/workspaces">My workspaces</Link>
              </Button>
            ) : (
              <Button variant="ghost" size="sm" onClick={navigateToLogin}>
                Sign in
              </Button>
            ))}
        </nav>
      </header>

      <main id="main" tabIndex={-1}>
        <section className="relative overflow-hidden">
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 -top-40 mx-auto h-[480px] max-w-4xl rounded-full bg-[radial-gradient(closest-side,rgba(30,232,245,0.18),rgba(168,85,247,0.12),transparent)] blur-2xl" />
          <div className="relative mx-auto max-w-4xl px-6 pb-20 pt-16 text-center sm:pt-24">
            <p className="text-xs font-semibold uppercase tracking-[0.35em] text-muted-foreground">Build. Launch. Grow.</p>
            <h1 className="mt-5 text-4xl font-semibold tracking-tight sm:text-6xl">
              The AI media studio <span className="advarix-gradient-text">with no surprises</span>
            </h1>
            <p className="mx-auto mt-6 max-w-2xl text-balance text-lg text-muted-foreground">
              Create images, video, voice and ads for your brand. See the price of every job before it runs, and only pay for work that's delivered. Images, voice-overs and ads are available now; video is coming soon.
            </p>
            <div className="mt-9 flex flex-wrap justify-center gap-3">
              {primary}
              {!isAuthenticated && (
                <Button size="lg" variant="outline" onClick={navigateToLogin}>
                  Sign in
                </Button>
              )}
            </div>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-6 pb-16" aria-labelledby="formats-h">
          <h2 id="formats-h" className="mb-4 text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">What you can make</h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {FORMATS.map((f) => {
              const Icon = FORMAT_ICONS[f.id] ?? Sparkles;
              const live = f.status === "available";
              return (
                <div key={f.id} className="flex flex-col rounded-2xl border border-border bg-card p-6">
                  <div className="flex items-center justify-between gap-2">
                    <Icon className="h-5 w-5 text-primary" aria-hidden="true" />
                    <span className={live ? "rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-300" : "rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-muted-foreground"}>
                      {FORMAT_STATUS[f.status]}
                    </span>
                  </div>
                  <h3 className="mt-4 font-medium">{f.title}</h3>
                  <p className="mt-2 flex-1 text-sm text-muted-foreground">{f.body}</p>
                  <p className="mt-4 border-t border-border pt-3 text-xs text-muted-foreground"><span className="font-medium text-foreground">API:</span> {f.api}</p>
                </div>
              );
            })}
          </div>
        </section>

        <section className="mx-auto grid max-w-6xl gap-4 px-6 pb-24 sm:grid-cols-2 lg:grid-cols-3" aria-label="Why Advarix Studio">
          {FEATURES.map(({ icon: Icon, title, body }) => (
            <div key={title} className="rounded-2xl border border-border bg-card p-6">
              <Icon className="h-5 w-5 text-primary" aria-hidden="true" />
              <h3 className="mt-4 font-medium">{title}</h3>
              <p className="mt-2 text-sm text-muted-foreground">{body}</p>
            </div>
          ))}
        </section>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-6 py-8 text-xs text-muted-foreground sm:flex-row sm:justify-between">
          <span>© {new Date().getFullYear()} Advarix Technologies</span>
          <span>Images, voice-overs and ads are available now. Video is coming soon.</span>
          <nav aria-label="Legal" className="flex flex-wrap gap-x-4 gap-y-2">
            <a href="/privacy" className="hover:text-foreground">Privacy Policy</a>
            <a href="/api/public-routes/legal/terms" className="hover:text-foreground">Terms</a>
            <a href="/api/public-routes/legal/data-deletion" className="hover:text-foreground">Deleting your data</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
