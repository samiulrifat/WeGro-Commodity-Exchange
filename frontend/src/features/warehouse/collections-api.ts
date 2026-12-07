import { releasesApi } from '@/api/generated/releases';

/**
 * Collecting sets kilograms aside and takes them off the receipt: asking,
 * taking back, handing over and settling refresh the receipts too.
 */
const collectionsApi = releasesApi.enhanceEndpoints({
  addTagTypes: ['Warehouse'],
  endpoints: {
    releasesRequest: { invalidatesTags: ['Collection', 'Warehouse'] },
    releasesCancel: { invalidatesTags: ['Collection', 'Warehouse'] },
    releasesHandOver: { invalidatesTags: ['Collection', 'Warehouse'] },
    releasesResolve: { invalidatesTags: ['Collection', 'Warehouse'] },
  },
});

export const {
  useReleasesRequestMutation,
  useReleasesCancelMutation,
  useReleasesHandOverMutation,
  useReleasesResolveMutation,
} = collectionsApi;
