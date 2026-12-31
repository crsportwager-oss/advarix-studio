import { Link } from "@tanstack/react-router";
import mark from "@/assets/advarix-mark.png";
import { cn } from "@/lib/utils";

export function AdvarixMark({ className }) {
  return <img src={mark} alt="" aria-hidden="true" className={cn("h-8 w-8 object-contain", className)} />;
}

/** The logo lockup: the A mark plus "advarix" and the product name. */
export function AdvarixLogo({ to = "/", className, subtitle = "studio" }) {
  return (
    <Link to={to} className={cn("flex items-center gap-2.5", className)}>
      <AdvarixMark />
      <span className="flex flex-col leading-none">
        <span className="text-lg font-semibold tracking-tight lowercase">advarix</span>
        <span className="text-[10px] font-medium uppercase tracking-[0.3em] text-muted-foreground">{subtitle}</span>
      </span>
      <span className="sr-only"> home</span>
    </Link>
  );
}
