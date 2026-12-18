import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const geminiMock = vi.hoisted(() => ({
  generateContent: vi.fn(),
  embedContent: vi.fn(),
}));

vi.mock('@google/genai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@google/genai')>();
  return {
    ...actual,
    GoogleGenAI: class MockGoogleGenAI {
      models = {
        generateContent: geminiMock.generateContent,
        embedContent: geminiMock.embedContent,
      };
    },
  };
});

import { createApp } from '../server.ts';
import {
  askPlantAssistant,
  clearServerExplainCache,
  explainSimplyWithGemini,
  stripMarkdownForSpeech,
} from '../server/gemini.ts';
import {
  configureGeminiRuntimeForTests,
  GEMINI_EMBEDDING_DIMENSIONS,
  GEMINI_MODELS,
  isSearchGroundingInCooldown,
  resetGeminiCircuitBreaker,
} from '../server/geminiConfig.ts';
import {
  buildPlantKnowledgeChunks,
  clearRagMemoryStore,
  cosineSimilarity,
  formatPgVector,
  indexUserPlantChunks,
  retrievePlantRagContext,
} from '../server/plantRag.ts';
import {
  getSpeechUnavailableMessage,
  selectBestSpeechVoice,
  splitTextForSpeech,
} from '../src/lib/voiceIntent.ts';

function makeDeterministicVector(seed: number, dim = GEMINI_EMBEDDING_DIMENSIONS): number[] {
  const arr: number[] = [];
  for (let i = 0; i < dim; i++) {
    arr.push(Math.sin((i + 1) * seed) * 0.5 + Math.cos((i + 3) * (seed + 1)) * 0.5);
  }
  return arr;
}

describe('Part 2: Supabase pgvector Schema & Allowed Env Vars', () => {
  it('defines vector extension, plant_knowledge_chunks(768) with RLS, and match_plant_chunks RPC', () => {
    const sql = fs.readFileSync(path.resolve(process.cwd(), 'docs/SUPABASE_SCHEMA.sql'), 'utf8');
    expect(sql).toContain('create extension if not exists vector;');
    expect(sql).toContain('create table if not exists public.plant_knowledge_chunks');
    expect(sql).toContain('embedding vector(768)');
    expect(sql).toContain('alter table public.plant_knowledge_chunks enable row level security;');
    expect(sql).toContain('using (auth.uid() = user_id)');
    expect(sql).toContain('with check (auth.uid() = user_id)');
    expect(sql).toContain('create or replace function public.match_plant_chunks');
    expect(sql).toContain('where c.user_id = auth.uid()');
  });

  it('keeps strictly the allowed env vars in .env.example and Free-Tier Gemini models', () => {
    const envExample = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf8');
    const keys = envExample
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#') && line.includes('='))
      .map((line) => line.split('=')[0].trim())
      .sort();

    expect(keys).toEqual([
      'APP_URL',
      'GEMINI_API_KEY',
      'PLANTNET_API_KEY',
      'SUPABASE_ANON_KEY',
      'SUPABASE_URL',
      'VITE_SUPABASE_ANON_KEY',
      'VITE_SUPABASE_URL',
    ]);

    expect(GEMINI_MODELS.multimodalChain).toEqual(['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
    expect(GEMINI_MODELS.textOnlyChain).toEqual(['gemini-4-hydrogen', 'gemini-3.5-flash-lite']);
    expect(GEMINI_EMBEDDING_DIMENSIONS).toBe(768);
  });
});

describe('Part 2: Voice Explainer & Browser SpeechSynthesis Helpers', () => {
  beforeEach(() => {
    process.env.GEMINI_API_KEY = 'test-gemini-key-1234567890';
    geminiMock.generateContent.mockReset();
    clearServerExplainCache();
    resetGeminiCircuitBreaker();
    configureGeminiRuntimeForTests({ sleep: async () => {}, random: () => 0.5 });
  });

  afterEach(() => {
    configureGeminiRuntimeForTests();
  });

  it('strips markdown, citations, and raw URLs for clean spoken output', () => {
    const raw =
      '## Root Rot\n**Check the roots** carefully [1]. See [this guide](https://example.com/guide) or https://rhs.org.uk/rot for more.\n- Trim mushy roots';
    const cleaned = stripMarkdownForSpeech(raw);
    expect(cleaned).not.toContain('**');
    expect(cleaned).not.toContain('##');
    expect(cleaned).not.toContain('https://');
    expect(cleaned).not.toContain('[1]');
    expect(cleaned).toContain('Check the roots carefully');
    expect(cleaned).toContain('Trim mushy roots');
  });

  it('routes /api/ai/explain through callGemini() with fallback to gemini-3.5-flash-lite in Hindi', async () => {
    const err503 = { status: 503, message: '503 UNAVAILABLE high demand' };
    geminiMock.generateContent
      .mockRejectedValueOnce(err503)
      .mockRejectedValueOnce(err503)
      .mockResolvedValueOnce({
        text: '**जड़ सड़न** तब होती है जब गमले में ज़्यादा पानी जमा रह जाता है। ऊपर की मिट्टी सूखने पर ही पानी दें।',
        candidates: [
          {
            groundingMetadata: {
              groundingChunks: [
                { web: { title: 'RHS Root Rot Guide', uri: 'https://www.rhs.org.uk/root-rot' } },
              ],
            },
          },
        ],
      });

    const result = await explainSimplyWithGemini({
      topic: 'Root rot',
      language: 'hi',
    });

    expect(result.model).toBe('gemini-3.5-flash-lite');
    expect(result.explanation).not.toContain('**');
    expect(result.explanation).toContain('जड़ सड़न');
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0].url).toBe('https://www.rhs.org.uk/root-rot');
  });

  it('chunks long EN and HI passages for Chrome speech bug and matches preferred voices', () => {
    const longHi =
      'तुलसी के पौधे को रोज़ सुबह 4 से 6 घंटे धूप चाहिए। गमले की मिट्टी हमेशा हल्की नम रखें लेकिन पानी जमा न होने दें। अगर पत्तियाँ पीली पड़ें तो पहले जड़ और जल निकासी की जांच करें। हर पंद्रह दिन में हल्की जैविक खाद देना अच्छा रहता है।';
    const chunks = splitTextForSpeech(longHi, 110);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks.every((c) => c.length <= 140)).toBe(true);

    const mockVoices = [
      { name: 'Google US English', lang: 'en-US' },
      { name: 'Google हिन्दी', lang: 'hi-IN' },
      { name: 'Samantha', lang: 'en-GB' },
    ] as unknown as SpeechSynthesisVoice[];

    expect(selectBestSpeechVoice(mockVoices, 'hi')?.lang).toBe('hi-IN');
    expect(selectBestSpeechVoice(mockVoices, 'en')?.lang).toBe('en-US');
    expect(getSpeechUnavailableMessage('en')).toContain('read the simple explanation');
    expect(getSpeechUnavailableMessage('hi')).toContain('सरल व्याख्या');
  });
});

