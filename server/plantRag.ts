import crypto from 'node:crypto';
import { BoundedTtlCache } from './boundedCache.ts';
import {
  embedTextWithGemini,
  GEMINI_EMBEDDING_DIMENSIONS,
} from './geminiConfig.ts';
import { sanitizeText } from './security.ts';

export interface RagPlantInput {
  id?: string;
  commonName: string;
  scientificName?: string;
  location?: string;
  indoorOutdoor?: string;
  lastWateredDate?: string;
  wateringIntervalDays?: number;
  sunlight?: string;
  soilType?: string;
  wateringGuidance?: string;
  notes?: string;
  toxicityWarnings?: string[];
}

export interface RagTaskInput {
  plantId?: string;
  plantName: string;
  taskType: string;
  scheduledDate: string;
  recommendedTime?: string;
  status: string;
  instructions?: string;
}

export interface RagHealthInput {
  id?: string;
  plantId?: string;
  plantName?: string;
  eventDate?: string;
  issueType?: string;
  severity?: string;
  description: string;
  resolved?: boolean;
}

export interface RagScanInput {
  id?: string;
  plantId?: string;
  mode?: 'identify' | 'diagnose';
  commonName: string;
  scientificName?: string;
  likelyIssue?: string;
  severity?: string;
  suggestedLocation?: string;
  explanation?: string;
  createdAt?: string;
}

export type PlantChunkType =
  | 'plant_profile'
  | 'care_schedule'
  | 'scan_diagnosis'
  | 'watering_notes';

export interface PlantChunkMetadata {
  commonName: string;
  scientificName?: string;
  room?: string;
  chunkType: PlantChunkType;
  contentHash: string;
  updatedAt: string;
}

export interface PlantKnowledgeChunkDraft {
  plantId: string;
  content: string;
  metadata: PlantChunkMetadata;
}

export interface MatchedPlantChunk {
  id: string;
  plantId: string;
  content: string;
  metadata: Partial<PlantChunkMetadata> & Record<string, unknown>;
  similarity: number;
}

export type RagStorageMode = 'supabase_pgvector' | 'memory_vector_fallback' | 'context_fallback';

export interface RagIndexSummary {
  indexedCount: number;
  skippedCount: number;
  totalChunks: number;
  storage: 'supabase_pgvector' | 'memory_vector_fallback';
  embeddingModel?: string;
}

export interface RagRetrievalResult {
  matches: MatchedPlantChunk[];
  storage: RagStorageMode;
  embeddingModel?: string;
  pgvectorAvailable: boolean;
}

interface StoredVectorChunk {
  id: string;
  userId: string;
  plantId: string;
  content: string;
  metadata: PlantChunkMetadata;
  embedding: number[];
}

// Per-user bounded in-memory vector store (strictly isolated by userId) used as a cache
// and seamless fallback when the Supabase pgvector table/RPC has not been created yet.
const RAG_MEMORY_TTL_MS = 6 * 60 * 60 * 1000;
const userVectorMemory = new BoundedTtlCache<string, StoredVectorChunk[]>({
  maxEntries: 200,
  defaultTtlMs: RAG_MEMORY_TTL_MS,
});
// Tracks last Supabase-persisted content hashes per plantId so unchanged plants are skipped
const lastSyncedPlantHashes = new BoundedTtlCache<string, Map<string, string>>({
  maxEntries: 200,
  defaultTtlMs: RAG_MEMORY_TTL_MS,
});

export function clearRagMemoryStore(): void {
  userVectorMemory.clear();
  lastSyncedPlantHashes.clear();
}

function buildPlantSignatureMap(chunks: StoredVectorChunk[]): Map<string, string> {
  const byPlant = new Map<string, string[]>();
  for (const c of chunks) {
    const list = byPlant.get(c.plantId) || [];
    list.push(c.metadata.contentHash);
    byPlant.set(c.plantId, list);
  }
  const out = new Map<string, string>();
  for (const [plantId, hashes] of byPlant.entries()) {
    out.set(plantId, hashes.sort().join(','));
  }
  return out;
}

