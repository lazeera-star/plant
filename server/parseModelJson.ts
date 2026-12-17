import { z } from 'zod';
import { GeminiServiceError } from './geminiErrors.ts';

/**
 * Strips ```json ... ``` or ``` ... ``` markdown fences around model output,
 * including when prose appears before or after the fenced block.
 */
export function stripCodeFences(raw: string): string {
  const trimmed = String(raw || '').replace(/^\uFEFF/, '').trim();
  const fullFenced = /^```(?:json|JSON)?\s*\n?([\s\S]*?)\n?```$/i.exec(trimmed);
  if (fullFenced) {
    return fullFenced[1].trim();
  }
  const embeddedJsonFence = /```(?:json|JSON)\s*\n?([\s\S]*?)\n?```/i.exec(trimmed);
  if (embeddedJsonFence) {
    return embeddedJsonFence[1].trim();
  }
  const embeddedGenericFence = /```\s*\n?([\s\S]*?)\n?```/.exec(trimmed);
  if (embeddedGenericFence && embeddedGenericFence[1].includes('{')) {
    return embeddedGenericFence[1].trim();
  }
  return trimmed
    .replace(/```(?:json|JSON)?/gi, '')
    .replace(/```/g, '')
    .trim();
}

/**
 * Extracts balanced `{ ... }` JSON object candidates from arbitrary text/prose,
 * respecting JSON string literals and escaped quotes.
 */
function extractBalancedJsonCandidates(text: string): string[] {
  const out: string[] = [];
  let idx = 0;

  while (idx < text.length) {
    const start = text.indexOf('{', idx);
    if (start === -1) break;

    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;

    for (let i = start; i < text.length; i++) {
      const ch = text[i];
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
          end = i;
          break;
        }
      }
    }

    if (end !== -1) {
      out.push(text.slice(start, end + 1));
      idx = end + 1;
    } else {
      break;
    }
  }

  return out;
}

export function extractFirstBalancedJsonObject(raw: string): string | null {
  const cleaned = stripCodeFences(raw);
  const fencedCandidates = extractBalancedJsonCandidates(cleaned);
  if (fencedCandidates.length > 0) {
    return fencedCandidates[0];
  }
  const rawCandidates = extractBalancedJsonCandidates(String(raw || ''));
  return rawCandidates[0] ?? null;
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

function repairCommonJsonSyntaxIssues(jsonText: string): string {
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < jsonText.length; i++) {
    const ch = jsonText[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
      } else if (ch === '\\') {
        out += ch;
        escaped = true;
      } else if (ch === '"') {
        inString = false;
        out += ch;
      } else if (ch === '\n') {
        out += '\\n';
      } else if (ch === '\r') {
        out += '\\r';
      } else if (ch === '\t') {
        out += '\\t';
      } else {
        out += ch;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === ',') {
      let j = i + 1;
      while (j < jsonText.length && /\s/.test(jsonText[j])) {
        j += 1;
      }
      if (j < jsonText.length && (jsonText[j] === '}' || jsonText[j] === ']')) {
        continue;
      }
    }

    out += ch;
  }

  return out;
}

function tryParseJsonCandidate(candidateJson: string): unknown {
  try {
    return JSON.parse(candidateJson);
  } catch {
    return JSON.parse(repairCommonJsonSyntaxIssues(candidateJson));
  }
}

export function parseModelJsonSync<T extends z.ZodTypeAny>(
  rawText: string,
  schema: T,
): z.infer<T> {
  const trimmed = String(rawText || '').replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    throw new GeminiServiceError(502, 'EMPTY_RESPONSE', 'Model returned an empty response.');
  }

  const cleaned = stripCodeFences(trimmed);
  const candidates = [
    ...extractBalancedJsonCandidates(cleaned),
    ...(cleaned !== trimmed ? extractBalancedJsonCandidates(trimmed) : []),
  ];
  const uniqueCandidates = Array.from(new Set(candidates));

  if (uniqueCandidates.length === 0) {
    throw new GeminiServiceError(
      502,
      'PARSE_FAILURE',
      'Model output did not contain a valid JSON object.',
    );
  }

  let parsedRaw: unknown;
  let parsedOk = false;
  let lastSyntaxErr: unknown = null;

  for (const candidate of uniqueCandidates) {
    try {
      parsedRaw = tryParseJsonCandidate(candidate);
      parsedOk = true;
      break;
    } catch (err) {
      lastSyntaxErr = err;
    }
  }

  if (!parsedOk) {
    const detail = lastSyntaxErr instanceof Error ? lastSyntaxErr.message : 'Syntax error';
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
