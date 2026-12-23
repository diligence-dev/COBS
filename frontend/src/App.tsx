import { Routes, Route } from "react-router-dom";
import { AuthProvider } from "./hooks/useAuth";
import { Layout } from "./components/Layout";
import { AuthGuard } from "./components/AuthGuard";
import { AdminGuard } from "./components/AdminGuard";
import { LoginPage } from "./pages/LoginPage";
import { JoinPage } from "./pages/JoinPage";
import { JoinLinkPage } from "./pages/JoinLinkPage";
import { ConfirmPage } from "./pages/ConfirmPage";
import { DashboardPage } from "./pages/DashboardPage";
import { AccountPage } from "./pages/AccountPage";
import { HubPage } from "./pages/tournament/HubPage";
import { VotePage } from "./pages/tournament/VotePage";
import { CubeListPage } from "./pages/tournament/CubeListPage";
import { CubeGalleryPage } from "./pages/CubeGalleryPage";
import { CubeDirectoryPage } from "./pages/CubeDirectoryPage";
import { CubePage } from "./pages/CubePage";
import { DraftPage } from "./pages/tournament/DraftPage";
import { StandingsPage } from "./pages/tournament/StandingsPage";
import { AdminOverview } from "./pages/admin/AdminOverview";
import { AdminTournament } from "./pages/admin/AdminTournament";
import { AdminCubes } from "./pages/admin/AdminCubes";
import { OptimizerPlayground } from "./pages/admin/OptimizerPlayground";
import { AdminAreas } from "./pages/admin/AdminAreas";
import { PUBLIC_ROUTES } from "./routes";

export function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path={PUBLIC_ROUTES.login} element={<LoginPage />} />
        <Route path={PUBLIC_ROUTES.join} element={<JoinPage />} />
        <Route path={PUBLIC_ROUTES.joinLink} element={<JoinLinkPage />} />
        <Route path={PUBLIC_ROUTES.confirm} element={<ConfirmPage />} />
        <Route path={PUBLIC_ROUTES.cubeGallery} element={<CubeGalleryPage />} />
        <Route path={PUBLIC_ROUTES.cubes} element={<CubeDirectoryPage />} />
        <Route path={PUBLIC_ROUTES.cubePage} element={<CubePage />} />
        <Route element={<Layout />}>
          <Route path="/" element={<AuthGuard><DashboardPage /></AuthGuard>} />
          <Route path="/account" element={<AuthGuard><AccountPage /></AuthGuard>} />
          <Route path="/tournament/:id" element={<AuthGuard><HubPage /></AuthGuard>} />
          <Route path="/tournament/:id/vote" element={<AuthGuard><VotePage /></AuthGuard>} />
          <Route path="/tournament/:id/cubes" element={<AuthGuard><CubeListPage /></AuthGuard>} />
          <Route path="/tournament/:id/draft/:round" element={<AuthGuard><DraftPage /></AuthGuard>} />
          <Route path="/tournament/:id/standings" element={<AuthGuard><StandingsPage /></AuthGuard>} />
          <Route path="/admin" element={<AdminGuard><AdminOverview /></AdminGuard>} />
          <Route path="/admin/tournament/:id" element={<AdminGuard><AdminTournament /></AdminGuard>} />
          <Route path="/admin/cubes" element={<AdminGuard need="organizer"><AdminCubes /></AdminGuard>} />
          <Route path="/admin/optimizer" element={<AdminGuard><OptimizerPlayground /></AdminGuard>} />
          <Route path="/admin/areas" element={<AdminGuard need="areas"><AdminAreas /></AdminGuard>} />
        </Route>
      </Routes>
    </AuthProvider>
  );
}
