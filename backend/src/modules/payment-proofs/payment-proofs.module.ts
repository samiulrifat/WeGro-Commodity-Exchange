import { Module } from '@nestjs/common';
import { ProofFiles } from './proof-files';

/** Proof files for payments sent to WeGro, encrypted at rest. */
@Module({
  providers: [ProofFiles],
  exports: [ProofFiles],
})
export class PaymentProofsModule {}
