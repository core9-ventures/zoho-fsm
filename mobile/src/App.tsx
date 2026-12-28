import { lazy, Suspense } from "react";
import { Loader2 } from "lucide-react";
import { Navigate, Route, Routes } from "react-router-dom";
import { NdLayout } from "./components/NdLayout";
import { OfficeLayout } from "./components/OfficeLayout";
import { TechLayout } from "./components/TechLayout";
import { Account } from "./pages/Account";
import { InstallationView } from "./pages/InstallationView";
import { JobDetail } from "./pages/JobDetail";
import { Login } from "./pages/Login";
import { Assets, AssetDetail } from "./pages/office/Assets";
import { Catalog } from "./pages/office/Catalog";
import { Dashboard } from "./pages/office/Dashboard";
import { Reports } from "./pages/office/Reports";
import { Roles } from "./pages/office/Roles";
import { Settings } from "./pages/office/Settings";
import { UserDetail, Users } from "./pages/office/Users";
import { CustomerDetail, Customers } from "./pages/office/Customers";
import { Dispatch } from "./pages/office/Dispatch";
import { EstimateDetail, Estimates } from "./pages/office/Estimates";
import { InvoiceDetail, Invoices } from "./pages/office/Invoices";
import { Maintenance } from "./pages/office/Maintenance";
import { OfficeInstallationDetail, OfficeInstallations } from "./pages/office/OfficeInstallations";
import { WorkOrderDetail } from "./pages/office/WorkOrderDetail";
import { WorkOrders } from "./pages/office/WorkOrders";
import { MyInstallations } from "./pages/MyInstallations";
import { MyJobs } from "./pages/MyJobs";
import { NewInstallation } from "./pages/NewInstallation";
import { NdChatRoom } from "./pages/nd/NdChatRoom";
import { NdEntries } from "./pages/nd/NdEntries";
import { NdEntryDetail } from "./pages/nd/NdEntryDetail";
import { NdNewEntry } from "./pages/nd/NdNewEntry";
import { NdPlants } from "./pages/nd/NdPlants";
import { DsActivity } from "./pages/ds/DsActivity";
import { DsDashboard } from "./pages/ds/DsDashboard";
import { DsDevice, DsDevices, DsInventory } from "./pages/ds/DsDevices";
import { DsFleet, DsVehicle } from "./pages/ds/DsFleet";
import { DsInvoicing } from "./pages/ds/DsInvoicing";
import { DsReport, DsReports } from "./pages/ds/DsReports";
import { DsService } from "./pages/ds/DsService";
import { DsUser, DsUsers } from "./pages/ds/DsUsers";
import { useSession } from "./session";
import { Spinner } from "./ui/kit";

// The map library is large: load it only when the Live map screen is opened.
const LiveMap = lazy(() => import("./pages/office/LiveMap").then((m) => ({ default: m.LiveMap })));

/** The ND (Non Dedicated) screens: gate staff get only these; Admin and Dispatcher find them in the menu. */
const ndRoutes = (
  <>
    <Route path="/nd/chat" element={<NdPlants />} />
    <Route path="/nd/chat/:site" element={<NdChatRoom />} />
    <Route path="/nd/entries" element={<NdEntries />} />
    <Route path="/nd/entries/new" element={<NdNewEntry />} />
    <Route path="/nd/entries/:id" element={<NdEntryDetail />} />
  </>
);

/** Office › DriveSense (Admin, Dispatcher, and the DriveSense service roles). The server checks each page. */
const dsRoutes = (
  <>
    <Route path="/ds/dashboard" element={<DsDashboard />} />
    <Route path="/ds/fleet" element={<DsFleet />} />
    <Route path="/ds/fleet/:code" element={<DsVehicle />} />
    <Route path="/ds/devices" element={<DsDevices />} />
    <Route path="/ds/devices/:serial" element={<DsDevice />} />
    <Route path="/ds/inventory" element={<DsInventory />} />
    <Route path="/ds/service" element={<DsService />} />
    <Route path="/ds/invoicing" element={<DsInvoicing />} />
    <Route path="/ds/reports" element={<DsReports />} />
    <Route path="/ds/reports/:key" element={<DsReport />} />
    <Route path="/ds/activity" element={<DsActivity />} />
    <Route path="/ds/users" element={<DsUsers />} />
    <Route path="/ds/users/:id" element={<DsUser />} />
  </>
);

export function App() {
  const { role, restoring } = useSession();

  // Checking the saved sign-in with the server.
  if (restoring) {
    return (
      <div className="text-muted-foreground flex h-full items-center justify-center gap-2 text-sm">
        <Loader2 className="size-4 animate-spin" /> Loading…
      </div>
    );
  }
  if (!role) return <Login />;

  if (role === "TECHNICIAN") {
    return (
      <Routes>
        <Route element={<TechLayout />}>
          <Route path="/my-jobs" element={<MyJobs />} />
          <Route path="/my-jobs/:id" element={<JobDetail />} />
          <Route path="/new-installation" element={<NewInstallation />} />
          <Route path="/new-installation/:id" element={<NewInstallation />} />
          <Route path="/my-installations" element={<MyInstallations />} />
          <Route path="/my-installations/:id" element={<InstallationView />} />
          <Route path="/account" element={<Account />} />
          <Route path="*" element={<Navigate to="/my-jobs" replace />} />
        </Route>
      </Routes>
    );
  }

  if (role === "ND") {
    return (
      <Routes>
        <Route element={<NdLayout />}>
          {ndRoutes}
          <Route path="/account" element={<Account />} />
          <Route path="*" element={<Navigate to="/nd/chat" replace />} />
        </Route>
      </Routes>
    );
  }

  if (role === "DS") {
    return (
      <Routes>
        <Route element={<OfficeLayout dsOnly />}>
          {dsRoutes}
          <Route path="/account" element={<Account />} />
          <Route path="*" element={<Navigate to="/ds/dashboard" replace />} />
        </Route>
      </Routes>
    );
  }

  return (
    <Routes>
      <Route element={<OfficeLayout />}>
        {ndRoutes}
        {dsRoutes}
        <Route path="/dispatch" element={<Dispatch />} />
        <Route path="/work-orders" element={<WorkOrders />} />
        <Route path="/work-orders/:id" element={<WorkOrderDetail />} />
        <Route path="/customers" element={<Customers />} />
        <Route path="/customers/:id" element={<CustomerDetail />} />
        <Route path="/installations" element={<OfficeInstallations />} />
        <Route path="/installations/:id" element={<OfficeInstallationDetail />} />
        <Route path="/estimates" element={<Estimates />} />
        <Route path="/estimates/:id" element={<EstimateDetail />} />
        <Route path="/invoices" element={<Invoices />} />
        <Route path="/invoices/:id" element={<InvoiceDetail />} />
        <Route path="/catalog" element={<Catalog />} />
        <Route path="/assets" element={<Assets />} />
        <Route path="/assets/:id" element={<AssetDetail />} />
        <Route path="/maintenance" element={<Maintenance />} />
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/reports" element={<Reports />} />
        <Route
          path="/live-map"
          element={
            <Suspense fallback={<Spinner />}>
              <LiveMap />
            </Suspense>
          }
        />
        <Route path="/users" element={<Users />} />
        <Route path="/users/:id" element={<UserDetail />} />
        <Route path="/roles" element={<Roles />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Route>
    </Routes>
  );
}
