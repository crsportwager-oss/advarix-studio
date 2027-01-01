import { Link } from "@tanstack/react-router";
import { BadgeCheck, Coins, Gauge, Inbox, LayoutGrid, LifeBuoy, ListChecks, LogOut, Scale, ShieldAlert, ShieldCheck, Tags, TrendingUp, UserRound } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/lib/AuthContext";
import { useStaff } from "@/lib/useStaff";

export function AccountMenu() {
  const { user, logout } = useAuth();
  const { can } = useStaff();
  const label = user?.full_name || user?.email || "Account";
  const initials = label.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((s) => s[0]?.toUpperCase()).join("");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Avatar className="h-8 w-8">
          <AvatarFallback className="bg-accent text-xs text-accent-foreground">{initials || "A"}</AvatarFallback>
        </Avatar>
        <span className="sr-only"> account menu for {label}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="font-normal">
          <div className="truncate text-sm font-medium">{user?.full_name || "Signed in"}</div>
          <div className="truncate text-xs text-muted-foreground">{user?.email}</div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/workspaces">
            <LayoutGrid className="mr-2 h-4 w-4" /> All workspaces
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <a href="/mfa">
            <ShieldCheck className="mr-2 h-4 w-4" /> Two-factor authentication
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/account">
            <UserRound className="mr-2 h-4 w-4" /> Your account
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/help">
            <LifeBuoy className="mr-2 h-4 w-4" /> Help and support
          </Link>
        </DropdownMenuItem>
        {can("admin.only") && (
          <DropdownMenuItem asChild>
            <Link to="/admin">
              <Gauge className="mr-2 h-4 w-4" /> Admin overview
            </Link>
          </DropdownMenuItem>
        )}
        {can("pricing.view") && (
          <DropdownMenuItem asChild>
            <Link to="/admin/credit-packs">
              <Coins className="mr-2 h-4 w-4" /> Credit packs (admin)
            </Link>
          </DropdownMenuItem>
        )}
        {can("pricing.view") && (
          <DropdownMenuItem asChild>
            <Link to="/admin/pricing">
              <Tags className="mr-2 h-4 w-4" /> Model prices (admin)
            </Link>
          </DropdownMenuItem>
        )}
        {can("pricing.view") && (
          <DropdownMenuItem asChild>
            <Link to="/admin/profit">
              <TrendingUp className="mr-2 h-4 w-4" /> Profit report (admin)
            </Link>
          </DropdownMenuItem>
        )}
        {can("pricing.view") && (
          <DropdownMenuItem asChild>
            <Link to="/admin/competitors">
              <Scale className="mr-2 h-4 w-4" /> Competitors (admin)
            </Link>
          </DropdownMenuItem>
        )}
        {can("pricing.view") && (
          <DropdownMenuItem asChild>
            <Link to="/admin/plans">
              <BadgeCheck className="mr-2 h-4 w-4" /> Plans (admin)
            </Link>
          </DropdownMenuItem>
        )}
        {can("admin.only") && (
          <DropdownMenuItem asChild>
            <Link to="/admin/safety">
              <ShieldAlert className="mr-2 h-4 w-4" /> Safety (admin)
            </Link>
          </DropdownMenuItem>
        )}
        {can("admin.only") && (
          <DropdownMenuItem asChild>
            <Link to="/admin/setup">
              <ListChecks className="mr-2 h-4 w-4" /> Setup status (admin)
            </Link>
          </DropdownMenuItem>
        )}
        {can("support.view") && (
          <DropdownMenuItem asChild>
            <Link to="/admin/support">
              <Inbox className="mr-2 h-4 w-4" /> Support inbox (admin)
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={logout}>
          <LogOut className="mr-2 h-4 w-4" /> Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
