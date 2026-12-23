import { NavLink, Outlet } from "react-router-dom";
import { Header } from "./Header";
import { UpdateBanner } from "./UpdateBanner";
import { ND_TABS } from "../nav";

/** Gate staff shell: header on top, ND chat / Vehicle entries / Account tabs at the bottom. */
export function NdLayout() {
  return (
    <div className="flex h-full flex-col">
      <Header />
      <UpdateBanner />
      <main className="flex-1 overflow-y-auto p-4">
        <Outlet />
      </main>
      <nav className="bg-card grid grid-cols-3 border-t" style={{ paddingBottom: "env(safe-area-inset-bottom)" }} aria-label="Main">
        {ND_TABS.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            className={({ isActive }) =>
              `flex flex-col items-center gap-1 py-2 text-xs font-medium ${isActive ? "text-foreground" : "text-muted-foreground"}`
            }
          >
            <Icon className="size-5" />
            {label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
