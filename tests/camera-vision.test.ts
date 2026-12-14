import { describe, expect, it } from 'vitest';
import {
  normalizeDiagnosisPayload,
  normalizeIdentificationPayload,
} from '../server/vision.ts';
import {
  isValidImageUpload,
  stripBase64DataUrlHeader,
} from '../server/security.ts';

describe('Vision Identification & Disease/Deficiency Normalization', () => {
  it('strips data:image/jpeg;base64, headers before server validation and inlineData pass-through', () => {
    const raw = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/';
    const stripped = stripBase64DataUrlHeader(raw);
    expect(stripped).toBe('/9j/4AAQSkZJRgABAQAAAQABAAD/');
    expect(stripped.startsWith('data:')).toBe(false);
    expect(isValidImageUpload('image/jpeg', raw)).toBe(true);
    expect(isValidImageUpload('image/jpeg', stripped)).toBe(true);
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