function getSupabaseServerCreds(): { url: string; anonKey: string } | null {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '').trim();
  if (!url || !anonKey || !/^https?:\/\//i.test(url)) return null;
  return { url, anonKey };
}

function hashChunkContent(plantId: string, chunkType: string, content: string): string {
  return crypto
    .createHash('sha256')
    .update(`${plantId}|${chunkType}|${content}`)
    .digest('hex')
    .slice(0, 24);
}

export function formatPgVector(values: number[]): string {
  return `[${values.map((v) => (Number.isFinite(v) ? Number(v.toFixed(6)) : 0)).join(',')}]`;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom > 0 ? dot / denom : 0;
}

/**
 * Converts a user's plants, care schedules, watering notes, health logs,
 * and scan diagnoses into normalized RAG chunks ready for 768-dim Gemini embedding.
 */
export function buildPlantKnowledgeChunks(params: {
  plants?: RagPlantInput[];
  tasks?: RagTaskInput[];
  healthHistory?: RagHealthInput[];
  plantScans?: RagScanInput[];
}): PlantKnowledgeChunkDraft[] {
  const drafts: PlantKnowledgeChunkDraft[] = [];
  const nowIso = new Date().toISOString();
  const plants = (params.plants || []).slice(0, 40);
  const tasks = (params.tasks || []).slice(0, 60);
  const healthHistory = (params.healthHistory || []).slice(0, 30);
  const plantScans = (params.plantScans || []).slice(0, 20);

  const plantNameLookup = new Map<string, { commonName: string; scientificName?: string; room?: string }>();

  for (let idx = 0; idx < plants.length; idx++) {
    const p = plants[idx];
    const commonName = sanitizeText(p.commonName, 120);
    if (!commonName) continue;
    const scientificName = sanitizeText(p.scientificName, 140) || undefined;
    const room = sanitizeText(p.location, 100) || undefined;
    const plantId = sanitizeText(p.id, 80) || `plant_${commonName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${idx}`;

    plantNameLookup.set(plantId, { commonName, scientificName, room });

    const relatedTasks = tasks.filter(
      (t) =>
        (t.plantId && t.plantId === plantId) ||
        t.plantName.toLowerCase().trim() === commonName.toLowerCase().trim(),
    );

    const profileParts = [
      `Plant: ${commonName}${scientificName ? ` (${scientificName})` : ''}.`,
      room ? `Location / Room: ${room}${p.indoorOutdoor ? ` (${p.indoorOutdoor})` : ''}.` : '',
      p.wateringIntervalDays
        ? `Watering schedule: every ${p.wateringIntervalDays} days${p.lastWateredDate ? `, last watered on ${p.lastWateredDate}` : ''}.`
        : p.lastWateredDate
        ? `Last watered on ${p.lastWateredDate}.`
        : '',
      p.sunlight ? `Light requirement: ${sanitizeText(p.sunlight, 140)}.` : '',
      p.soilType ? `Soil preference: ${sanitizeText(p.soilType, 140)}.` : '',
      p.wateringGuidance ? `Watering tip: ${sanitizeText(p.wateringGuidance, 220)}.` : '',
      p.notes ? `Caretaker notes: ${sanitizeText(p.notes, 260)}.` : '',
      Array.isArray(p.toxicityWarnings) && p.toxicityWarnings.length > 0
        ? `Safety notes: ${p.toxicityWarnings.slice(0, 2).map((w) => sanitizeText(w, 120)).join('; ')}.`
        : '',
    ].filter(Boolean);

    const profileContent = profileParts.join(' ');
    drafts.push({
      plantId,
      content: profileContent,
      metadata: {
        commonName,
        scientificName,
        room,
        chunkType: 'plant_profile',
        contentHash: hashChunkContent(plantId, 'plant_profile', profileContent),
        updatedAt: nowIso,
      },
    });

    if (relatedTasks.length > 0) {
      const taskLines = relatedTasks.slice(0, 5).map((t) => {
        const instr = t.instructions ? ` (${sanitizeText(t.instructions, 120)})` : '';
        return `${t.taskType} on ${t.scheduledDate}${t.recommendedTime ? ` at ${t.recommendedTime}` : ''} [${t.status}]${instr}`;
      });
      const scheduleContent = `Care schedule for ${commonName}${room ? ` in ${room}` : ''}: ${taskLines.join('; ')}.`;
      drafts.push({
        plantId,
        content: scheduleContent,
        metadata: {
          commonName,
          scientificName,
          room,
          chunkType: 'care_schedule',
          contentHash: hashChunkContent(plantId, 'care_schedule', scheduleContent),
          updatedAt: nowIso,
        },
      });
    }
  }

  for (let idx = 0; idx < healthHistory.length; idx++) {
    const h = healthHistory[idx];
    const desc = sanitizeText(h.description, 300);
    if (!desc) continue;
    const plantId = sanitizeText(h.plantId, 80) || `health_${idx}`;
    const info = plantNameLookup.get(plantId);
    const commonName = sanitizeText(h.plantName, 120) || info?.commonName || 'Garden plant';
    const content = [
      `Health & watering observation for ${commonName}${info?.room ? ` (${info.room})` : ''}:`,
      h.issueType ? `Issue type: ${sanitizeText(h.issueType, 60)}.` : '',
      h.severity ? `Severity: ${sanitizeText(h.severity, 30)}.` : '',
      h.eventDate ? `Date: ${sanitizeText(h.eventDate, 30)}.` : '',
      `Details: ${desc}.`,
      h.resolved ? 'Status: resolved.' : 'Status: active / monitoring.',
    ]
      .filter(Boolean)
      .join(' ');

    drafts.push({
      plantId,
      content,
      metadata: {
        commonName,
        scientificName: info?.scientificName,
        room: info?.room,
        chunkType: 'watering_notes',
        contentHash: hashChunkContent(plantId, 'watering_notes', content),
        updatedAt: nowIso,
      },
    });
  }

  for (let idx = 0; idx < plantScans.length; idx++) {
    const s = plantScans[idx];
    const commonName = sanitizeText(s.commonName, 120);
    const likelyIssue = sanitizeText(s.likelyIssue, 160);
    const explanation = sanitizeText(s.explanation, 280);
    if (!commonName && !likelyIssue && !explanation) continue;
    const plantId = sanitizeText(s.plantId, 80) || sanitizeText(s.id, 80) || `scan_${idx}`;
    const info = plantNameLookup.get(plantId);
    const label = commonName || info?.commonName || 'Scanned plant';
    const content = [
      `Camera ${s.mode === 'diagnose' ? 'health diagnosis' : 'scan'} for ${label}${s.scientificName ? ` (${sanitizeText(s.scientificName, 120)})` : ''}:`,
      likelyIssue ? `Detected issue: ${likelyIssue}${s.severity ? ` (${s.severity} severity)` : ''}.` : '',
      s.suggestedLocation ? `Suggested placement: ${sanitizeText(s.suggestedLocation, 100)}.` : '',
      explanation ? `Summary: ${explanation}.` : '',
    ]
      .filter(Boolean)
      .join(' ');

    drafts.push({
      plantId,
      content,
      metadata: {
        commonName: label,
        scientificName: sanitizeText(s.scientificName, 120) || info?.scientificName,
        room: sanitizeText(s.suggestedLocation, 100) || info?.room,
        chunkType: 'scan_diagnosis',
        contentHash: hashChunkContent(plantId, 'scan_diagnosis', content),
        updatedAt: nowIso,
      },
    });
  }

  return drafts.slice(0, 60);
}

