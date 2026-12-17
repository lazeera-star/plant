import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  diagnoseZodSchema,
  identifyStep3aZodSchema,
  normalizeDiagnosisPayload,
  normalizeIdentificationPayload,
} from '../server/vision.ts';
import { parseModelJsonSync } from '../server/parseModelJson.ts';
import {
  lookupSeededPlantCatalogRow,
  matchPlantCatalogEntry,
} from '../server/supabaseCache.ts';
import {
  isValidImageUpload,
  stripBase64DataUrlHeader,
} from '../server/security.ts';
import {
  captureVideoFrame,
  parseValidatedDataUrl,
} from '../src/lib/imageUtils.ts';

describe('Vision Identification & Disease/Deficiency Normalization', () => {
  it('strips data:image/jpeg;base64, headers before server validation and inlineData pass-through', () => {
    const raw = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';
    const stripped = stripBase64DataUrlHeader(raw);
    expect(stripped).toBe('/9j/4AAQSkZJRgABAQAAAQABAAD/');
    expect(stripped.startsWith('data:')).toBe(false);
    expect(isValidImageUpload('image/jpeg', raw)).toBe(true);
    expect(isValidImageUpload('image/jpeg', stripped)).toBe(true);
  });

  it('validates client data URLs by actual MIME and rejects zero-dimension or unready video feeds', () => {
    const parsedPng = parseValidatedDataUrl(
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dcAAAAASUVORK5CYII=',
    );
    expect(parsedPng).not.toBeNull();
    expect(parsedPng?.mimeType).toBe('image/png');
    expect(parsedPng?.bytes).toBeGreaterThan(0);

    expect(parseValidatedDataUrl('data:image/jpeg;base64,abc')).toBeNull();
    expect(parseValidatedDataUrl('data:text/plain;base64,aGVsbG8gd29ybGQhIQ==')).toBeNull();

    const unreadyVideo = {
      readyState: 1,
      videoWidth: 0,
      videoHeight: 0,
    } as unknown as HTMLVideoElement;
    expect(() => captureVideoFrame(unreadyVideo)).toThrow(/warming up/i);
  });

  it('parses fenced Gemini JSON with trailing commas and handles string booleans safely', () => {
    const raw = `Here is the identification:\n\`\`\`json
{
  "isPlantDetected": "false",
  "identified": "false",
  "confidence": 0.12,
  "explanation": "Coffee mug on a desk.",
}
\`\`\``;
    const parsed = parseModelJsonSync(raw, z.record(z.string(), z.unknown()));
    expect(parsed.explanation).toBe('Coffee mug on a desk.');

    const normalized = normalizeIdentificationPayload(parsed, 'gemini-4-hydrogen');
    expect(normalized.isPlantDetected).toBe(false);
    expect(normalized.identified).toBe(false);

    const omittedIdentified = normalizeIdentificationPayload(
      {
        isPlantDetected: true,
        commonName: 'Holy Basil',
        scientificName: 'Ocimum tenuiflorum',
        confidence: 0.89,
      },
      'gemini-4-hydrogen',
    );
    expect(omittedIdentified.identified).toBe(true);
  });

  it('survives stray braces in prose, raw newlines inside JSON strings, null fields, and float/zero numbers', () => {
    const messyIdentify = `\uFEFFNote {draft example only}:\n\`\`\`json
{
  "isPlantDetected": true,
  "identified": true,
  "plant_name": null,
  "commonName": "Tulsi (Holy Basil)",
  "localizedCommonName": null,
  "scientificName": "Ocimum tenuiflorum",
  "family": null,
  "confidence": "91%",
  "watering_frequency_days": 3.4,
  "candidates": [
    null,
    {
      "commonName": "Tulsi",
      "localizedCommonName": null,
      "scientificName": "Ocimum tenuiflorum",
      "confidence": 91,
      "reason": null
    }
  ],
  "warnings": null,
  "explanation": "Aromatic basil leaves
captured in natural light.",
}
\`\`\`
Let me know if you need anything else!`;

    const parsedId = parseModelJsonSync(messyIdentify, identifyStep3aZodSchema);
    const normId = normalizeIdentificationPayload(
      parsedId as unknown as Record<string, unknown>,
      'gemini-4-hydrogen',
    );
    expect(normId.identified).toBe(true);
    expect(normId.commonName).toBe('Tulsi (Holy Basil)');
    expect(normId.scientificName).toBe('Ocimum tenuiflorum');
    expect(normId.watering_frequency_days).toBe(3);
    expect(normId.candidates).toHaveLength(1);
    expect(normId.explanation).toContain('captured in natural light.');

    const messyDiagnose = `{"isPlantDetected":true,"issueDetected":"false","likelyIssue":null,"category":"healthy","confidence":0.95,"observations":null,"scheduleAdjustment":{"action":"adjust_sunlight","newWateringIntervalDays":0,"summary":"Move to brighter indirect light."},"summaryExplanation":null}`;
    const parsedDiag = parseModelJsonSync(messyDiagnose, diagnoseZodSchema);
    const normDiag = normalizeDiagnosisPayload(
      parsedDiag as unknown as Record<string, unknown>,
      'gemini-4-hydrogen',
    );
    expect(normDiag.isPlantDetected).toBe(true);
    expect(normDiag.issueDetected).toBe(false);
    expect(normDiag.scheduleAdjustment.action).toBe('adjust_sunlight');
    expect(normDiag.scheduleAdjustment.newWateringIntervalDays).toBeUndefined();
    expect(normDiag.scheduleAdjustment.summary).toBe('Move to brighter indirect light.');
  });

  it('matches plant_catalog entries by Latin name, common name, and Indian transliterations/aliases', async () => {
    const byTransliteration = lookupSeededPlantCatalogRow({
      commonName: 'Tulsi',
    });
    expect(byTransliteration?.scientific_name).toContain('Ocimum');

    const byHindiAlias = lookupSeededPlantCatalogRow({
      commonName: 'Kadi Patta',
      aliases: ['Curry Leaf'],
    });
    expect(byHindiAlias?.scientific_name).toContain('Murraya koenigii');

    const byScientific = await matchPlantCatalogEntry({
      commonName: 'Gudhal',
      scientificName: 'Hibiscus rosa-sinensis',
    });
    expect(byScientific?.source).toBe('seeded_plant_catalog');
    expect(byScientific?.row.common_name).toMatch(/Hibiscus/i);

    const byBitterGourdAlias = lookupSeededPlantCatalogRow({
      commonName: 'Karela',
    });
    expect(byBitterGourdAlias?.scientific_name).toContain('Momordica charantia');
  });

  it('normalizes high-confidence identification with structured care fields, background cues, and candidate list', () => {
    const normalized = normalizeIdentificationPayload(
      {
        isPlantDetected: true,
        identified: true,
        plant_name: 'Swiss Cheese Plant (Monstera deliciosa)',
        health_status: 'Healthy — Glossy fenestrated foliage with no pest signs',
        recommended_task: 'Water thoroughly',
        watering_frequency_days: 7,
        care_tips: 'Let top 2 inches dry between waterings and wipe dust off leaves.',
        commonName: 'Swiss Cheese Plant',
        localizedCommonName: 'Monstera',
        scientificName: 'Monstera deliciosa',
        family: 'Araceae',
        confidence: 0.92,
        candidates: [
          {
            commonName: 'Swiss Cheese Plant',
            localizedCommonName: 'Monstera',
            scientificName: 'Monstera deliciosa',
            confidence: 0.92,
            reason: 'Distinctive fenestrated leaves',
          },
          {
            commonName: 'Mini Monstera',
            scientificName: 'Rhaphidophora tetrasperma',
            confidence: 0.35,
            reason: 'Smaller split foliage',
          },
        ],
        careRequirements: {
          watering: 'Water when top 2 inches feel dry.',
          wateringIntervalDays: 7,
          sunlight: 'Bright indirect light',
          fertilizingIntervalDays: 30,
          pruningIntervalDays: 60,
          pestInspectionDays: 14,
        },
        backgroundHints: {
          detectedEnvironment: 'window',
          suggestedRoom: 'Living Room Window',
          windowProximity: 'near_window',
          lightEstimate: 'bright_indirect',
          observation: 'Filtered daylight coming from nearby window panes.',
        },
        warnings: ['Toxic to cats and dogs if ingested.'],
        explanation: 'Healthy Monstera specimen positioned near soft window daylight.',
      },
      'gemini-2.5-flash',
    );

    expect(normalized.isPlantDetected).toBe(true);
    expect(normalized.identified).toBe(true);
    expect(normalized.visionProvider).toBe('gemini-2.5-flash');
    expect(normalized.plant_name).toBe('Swiss Cheese Plant (Monstera deliciosa)');
    expect(normalized.health_status).toContain('Healthy');
    expect(normalized.recommended_task).toBe('Water thoroughly');
    expect(normalized.watering_frequency_days).toBe(7);
    expect(normalized.care_tips).toContain('top 2 inches');
    expect(normalized.backgroundHints.detectedEnvironment).toBe('window');
    expect(normalized.backgroundHints.suggestedRoom).toBe('Living Room Window');
    expect(normalized.candidates).toHaveLength(2);
    expect(normalized.careRequirements.wateringIntervalDays).toBe(7);
  });

  it('keeps top 3 candidates and retake tips on low-confidence scans without forcing a false match', () => {
    const lowConf = normalizeIdentificationPayload(
      {
        isPlantDetected: true,
        identified: true,
        commonName: 'Uncertain Aroid',
        scientificName: 'Philodendron sp.',
        confidence: 0.44,
        candidates: [
          { commonName: 'Heartleaf Philodendron', scientificName: 'Philodendron hederaceum', confidence: 0.44, reason: 'Leaf tip shape' },
          { commonName: 'Golden Pothos', scientificName: 'Epipremnum aureum', confidence: 0.39, reason: 'Trailing stem internodes' },
          { commonName: 'Brasil Philodendron', scientificName: 'Philodendron hederaceum var.', confidence: 0.28, reason: 'Variegated petiole' },
        ],
        retakeTips: ['Step closer in indirect daylight', 'Capture a flat upper leaf'],
      },
      'gemini-2.5-flash',
    );

    expect(lowConf.isPlantDetected).toBe(true);
    expect(lowConf.identified).toBe(false);
    expect(lowConf.candidates).toHaveLength(3);
    expect(lowConf.retakeTips.length).toBeGreaterThanOrEqual(2);
  });

  it('handles non-plant frames honestly', () => {
    const nonPlant = normalizeIdentificationPayload(
      {
        isPlantDetected: false,
        identified: false,
        confidence: 0.05,
        explanation: 'Only a wooden desk is visible.',
      },
      'gemini-2.5-flash',
    );

    expect(nonPlant.isPlantDetected).toBe(false);
    expect(nonPlant.identified).toBe(false);
    expect(nonPlant.candidates).toHaveLength(0);
  });

  it('normalizes disease diagnosis with step-by-step treatment plan and safe watering adjustment', () => {
    const diagnosis = normalizeDiagnosisPayload(
      {
        isPlantDetected: true,
        issueDetected: true,
        likelyIssue: 'Overwatering Root Stress & Fungus Gnats',
        category: 'overwatering',
        confidence: 0.87,
        severity: 'moderate',
        affectedArea: 'Lower leaves & wet topsoil',
        observations: ['Yellowing lower leaves', 'Soil surface remains saturated'],
        treatmentSteps: [
          { stepNumber: 1, title: 'Pause irrigation', action: 'Allow top 3 inches of potting mix to dry out.', timeframe: 'Today' },
          { stepNumber: 2, title: 'Inspect drainage holes', action: 'Empty saucer water and verify drainage.', timeframe: 'Today' },
        ],
        scheduleAdjustment: {
          action: 'reduce_watering',
          newWateringIntervalDays: 11,
          newPestInspectionDays: 4,
          summary: 'Extend watering interval from 7 to 11 days and check soil dryness twice weekly.',
        },
        summaryExplanation: 'Signs point to excess soil moisture slowing root oxygen uptake.',
      },
      'gemini-2.5-flash',
    );

    expect(diagnosis.issueDetected).toBe(true);
    expect(diagnosis.category).toBe('overwatering');
    expect(diagnosis.severity).toBe('moderate');
    expect(diagnosis.treatmentSteps).toHaveLength(2);
    expect(diagnosis.scheduleAdjustment.action).toBe('reduce_watering');
    expect(diagnosis.scheduleAdjustment.newWateringIntervalDays).toBe(11);
    expect(diagnosis.scheduleAdjustment.newPestInspectionDays).toBe(4);
  });
});
