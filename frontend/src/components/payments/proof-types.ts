/** A file of a payment proof, as the API serves it. */
export interface ProofFileDto {
  id: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
}

/** How a payment was made. */
export type PaymentMethod = 'bank_deposit' | 'cash' | 'cheque';

/** What a payment proof sends: where it was paid, how, and its files. */
export interface ProofBody {
  /** 1 to 3 photos or PDFs, up to 10 MB each */
  files: Blob[];
  amount: string;
  transferredOn: string;
  method: PaymentMethod;
  /** The branch paid from (deposit or cheque) */
  routingNumber?: string;
  reference?: string;
  note?: string;
}