/**
 * Indexes a user's plant chunks using Gemini embeddings (`GEMINI_API_KEY`) and
 * writes them to Supabase `public.plant_knowledge_chunks` (RLS auth.uid() = user_id),
 * falling back cleanly to the user-scoped in-memory vector store if pgvector table is not yet created.
 */
export async function indexUserPlantChunks(params: {
  userId: string;
  authHeader?: string;
  plants?: RagPlantInput[];
  tasks?: RagTaskInput[];
  healthHistory?: RagHealthInput[];
  plantScans?: RagScanInput[];
}): Promise<RagIndexSummary> {
  const drafts = buildPlantKnowledgeChunks(params);
  if (drafts.length === 0) {
    return {
      indexedCount: 0,
      skippedCount: 0,
      totalChunks: 0,
      storage: 'memory_vector_fallback',
    };
  }

  const existingMem = userVectorMemory.get(params.userId) || [];
  const existingByHash = new Map(existingMem.map((c) => [c.metadata.contentHash, c]));

  const nextChunks: StoredVectorChunk[] = [];
  let indexedCount = 0;
  let skippedCount = 0;
  let embeddingModel: string | undefined;

  for (const draft of drafts) {
    const cached = existingByHash.get(draft.metadata.contentHash);
    if (cached && cached.embedding.length === GEMINI_EMBEDDING_DIMENSIONS) {
      nextChunks.push({
        ...cached,
        content: draft.content,
        metadata: draft.metadata,
      });
      skippedCount += 1;
      continue;
    }

    try {
      const emb = await embedTextWithGemini({
        text: draft.content,
        taskType: 'RETRIEVAL_DOCUMENT',
        title: draft.metadata.commonName,
        deadlineMs: 12_000,
      });
      embeddingModel = emb.model;
      nextChunks.push({
        id: crypto.randomUUID(),
        userId: params.userId,
        plantId: draft.plantId,
        content: draft.content,
        metadata: draft.metadata,
        embedding: emb.values,
      });
      indexedCount += 1;
    } catch (embedErr) {
      console.info(
        '[PlantRAG] Embedding paused mid-index (keeping existing/partial vectors):',
        embedErr instanceof Error ? embedErr.message : String(embedErr),
      );
      break;
    }
  }

  userVectorMemory.set(params.userId, nextChunks, RAG_MEMORY_TTL_MS);

  // Persist to Supabase pgvector `public.plant_knowledge_chunks` incrementally by changed/removed plant_id
  const creds = getSupabaseServerCreds();
  if (creds && params.authHeader) {
    const nextSignatures = buildPlantSignatureMap(nextChunks);
    const prevSignatures = lastSyncedPlantHashes.get(params.userId);

    const changedPlantIds = new Set<string>();
    const removedPlantIds = new Set<string>();

    if (!prevSignatures) {
      for (const plantId of nextSignatures.keys()) {
        changedPlantIds.add(plantId);
      }
    } else {
      for (const [plantId, sig] of nextSignatures.entries()) {
        if (prevSignatures.get(plantId) !== sig) {
          changedPlantIds.add(plantId);
        }
      }
      for (const prevPlantId of prevSignatures.keys()) {
        if (!nextSignatures.has(prevPlantId)) {
          removedPlantIds.add(prevPlantId);
        }
      }
    }

    // Fast path: everything already synced to Supabase — skip redundant DB round-trips
    if (prevSignatures && changedPlantIds.size === 0 && removedPlantIds.size === 0) {
      return {
        indexedCount,
        skippedCount,
        totalChunks: nextChunks.length,
        storage: 'supabase_pgvector',
        embeddingModel,
      };
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);
      const headers = {
        apikey: creds.anonKey,
        Authorization: params.authHeader,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };

      const plantsToDelete = Array.from(new Set([...changedPlantIds, ...removedPlantIds]));
      const deleteUrl = !prevSignatures
        ? `${creds.url}/rest/v1/plant_knowledge_chunks?user_id=eq.${encodeURIComponent(params.userId)}`
        : `${creds.url}/rest/v1/plant_knowledge_chunks?user_id=eq.${encodeURIComponent(
            params.userId,
          )}&plant_id=in.(${encodeURIComponent(
            plantsToDelete.map((id) => `"${id.replace(/"/g, '')}"`).join(','),
          )})`;

      const delResp = await fetch(deleteUrl, {
        method: 'DELETE',
        headers,
        signal: controller.signal,
      });

      if (delResp.ok || delResp.status === 204) {
        const chunksToInsert = !prevSignatures
          ? nextChunks
          : nextChunks.filter((c) => changedPlantIds.has(c.plantId));

        let writeOk = true;
        if (chunksToInsert.length > 0) {
          const rows = chunksToInsert.map((c) => ({
            id: c.id,
            user_id: params.userId,
            plant_id: c.plantId,
            content: c.content,
            metadata: c.metadata,
            embedding: formatPgVector(c.embedding),
            updated_at: c.metadata.updatedAt,
          }));

          const insResp = await fetch(`${creds.url}/rest/v1/plant_knowledge_chunks`, {
            method: 'POST',
            headers: {
              ...headers,
              Prefer: 'return=minimal',
            },
            body: JSON.stringify(rows),
            signal: controller.signal,
          });
          writeOk = insResp.ok || insResp.status === 201;
        }
        clearTimeout(timer);

        if (writeOk) {
          lastSyncedPlantHashes.set(params.userId, nextSignatures, RAG_MEMORY_TTL_MS);
          return {
            indexedCount,
            skippedCount,
            totalChunks: nextChunks.length,
            storage: 'supabase_pgvector',
            embeddingModel,
          };
        }
      } else {
        clearTimeout(timer);
      }
    } catch (err) {
      console.info(
        '[PlantRAG] Supabase pgvector write skipped (using memory vector fallback):',
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  return {
    indexedCount,
    skippedCount,
    totalChunks: nextChunks.length,
    storage: 'memory_vector_fallback',
    embeddingModel,
  };
}

function keywordFallbackRetrieve(params: {
  query: string;
  plants?: RagPlantInput[];
  tasks?: RagTaskInput[];
  healthHistory?: RagHealthInput[];
  plantScans?: RagScanInput[];
  topK: number;
}): MatchedPlantChunk[] {
  const drafts = buildPlantKnowledgeChunks(params);
  if (drafts.length === 0) return [];
  const tokens = params.query
    .toLowerCase()
    .split(/[^a-z0-9\u0900-\u097f]+/i)
    .filter((t) => t.length >= 2);

  const scored = drafts.map((d, idx) => {
    const lower = d.content.toLowerCase();
    let hits = 0;
    for (const tok of tokens) {
      if (lower.includes(tok)) hits += 1;
    }
    const similarity = tokens.length > 0 ? Math.min(0.89, 0.25 + (hits / tokens.length) * 0.65) : 0.35;
    return {
      id: `ctx_${idx}`,
      plantId: d.plantId,
      content: d.content,
      metadata: d.metadata as unknown as Record<string, unknown>,
      similarity,
      hits,
    };
  });

  scored.sort((a, b) => b.hits - a.hits || b.similarity - a.similarity);
  return scored.slice(0, params.topK).map(({ hits: _hits, ...rest }) => rest);
}

/**
 * Retrieves the top matching plant knowledge chunks for a user question:
 * 1. Syncs/indexes any updated user plants into Gemini 768-dim vectors.
 * 2. Calls Supabase `match_plant_chunks` RPC (pgvector cosine similarity with RLS).
 * 3. Falls back cleanly to in-memory 768-dim cosine similarity if pgvector RPC isn't provisioned yet.
 * 4. Falls back cleanly to lexical matching if Gemini embeddings are temporarily overloaded.
 */
export async function retrievePlantRagContext(params: {
  userId: string;
  authHeader?: string;
  query: string;
  plants?: RagPlantInput[];
  tasks?: RagTaskInput[];
  healthHistory?: RagHealthInput[];
  plantScans?: RagScanInput[];
  topK?: number;
  threshold?: number;
}): Promise<RagRetrievalResult> {
  const topK = Math.max(1, Math.min(10, params.topK ?? 5));
  const threshold = params.threshold ?? 0.28;
  const cleanQuery = sanitizeText(params.query, 1000);

  if (!cleanQuery) {
    return {
      matches: [],
      storage: 'context_fallback',
      pgvectorAvailable: false,
    };
  }

  try {
    // 1. Ensure latest plant chunks are indexed (fast hash-skip for unchanged plants)
    const hasIncomingContext =
      (params.plants && params.plants.length > 0) ||
      (params.healthHistory && params.healthHistory.length > 0) ||
      (params.plantScans && params.plantScans.length > 0);

    if (hasIncomingContext) {
      await indexUserPlantChunks({
        userId: params.userId,
        authHeader: params.authHeader,
        plants: params.plants,
        tasks: params.tasks,
        healthHistory: params.healthHistory,
        plantScans: params.plantScans,
      });
    }

    // 2. Embed the user's chat question with Gemini embeddings
    const queryEmb = await embedTextWithGemini({
      text: cleanQuery,
      taskType: 'RETRIEVAL_QUERY',
      deadlineMs: 10_000,
    });

    // 3. Query Supabase `match_plant_chunks` pgvector RPC first
    const creds = getSupabaseServerCreds();
    if (creds && params.authHeader) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4500);
        const rpcResp = await fetch(`${creds.url}/rest/v1/rpc/match_plant_chunks`, {
          method: 'POST',
          headers: {
            apikey: creds.anonKey,
            Authorization: params.authHeader,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            query_embedding: formatPgVector(queryEmb.values),
            match_threshold: threshold,
            match_count: topK,
          }),
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (rpcResp.ok) {
          const rows = (await rpcResp.json()) as Array<{
            id?: string;
            plant_id?: string;
            content?: string;
            metadata?: Record<string, unknown>;
            similarity?: number;
          }>;
          if (Array.isArray(rows)) {
            const matches: MatchedPlantChunk[] = rows
              .filter((r) => typeof r.content === 'string' && r.content.trim().length > 0)
              .map((r, idx) => ({
                id: String(r.id || `pg_${idx}`),
                plantId: String(r.plant_id || ''),
                content: String(r.content || ''),
                metadata: r.metadata && typeof r.metadata === 'object' ? r.metadata : {},
                similarity: Number(r.similarity || 0),
              }));
            return {
              matches,
              storage: 'supabase_pgvector',
              embeddingModel: queryEmb.model,
              pgvectorAvailable: true,
            };
          }
        }
      } catch (rpcErr) {
        console.info(
          '[PlantRAG] Supabase match_plant_chunks RPC unavailable, using memory vector search:',
          rpcErr instanceof Error ? rpcErr.message : String(rpcErr),
        );
      }
    }

    // 4. Cosine similarity over user's 768-dim Gemini embeddings in memory
    const stored = userVectorMemory.get(params.userId) || [];
    const ranked = stored
      .map((chunk) => ({
        id: chunk.id,
        plantId: chunk.plantId,
        content: chunk.content,
        metadata: chunk.metadata as unknown as Record<string, unknown>,
        similarity: cosineSimilarity(queryEmb.values, chunk.embedding),
      }))
      .filter((c) => c.similarity >= threshold)
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, topK);

    // If threshold filtered everything out but user has plants, include top 2 closest for grounding
    const finalMatches =
      ranked.length > 0
        ? ranked
        : stored
            .map((chunk) => ({
              id: chunk.id,
              plantId: chunk.plantId,
              content: chunk.content,
              metadata: chunk.metadata as unknown as Record<string, unknown>,
              similarity: cosineSimilarity(queryEmb.values, chunk.embedding),
            }))
            .sort((a, b) => b.similarity - a.similarity)
            .slice(0, Math.min(2, topK));

    return {
      matches: finalMatches,
      storage: 'memory_vector_fallback',
      embeddingModel: queryEmb.model,
      pgvectorAvailable: false,
    };
  } catch (err) {
    console.info(
      '[PlantRAG] Embedding retrieval degraded to lexical garden context:',
      err instanceof Error ? err.message : String(err),
    );
    return {
      matches: keywordFallbackRetrieve({
        query: cleanQuery,
        plants: params.plants,
        tasks: params.tasks,
        healthHistory: params.healthHistory,
        plantScans: params.plantScans,
        topK,
      }),
      storage: 'context_fallback',
      pgvectorAvailable: false,
    };
  }
}
