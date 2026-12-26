import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { RequireAdmin } from './components/auth/RequireAdmin'
import { RequireAuth } from './components/auth/RequireAuth'
import { AppShell } from './components/layout/AppShell'
import { AuthProvider } from './contexts/AuthContext'
import { NavigationGuardProvider } from './contexts/NavigationGuardContext'
import { ThemeProvider } from './contexts/ThemeContext'
import { ToastProvider } from './contexts/ToastContext'
import { AccountPage } from './pages/AccountPage'
import { AdminDashboardPage } from './pages/AdminDashboardPage'
import { AuthCallbackPage, AuthPage } from './pages/AuthPage'
import { BiblePage } from './pages/BiblePage'
import { ContactPage } from './pages/ContactPage'
import { CreatorCollectionPage } from './pages/CreatorCollectionPage'
import { CreatorProfilePage } from './pages/CreatorProfilePage'
import { JournalPage } from './pages/JournalPage'
import { LandingHomePage } from './pages/LandingHomePage'
import { LivePresenterPage, RemoteControlPage, StageDisplayPage } from './pages/LivePresentationPages'
import { PrayersPage } from './pages/PrayersPage'
import { PresentationsLibraryPage } from './pages/PresentationsLibraryPage'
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
import { SettingsPage } from './pages/SettingsPage'
import { SharedResourcePage } from './pages/SharedResourcePage'
import { SongDetailPage } from './pages/SongDetailPage'
import { SongsLibraryPage } from './pages/SongsLibraryPage'
import { TestimoniesPage } from './pages/TestimoniesPage'

export function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
          <Routes>
            {/* Public / RLS-enforced live presentation & stage routes */}
            <Route path="/present/:id" element={<LivePresenterPage />} />
            <Route path="/stage/:id" element={<StageDisplayPage />} />

            {/* Main application routes inside AppShell */}
            <Route
              path="*"
              element={
                <NavigationGuardProvider>
                  <AppShell>
                  <Routes>
                    {/* Public Visitor / Auth / OAuth Callback / Explicit Share & Remote Routes */}
                    <Route path="/" element={<LandingHomePage />} />
                    <Route path="/auth" element={<AuthPage />} />
                    <Route path="/auth/callback" element={<AuthCallbackPage />} />
                    <Route path="/share/:token" element={<SharedResourcePage />} />
                    <Route path="/creator/:username" element={<CreatorProfilePage />} />
                    <Route path="/creator/:username/songs" element={<CreatorCollectionPage defaultTab="songs" />} />
                    <Route path="/creator/:username/presentations" element={<CreatorCollectionPage defaultTab="presentations" />} />
                    <Route path="/creator/:username/collection" element={<CreatorCollectionPage />} />
                    <Route path="/contact" element={<ContactPage />} />
                    <Route path="/prayers" element={<PrayersPage />} />
                    <Route path="/prayers/:id" element={<PrayersPage />} />
                    <Route path="/testimonies" element={<TestimoniesPage />} />
                    <Route path="/remote" element={<RemoteControlPage />} />
                    <Route path="/remote/:code" element={<RemoteControlPage />} />

                    {/* Super Admin & Moderation Console (DB role verified) */}
                    <Route path="/admin" element={<RequireAdmin><AdminDashboardPage /></RequireAdmin>} />

                    {/* Mandatory Authentication Required for All Private & App Routes */}
                    <Route path="/discover" element={<RequireAuth><DiscoverPage /></RequireAuth>} />
                    <Route path="/songs" element={<RequireAuth><SongsLibraryPage /></RequireAuth>} />
                    <Route path="/songs/:id" element={<RequireAuth><SongDetailPage /></RequireAuth>} />
                    <Route path="/bible" element={<RequireAuth><BiblePage /></RequireAuth>} />
                    <Route path="/presentations" element={<RequireAuth><PresentationsLibraryPage /></RequireAuth>} />
                    <Route path="/studio" element={<RequireAuth><PresentationStudioPage /></RequireAuth>} />
                    <Route path="/studio/:id" element={<RequireAuth><PresentationStudioPage /></RequireAuth>} />
                    <Route path="/service-planner" element={<RequireAuth><ServicePlannerPage /></RequireAuth>} />
                    <Route path="/workspaces" element={<RequireAuth><WorkspacesPage /></RequireAuth>} />
                    <Route path="/templates" element={<RequireAuth><TemplatesPage /></RequireAuth>} />
                    <Route path="/ministries" element={<RequireAuth><MinistriesPage /></RequireAuth>} />
                    <Route path="/quotes" element={<RequireAuth><QuotesLibraryPage /></RequireAuth>} />
                    <Route path="/journal" element={<RequireAuth><JournalPage /></RequireAuth>} />
                    <Route path="/collaboration" element={<RequireAuth><CollaborationPage /></RequireAuth>} />
                    <Route path="/account" element={<RequireAuth><AccountPage /></RequireAuth>} />
                    <Route path="/settings" element={<RequireAuth><SettingsPage /></RequireAuth>} />
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </AppShell>
                </NavigationGuardProvider>
              }
            />
          </Routes>
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </ThemeProvider>
  )
}

export default App
