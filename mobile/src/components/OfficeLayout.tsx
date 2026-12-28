import { useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { ChevronDown, Menu, X } from "lucide-react";
import { Header } from "./Header";
import { UpdateBanner } from "./UpdateBanner";
import { DS_MENU, OFFICE_MENU, type NavItem } from "../nav";
import { DsProvider, useDsPages } from "../pages/ds/dsShared";
import { useSession } from "../session";

const GROUP_KEY = "fs.menu.closed";
const readClosed = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(GROUP_KEY) ?? "[]") as string[];
  } catch {
    return [];
  }
};

/**
 * Office shell: header with a menu button that opens the list of screens. `dsOnly`: the DriveSense service roles
 * (Master Admin, Standard User, Viewer) get only the DriveSense group.
 */
export function OfficeLayout({ dsOnly = false }: { dsOnly?: boolean }) {
  return (
    <DsProvider>
      <Shell dsOnly={dsOnly} />
    </DsProvider>
  );
}

function Shell({ dsOnly }: { dsOnly: boolean }) {
  const [open, setOpen] = useState(false);
  const [closed, setClosed] = useState<string[]>(readClosed);
  const { user } = useSession();
  const dsPages = useDsPages();
  const office = dsOnly ? [] : OFFICE_MENU.filter((m) => !m.adminOnly || user?.role === "ADMIN");
  const ds = DS_MENU.filter((m) => m.dsPage && dsPages.has(m.dsPage));
  const groups: [string, NavItem[]][] = (
    [
      ["FieldServe", office],
      ["DriveSense", ds],
    ] as [string, NavItem[]][]
  ).filter(([, items]) => items.length > 0);

  const toggle = (g: string) =>
    setClosed((c) => {
      const next = c.includes(g) ? c.filter((x) => x !== g) : [...c, g];
      try {
        localStorage.setItem(GROUP_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });

  const link = ({ to, label, icon: Icon }: NavItem) => (
    <NavLink
      key={to}
      to={to}
      onClick={() => setOpen(false)}
      className={({ isActive }) =>
        `flex items-center gap-3 rounded-md px-3 py-2.5 text-sm ${isActive ? "bg-accent font-medium" : "hover:bg-accent/60"}`
      }
    >
      <Icon className="size-4" />
      {label}
    </NavLink>
  );

  return (
    <div className="flex h-full flex-col">
      <Header
        leading={
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="Open menu"
            className="hover:bg-accent -ml-2 rounded-md p-2"
          >
            <Menu className="size-5" />
          </button>
        }
      />
      <UpdateBanner />
      <main className="flex-1 overflow-y-auto p-4">
        <Outlet />
      </main>

      {open && (
        <div className="fixed inset-0 z-50 flex">
          <div className="bg-card flex w-72 max-w-[80%] flex-col border-r shadow-lg">
            <div
              className="flex items-center justify-between border-b p-4"
              style={{ paddingTop: "calc(env(safe-area-inset-top) + 1rem)" }}
            >
              <span className="font-semibold">FieldServe</span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close menu"
                className="hover:bg-accent rounded-md p-1"
              >
                <X className="size-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-2" aria-label="Office menu">
              {groups.length === 1
                ? groups[0][1].map(link)
                : groups.map(([g, items]) => {
                    const shut = closed.includes(g);
                    return (
                      <div key={g} className="mb-1">
                        <button
                          type="button"
                          onClick={() => toggle(g)}
                          aria-expanded={!shut}
                          className="text-muted-foreground flex w-full items-center justify-between px-3 pt-3 pb-1 text-xs font-semibold tracking-wide uppercase"
                        >
                          {g}
                          <ChevronDown className={`size-4 transition-transform ${shut ? "-rotate-90" : ""}`} />
                        </button>
                        {!shut && items.map(link)}
                      </div>
                    );
                  })}
              {dsOnly && ds.length === 0 && (
                <p className="text-muted-foreground p-3 text-sm">No DriveSense client is ticked for you yet. Ask a Core9 admin.</p>
              )}
            </nav>
          </div>
          <button type="button" aria-label="Close menu" className="flex-1 bg-black/50" onClick={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}
