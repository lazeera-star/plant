import { z } from 'zod';
import { GeminiServiceError } from './geminiErrors.ts';

/**
 * Strips ```json ... ``` or ``` ... ``` markdown fences around model output.
 */
export function stripCodeFences(raw: string): string {
  const trimmed = String(raw || '').trim();
  const fenced = /^```(?:json|JSON)?\s*\n?([\s\S]*?)\n?```$/i.exec(trimmed);
  if (fenced) {
    return fenced[1].trim();
  }
  return trimmed
    .replace(/```(?:json|JSON)?/gi, '')
    .replace(/```/g, '')
    .trim();
}

/**
 * Extracts the first balanced `{ ... }` JSON object from arbitrary text/prose,
 * respecting JSON string literals and escaped quotes.
 */
export function extractFirstBalancedJsonObject(raw: string): string | null {
  const cleaned = stripCodeFences(raw);
  const start = cleaned.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return cleaned.slice(start, i + 1);
      }
    }
  }
  return null;
}

/**
 * Coerces numeric confidence values. Values > 1 (e.g., 92) are divided by 100 -> 0.92.
 */
export function normalizeConfidenceValue(input: unknown, fallback = 0.5): number {
  const raw = typeof input === 'string' ? Number(input.replace(/%$/, '').trim()) : Number(input);
  if (!Number.isFinite(raw) || raw < 0) return fallback;
  const scaled = raw > 1 ? raw / 100 : raw;
  return Number(Math.max(0, Math.min(1, scaled)).toFixed(4));
}

export const confidenceSchema = z.preprocess(
  (val) => normalizeConfidenceValue(val, 0.5),
  z.number().min(0).max(1),
);

export function parseModelJsonSync<T extends z.ZodTypeAny>(
  rawText: string,
  schema: T,
): z.infer<T> {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    throw new GeminiServiceError(502, 'EMPTY_RESPONSE', 'Model returned an empty response.');
  }

  const candidateJson = extractFirstBalancedJsonObject(trimmed);
  if (!candidateJson) {
    throw new GeminiServiceError(
      502,
      'PARSE_FAILURE',
      'Model output did not contain a valid JSON object.',
    );
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(candidateJson);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Syntax error';
    throw new GeminiServiceError(502, 'PARSE_FAILURE', `Invalid JSON syntax: ${detail}`);
  }

  const validated = schema.safeParse(parsedRaw);
  if (!validated.success) {
    const issues = validated.error.issues
      .slice(0, 3)
      .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
      .join('; ');
    throw new GeminiServiceError(502, 'PARSE_FAILURE', `JSON schema validation failed: ${issues}`);
  }

  return validated.data;
}

export async function parseModelJson<T extends z.ZodTypeAny>(params: {
  rawText: string;
  schema: T;
  repairFn?: (brokenText: string, failureReason: string) => Promise<string>;
}): Promise<z.infer<T>> {
  try {
    return parseModelJsonSync(params.rawText, params.schema);
  } catch (firstErr) {
    const reason = firstErr instanceof Error ? firstErr.message : 'Malformed JSON';
    if (!params.repairFn) {
      if (firstErr instanceof GeminiServiceError) throw firstErr;
      throw new GeminiServiceError(502, 'PARSE_FAILURE', reason);
    }

    const repairedText = await params.repairFn(params.rawText, reason);
    return parseModelJsonSync(repairedText, params.schema);
  }
}
