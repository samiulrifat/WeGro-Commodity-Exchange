import { baseApi as api } from '../base-api';
export const addTagTypes = ['Photos'] as const;
const injectedRtkApi = api
  .enhanceEndpoints({
    addTagTypes,
  })
  .injectEndpoints({
    endpoints: (build) => ({
      photosUpload: build.mutation<PhotosUploadApiResponse, PhotosUploadApiArg>(
        {
          query: (queryArg) => ({
            url: `/api/photos`,
            method: 'POST',
            body: queryArg.body,
          }),
          invalidatesTags: ['Photos'],
        },
      ),
    }),
    overrideExisting: false,
  });
export { injectedRtkApi as photosApi };
export type PhotosUploadApiResponse =
  /** status 201 JPEG, PNG or WebP up to 10 MB; metadata removed. The same photo twice gives the same id. */ {
    data: PhotoDto;
  };
export type PhotosUploadApiArg = {
  body: {
    file?: Blob;
  };
};
export type PhotoDto = {
  /** Use as a photoId in a form */
  id: string;
  mimeType: string;
  sizeBytes: number;
  photoHash: string;
};
export const { usePhotosUploadMutation } = injectedRtkApi;
