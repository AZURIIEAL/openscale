import { Navigate, createBrowserRouter } from 'react-router-dom';
import { AppShellContainer } from './AppShellContainer';
import { HomeScreen } from '@/domains/home/ui/HomeScreen';
import { AssistantScreen } from '@/domains/assistant/ui/AssistantScreen';
import { SuggestionsScreen } from '@/domains/suggestions/ui/SuggestionsScreen';
import { SqlEditorScreen } from '@/domains/sql-editor/ui/SqlEditorScreen';
import { DataCatalogScreen } from '@/domains/data-catalog/ui/DataCatalogScreen';
import { MlWorkbenchScreen } from '@/domains/ml-workbench/ui/MlWorkbenchScreen';
import { ProjectStreamingScreen } from '@/domains/streaming/ui/ProjectStreamingScreen';
import { SavedQueriesDashboard } from '@/domains/dashboards/ui/SavedQueriesDashboard';
import { InfrastructureScreen } from '@/domains/system-health/ui/InfrastructureScreen';
import { ConnectionsScreen } from '@/domains/connections/ui/ConnectionsScreen';
import { ProjectLayout } from '@/shared/project/ProjectLayout';
import { ProjectRedirect } from '@/shared/project/ProjectRedirect';
import { NewProjectScreen } from '@/shared/project/NewProjectScreen';
import { AuthGate } from '@/shared/auth/ui/AuthGate';
import { AcceptInviteScreen, ResetPasswordScreen } from '@/shared/auth/ui/LinkScreens';
import { AccountScreen } from '@/shared/auth/ui/AccountScreen';
import { MembersScreen } from '@/shared/auth/ui/MembersScreen';

/**
 * Route paths mirror shared/layout/navigation.ts's NAV_ENTRIES exactly --
 * that file is the single source of truth for the path strings themselves.
 *
 * Project screens live under /p/:projectSlug so the project survives a
 * refresh, a deep link and the ⌘K palette; `/` redirects to the last-used
 * project. System screens (Infrastructure, Members, Settings, Account) sit
 * outside any project. Everything inside the shell needs a signed-in user
 * (AuthGate); invitation and password-reset links work signed out.
 */
export const router = createBrowserRouter([
  { path: '/invite/:token', element: <AcceptInviteScreen /> },
  { path: '/reset-password/:token', element: <ResetPasswordScreen /> },
  {
    element: (
      <AuthGate>
        <AppShellContainer />
      </AuthGate>
    ),
    children: [
      { path: '/', element: <ProjectRedirect /> },
      // Signed in already: sign-up has nothing to offer.
      { path: '/signup', element: <Navigate to="/" replace /> },
      { path: '/projects/new', element: <NewProjectScreen /> },
      {
        path: '/p/:projectSlug',
        element: <ProjectLayout />,
        children: [
          { index: true, element: <HomeScreen /> },
          // Lazy: the pipeline canvas (React Flow) is a large chunk.
          { path: 'pipelines', lazy: async () => ({ Component: (await import('@/domains/pipelines/ui/PipelinesScreen')).PipelinesScreen }) },
          { path: 'sql-editor', element: <SqlEditorScreen /> },
          { path: 'data-catalog', element: <DataCatalogScreen /> },
          // Loaded on first visit: the notebook editor brings CodeMirror and markdown.
          { path: 'notebooks', lazy: async () => ({ Component: (await import('@/domains/notebooks/ui/NotebooksScreen')).NotebooksScreen }) },
          { path: 'ml-workbench', element: <MlWorkbenchScreen /> },
          { path: 'streaming', element: <ProjectStreamingScreen /> },
          { path: 'dashboards', element: <SavedQueriesDashboard /> },
          { path: 'assistant', element: <AssistantScreen /> },
          { path: 'suggestions', element: <SuggestionsScreen /> },
        ],
      },
      { path: '/infrastructure', element: <InfrastructureScreen /> },
      { path: '/members', element: <MembersScreen /> },
      { path: '/connections', element: <ConnectionsScreen /> },
      { path: '/account', element: <AccountScreen /> },
    ],
  },
], { basename: import.meta.env.BASE_URL });
