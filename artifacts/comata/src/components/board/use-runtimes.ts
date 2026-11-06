import { useListRuntimes, getListRuntimesQueryKey } from '@workspace/api-client-react';

export function useListRuns(enabled: boolean) {
  return useListRuntimes({
    query: { enabled, queryKey: getListRuntimesQueryKey(), staleTime: 60_000 },
  });
}
