import { useEffect, useState } from 'react';
import {
  type BankListImportApiArg,
  type BankListImportApiResponse,
  bankListApi,
} from '@/api/generated/bank-list';
import { apiFetch, apiUrl } from './http';

/**
 * What the generated endpoints cannot do on their own: send the bank list
 * upload as multipart, and fetch file responses (QR codes, CSV). Files are
 * never kept in the store; they are fetched with the session's token.
 */

// The bank list's files go as multipart: the generated endpoint would send JSON.
const bankListFiles = bankListApi.injectEndpoints({
  overrideExisting: true,
  endpoints: (build) => ({
    bankListImport: build.mutation<
      BankListImportApiResponse,
      BankListImportApiArg
    >({
      query: ({ body }) => {
        const form = new FormData();
        form.append('branches', body.branches);
        if (body.districts) form.append('districts', body.districts);
        return { url: '/api/bank-list/import', method: 'POST', body: form };
      },
      invalidatesTags: ['Bank list'],
    }),
  }),
});

/** Replaces the bank list with the official files an admin chose. */
export const { useBankListImportMutation } = bankListFiles;

/** Fetches an API file (a QR code) and gives an object URL to show it. */
export function useApiFile(path: string | null | undefined): {
  url: string | null;
  error: boolean;
} {
  const [state, setState] = useState<{ url: string | null; error: boolean }>({
    url: null,
    error: false,
  });
  useEffect(() => {
    if (!path) return;
    let objectUrl: string | null = null;
    let cancelled = false;
    apiFetch(apiUrl(path))
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        objectUrl = URL.createObjectURL(await res.blob());
        if (!cancelled) setState({ url: objectUrl, error: false });
      })
      .catch(() => {
        if (!cancelled) setState({ url: null, error: true });
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path]);
  return path ? state : { url: null, error: false };
}
