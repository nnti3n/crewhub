import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { isAuthError } from './errors'

/** One QueryClient per app. Any query or mutation that fails with an auth error signs out. */
export function createQueryClient({
  onAuthError,
}: {
  onAuthError: () => void
}): QueryClient {
  const handle = (error: unknown) => {
    if (isAuthError(error)) onAuthError()
  }
  return new QueryClient({
    queryCache: new QueryCache({ onError: handle }),
    mutationCache: new MutationCache({ onError: handle }),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        retry: (count, error) => !isAuthError(error) && count < 2,
      },
    },
  })
}
