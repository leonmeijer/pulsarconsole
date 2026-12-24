import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from 'sonner'
import { ThemeProvider } from './context/ThemeProvider'
import ThemeSync from './components/shared/ThemeSync'
import { FavoritesProvider } from './context/FavoritesProvider'
import { AuthProvider } from './context/AuthProvider'
import App from './App.tsx'
import { Modules, type ModuleRegistration } from './workspace/modules'
import { Embedded, useWorkspaceGuest } from './workspace/guest'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutes
      retry: 1,
    },
  },
})

export default function PulsarWorkbench({ modules = [] }: { modules?: readonly ModuleRegistration[] }) {
  const { requested, context } = useWorkspaceGuest()
  if (requested && !context) return <p role="status">Connecting to workspace…</p>
  return (
    <Embedded.Provider value={!!context}>
      <ThemeProvider hostMode={context?.theme}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            {!context && <ThemeSync />}
            <FavoritesProvider>
              <Modules.Provider value={modules}>
                <App />
              </Modules.Provider>
              <Toaster richColors position="top-right" />
            </FavoritesProvider>
          </AuthProvider>
        </QueryClientProvider>
      </ThemeProvider>
    </Embedded.Provider>
  )
}
