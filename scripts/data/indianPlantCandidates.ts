import { INDIAN_EDIBLE_AND_CROP_CANDIDATES, type IndianCandidateRecord } from './indianEdibleCrops.ts';
import { INDIAN_MEDICINAL_AND_ORNAMENTAL_CANDIDATES } from './indianMedicinalOrnamentals.ts';

export type {
  CatalogPrimaryCategory,
  IndianBotanicalGroup,
  IndianCandidateRecord,
} from './indianEdibleCrops.ts';

export const INDIAN_CANDIDATE_POOL: IndianCandidateRecord[] = [
  ...INDIAN_EDIBLE_AND_CROP_CANDIDATES,
  ...INDIAN_MEDICINAL_AND_ORNAMENTAL_CANDIDATES,
];
