import { useServerFn } from "@tanstack/react-start";
import {
  allocateDirectDebitBatchFn,
  allocateDirectDebitReturnFn,
  allocateProviderFees,
  allocateTransaction,
  allocateTransactionWithRest,
  markBankTransactionPrivate,
  neutralizeBankTransactions,
  reverseBankNeutralization,
  reverseTransactionAllocation,
  saveAllocationNoteFn,
  splitTransaction,
  transferBetweenAccounts,
  unmarkBankTransactionPrivate,
} from "../../server/functions/bank.ts";
import { lehneVorschlagAbFn, ordneMehrereZuFn } from "../../server/functions/bank-abgleich.ts";
import { uploadAllocationFile } from "../../server/functions/bank-beleg.ts";
import { allocatePaymentAndFee } from "../../server/functions/bank-gebuehr.ts";
import { decideBankDuplicate, markiereBankDublette, sucheDublettenOriginale } from "../../server/functions/bank-dubletten.ts";
import { bookAndAllocateDauerbelegFn } from "../../server/functions/dauerbelege.ts";

export type Aufrufe = ReturnType<typeof useZuordnungsAufrufe>;

/** Die Server-Aufrufe, mit denen die Zuordnung eines Bankumsatzes bucht */
export function useZuordnungsAufrufe() {
  return {
    uploadFileFn: useServerFn(uploadAllocationFile),
    saveNoteFn: useServerFn(saveAllocationNoteFn),
    allocateFn: useServerFn(allocateTransaction),
    markPrivatFn: useServerFn(markBankTransactionPrivate),
    unmarkPrivatFn: useServerFn(unmarkBankTransactionPrivate),
    splitFn: useServerFn(splitTransaction),
    ordneMehrereZuFn: useServerFn(ordneMehrereZuFn),
    lehneVorschlagAbFn: useServerFn(lehneVorschlagAbFn),
    restFn: useServerFn(allocateTransactionWithRest),
    paymentFeeFn: useServerFn(allocatePaymentAndFee),
    feesFn: useServerFn(allocateProviderFees),
    reverseFn: useServerFn(reverseTransactionAllocation),
    transferFn: useServerFn(transferBetweenAccounts),
    dauerbelegFn: useServerFn(bookAndAllocateDauerbelegFn),
    neutralizeFn: useServerFn(neutralizeBankTransactions),
    reverseNeutralizationFn: useServerFn(reverseBankNeutralization),
    decideDuplicateFn: useServerFn(decideBankDuplicate),
    markiereDubletteFn: useServerFn(markiereBankDublette),
    sucheDublettenOriginaleFn: useServerFn(sucheDublettenOriginale),
    batchFn: useServerFn(allocateDirectDebitBatchFn),
    returnFn: useServerFn(allocateDirectDebitReturnFn),
  };
}