describe('Part 2: True Vector RAG + Live Web Search Chatbot (/api/rag/index & /api/ai/chat)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.GEMINI_API_KEY = 'test-gemini-key-1234567890';
    process.env.SUPABASE_URL = 'https://example-project.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon-test-key-12345';
    geminiMock.generateContent.mockReset();
    geminiMock.embedContent.mockReset();
    clearRagMemoryStore();
    resetGeminiCircuitBreaker();
    configureGeminiRuntimeForTests({ sleep: async () => {}, random: () => 0.5 });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    configureGeminiRuntimeForTests();
  });

  it('builds plant chunks covering common/scientific names, rooms, care schedules, watering notes, and scan diagnoses', () => {
    const drafts = buildPlantKnowledgeChunks({
      plants: [
        {
          id: 'p1',
          commonName: 'Money Plant',
          scientificName: 'Epipremnum aureum',
          location: 'Living Room Shelf',
          wateringIntervalDays: 5,
          sunlight: 'Bright indirect light',
          notes: 'Leaves drooped once when left near AC vent',
        },
      ],
      tasks: [
        {
          plantId: 'p1',
          plantName: 'Money Plant',
          taskType: 'watering',
          scheduledDate: '2026-12-13',
          status: 'pending',
          instructions: 'Check top 2cm soil first',
        },
      ],
      healthHistory: [
        {
          id: 'h1',
          plantId: 'p1',
          issueType: 'wilting',
          severity: 'low',
          description: 'Slight yellowing on one lower leaf after monsoon humidity',
        },
      ],
      plantScans: [
        {
          id: 's1',
          plantId: 'p1',
          mode: 'diagnose',
          commonName: 'Money Plant',
          likelyIssue: 'Mild overwatering stress',
          severity: 'low',
          explanation: 'Allow topsoil to dry out for 2 extra days.',
        },
      ],
    });

    expect(drafts.map((d) => d.metadata.chunkType)).toEqual([
      'plant_profile',
      'care_schedule',
      'watering_notes',
      'scan_diagnosis',
    ]);
    expect(drafts[0].content).toContain('Money Plant');
    expect(drafts[0].content).toContain('Living Room Shelf');
    expect(drafts[3].content).toContain('Mild overwatering stress');
    expect(formatPgVector([0.1, -0.25, 0.5])).toBe('[0.1,-0.25,0.5]');
    expect(cosineSimilarity([1, 0, 0], [1, 0, 0])).toBeCloseTo(1, 5);
  });

  it('indexes plant chunks to Supabase pgvector and retrieves via match_plant_chunks RPC', async () => {
    const vecA = makeDeterministicVector(1);
    geminiMock.embedContent.mockResolvedValue({
      embeddings: [{ values: vecA }],
    });

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/rest/v1/plant_knowledge_chunks') && init?.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      if (url.includes('/rest/v1/plant_knowledge_chunks') && init?.method === 'POST') {
        return new Response('', { status: 201 });
      }
      if (url.includes('/rest/v1/rpc/match_plant_chunks')) {
        return new Response(
          JSON.stringify([
            {
              id: 'chunk-1',
              plant_id: 'p1',
              content: 'Plant: Tulsi (Ocimum tenuiflorum). Location / Room: Sunny Balcony.',
              metadata: {
                commonName: 'Tulsi',
                scientificName: 'Ocimum tenuiflorum',
                room: 'Sunny Balcony',
                chunkType: 'plant_profile',
              },
              similarity: 0.91,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('', { status: 404 });
    });

    const idxRes = await indexUserPlantChunks({
      userId: 'user-123',
      authHeader: 'Bearer test-jwt-token',
      plants: [
        {
          id: 'p1',
          commonName: 'Tulsi',
          scientificName: 'Ocimum tenuiflorum',
          location: 'Sunny Balcony',
          wateringIntervalDays: 2,
        },
      ],
    });
    expect(idxRes.storage).toBe('supabase_pgvector');
    expect(idxRes.indexedCount).toBe(1);

    const ragRes = await retrievePlantRagContext({
      userId: 'user-123',
      authHeader: 'Bearer test-jwt-token',
      query: 'How often should I water my Tulsi on the balcony?',
    });
    expect(ragRes.storage).toBe('supabase_pgvector');
    expect(ragRes.pgvectorAvailable).toBe(true);
    expect(ragRes.matches).toHaveLength(1);
    expect(ragRes.matches[0].metadata.commonName).toBe('Tulsi');
    expect(fetchMock).toHaveBeenCalled();
  });

  it('enforces auth on /api/ai/chat & /api/rag/index and returns RAG gardenContext badges + Google Search sources', async () => {
    const vec = makeDeterministicVector(3);
    geminiMock.embedContent.mockResolvedValue({
      embeddings: [{ values: vec }],
    });
    geminiMock.generateContent.mockResolvedValue({
      text: 'Your Snake Plant in the Bedroom likes dry soil between waterings. Check the top 3 cm before watering again.',
      candidates: [
        {
          groundingMetadata: {
            groundingChunks: [
              {
                web: {
                  title: 'Snake Plant Care Guide',
                  uri: 'https://www.missouribotanicalgarden.org/snake-plant',
                },
              },
            ],
          },
        },
      ],
    });

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/auth/v1/user')) {
        return new Response(
          JSON.stringify({ id: 'uid-rag-user', email: 'gardener@example.com' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/rest/v1/rpc/match_plant_chunks')) {
        return new Response(
          JSON.stringify([
            {
              id: 'c-snake',
              plant_id: 'plant-snake',
              content: 'Plant: Snake Plant (Dracaena trifasciata). Location / Room: Bedroom. Watering schedule: every 12 days.',
              metadata: {
                commonName: 'Snake Plant',
                scientificName: 'Dracaena trifasciata',
                room: 'Bedroom',
                chunkType: 'plant_profile',
              },
              similarity: 0.88,
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/rest/v1/plant_knowledge_chunks')) {
        return new Response('', { status: 201 });
      }
      return new Response('', { status: 404 });
    });

    const app = createApp();
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    try {
      // 1. Unauthenticated /api/ai/chat -> 401 JSON
      const unauth = await originalFetch(`http://127.0.0.1:${port}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'Water my snake plant?' }),
      });
      expect(unauth.status).toBe(401);

      // 2. Authenticated /api/ai/chat -> RAG badges + Google Search citations
      const okResp = await originalFetch(`http://127.0.0.1:${port}/api/ai/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-supabase-jwt',
        },
        body: JSON.stringify({
          question: 'When should I water my Snake Plant in the bedroom?',
          language: 'en',
          plantsContext: [
            {
              id: 'plant-snake',
              commonName: 'Snake Plant',
              scientificName: 'Dracaena trifasciata',
              location: 'Bedroom',
              wateringIntervalDays: 12,
            },
          ],
          tasksContext: [],
        }),
      });

      expect(okResp.status).toBe(200);
      const json = (await okResp.json()) as {
        ok: boolean;
        data?: {
          reply: string;
          sources: Array<{ title: string; url: string; publisher: string }>;
          gardenContext: Array<{ commonName: string; room?: string; chunkType: string }>;
          ragMeta: { usedVectorSearch: boolean; storage: string; matchedCount: number };
        };
      };
      expect(json.ok).toBe(true);
      expect(json.data?.reply).toContain('Snake Plant');
      expect(json.data?.sources).toHaveLength(1);
      expect(json.data?.sources[0].url).toBe('https://www.missouribotanicalgarden.org/snake-plant');
      expect(json.data?.gardenContext).toHaveLength(1);
      expect(json.data?.gardenContext[0].commonName).toBe('Snake Plant');
      expect(json.data?.gardenContext[0].room).toBe('Bedroom');
      expect(json.data?.ragMeta.usedVectorSearch).toBe(true);
      expect(json.data?.ragMeta.storage).toBe('supabase_pgvector');

      // Verify googleSearch tool was enabled in the Gemini call
      const lastCallArgs = geminiMock.generateContent.mock.calls.at(-1)?.[0] as {
        config?: { tools?: unknown[] };
      };
      expect(lastCallArgs?.config?.tools).toEqual([{ googleSearch: {} }]);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('falls back to ungrounded Gemini cleanly when googleSearch grounding returns 429 RESOURCE_EXHAUSTED', async () => {
    const quota429 = Object.assign(
      new Error('{"error":{"code":429,"message":"You exceeded your current quota","status":"RESOURCE_EXHAUSTED"}}'),
      { status: 429 },
    );

    geminiMock.generateContent
      .mockRejectedValueOnce(quota429) // primary with googleSearch
      .mockRejectedValueOnce(quota429) // flashLite with googleSearch
      .mockResolvedValueOnce({
        text: 'Let the top 2 inches of soil dry before watering your Snake Plant.',
      });

    const { explainSimplyWithGemini } = await import('../server/gemini.ts');
    const result = await explainSimplyWithGemini({
      topic: 'Snake Plant watering schedule',
      language: 'en',
    });

    expect(result.explanation).toContain('Snake Plant');
    expect(result.sources).toEqual([]);
    const finalCallArgs = geminiMock.generateContent.mock.calls.at(-1)?.[0] as {
      config?: { tools?: unknown[] };
    };
    expect(finalCallArgs?.config?.tools).toBeUndefined();
  });

  it('short-circuits duplicate googleSearch 429 on assistant_grounded_chat and remembers 30m cooldown', async () => {
    const quota429 = Object.assign(
      new Error('{"error":{"code":429,"message":"You exceeded your current quota","status":"RESOURCE_EXHAUSTED"}}'),
      { status: 429 },
    );

    geminiMock.generateContent
      .mockRejectedValueOnce(quota429) // primary with googleSearch -> triggers cooldown immediately
      .mockResolvedValueOnce({
        text: 'Water your Tulsi when the top 2 cm of soil feels dry.',
      }) // ungrounded fallback succeeds on call 2
      .mockResolvedValueOnce({
        text: 'Give Tulsi 4 to 6 hours of morning sun.',
      }); // next turn skips googleSearch altogether (call 3)

    const first = await askPlantAssistant({
      question: 'When should I water my Tulsi?',
      language: 'en',
      plantsContext: [
        {
          id: 'p1',
          commonName: 'Tulsi',
          scientificName: 'Ocimum tenuiflorum',
          location: 'Balcony',
          wateringIntervalDays: 2,
        },
      ],
      tasksContext: [],
    });

    expect(first.reply).toContain('Tulsi');
    expect(isSearchGroundingInCooldown()).toBe(true);
    expect(geminiMock.generateContent).toHaveBeenCalledTimes(2);

    const second = await askPlantAssistant({
      question: 'How much sun does Tulsi need?',
      language: 'en',
      plantsContext: [],
      tasksContext: [],
    });
    expect(second.reply).toContain('morning sun');
    expect(geminiMock.generateContent).toHaveBeenCalledTimes(3);
  });
});

