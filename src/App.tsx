import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AppShell } from './components/layout/AppShell'
import { AuthProvider } from './contexts/AuthContext'
import { ThemeProvider } from './contexts/ThemeContext'
import { AccountPage } from './pages/AccountPage'
import { AuthPage } from './pages/AuthPage'
import { BiblePage } from './pages/BiblePage'
import { JournalPage } from './pages/JournalPage'
import { LandingHomePage } from './pages/LandingHomePage'
import { LivePresenterPage, RemoteControlPage, StageDisplayPage } from './pages/LivePresentationPages'
import { PresentationStudioPage } from './pages/PresentationStudioPage'
import { QuotesLibraryPage } from './pages/QuotesLibraryPage'
import {
  CollaborationPage,
  DiscoverPage,
  MinistriesPage,
  TemplatesPage,
  WorkspacesPage,
} from './pages/SectionPages'
import { ServicePlannerPage } from './pages/ServicePlannerPage'
import { SharedResourcePage } from './pages/SharedResourcePage'
import { SongDetailPage } from './pages/SongDetailPage'
import { SongsLibraryPage } from './pages/SongsLibraryPage'

export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            {/* Distraction-free full-screen presentation & stage routes */}
            <Route path="/present/:id" element={<LivePresenterPage />} />
            <Route path="/stage/:id" element={<StageDisplayPage />} />

            {/* Main application routes inside AppShell */}
            <Route
              path="*"
              element={
                <AppShell>
                  <Routes>
                    <Route path="/" element={<LandingHomePage />} />
                    <Route path="/discover" element={<DiscoverPage />} />
                    <Route path="/songs" element={<SongsLibraryPage />} />
                    <Route path="/songs/:id" element={<SongDetailPage />} />
                    <Route path="/bible" element={<BiblePage />} />
                    <Route path="/studio" element={<PresentationStudioPage />} />
                    <Route path="/service-planner" element={<ServicePlannerPage />} />
                    <Route path="/workspaces" element={<WorkspacesPage />} />
                    <Route path="/templates" element={<TemplatesPage />} />
                    <Route path="/ministries" element={<MinistriesPage />} />
                    <Route path="/quotes" element={<QuotesLibraryPage />} />
                    <Route path="/journal" element={<JournalPage />} />
                    <Route path="/collaboration" element={<CollaborationPage />} />
                    <Route path="/remote/:code" element={<RemoteControlPage />} />
                    <Route path="/share/:token" element={<SharedResourcePage />} />
                    <Route path="/account" element={<AccountPage />} />
                    <Route path="/auth" element={<AuthPage />} />
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </AppShell>
              }
            />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </ThemeProvider>
  )
}

export default App
