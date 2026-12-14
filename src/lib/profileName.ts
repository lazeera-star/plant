import type { SupabaseProfileRow } from './supabase.ts';

export interface MinimalAuthUser {
  id: string;
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
}

/**
 * Resolves the plant owner's name strictly from owner fields only.
 * NEVER reads `caretaker_name` and NEVER guesses a name from email or generic labels.
 */
export function resolveOwnerName(params: {
  profileRow?: Pick<SupabaseProfileRow, 'full_name'> | null;
  authUser?: MinimalAuthUser | null;
  storedOwnerName?: string | null;
}): string {
  const rowName = typeof params.profileRow?.full_name === 'string' ? params.profileRow.full_name.trim() : '';
  if (rowName) return rowName;

  const metaName =
    typeof params.authUser?.user_metadata?.full_name === 'string'
      ? params.authUser.user_metadata.full_name.trim()
      : '';
  if (metaName) return metaName;

  const localName = typeof params.storedOwnerName === 'string' ? params.storedOwnerName.trim() : '';
  if (localName) return localName;

  return '';
}

/**
 * Pure helper representing the two strictly isolated profile concerns:
 * saving/removing caretaker fields never mutates the owner's `full_name`.
 */
export function applyCaretakerPatchToProfileRow(
  existing: SupabaseProfileRow | null,
  userId: string,
  caretakerName: string | null,
  caretakerPhone: string | null,
  updatedAt: string = new Date().toISOString(),
): SupabaseProfileRow {
  return {
    id: existing?.id || userId,
    full_name: existing?.full_name ?? '',
    caretaker_name: caretakerName,
    caretaker_phone: caretakerPhone,
    updated_at: updatedAt,
  };
}
