import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'vitest';
import {
  addDays,
  generatePlantTasksForHorizon,
  getAvailableSlotsForDate,
  recalculatePendingTasksForRoutineChange,
} from '../src/lib/scheduler.ts';
import type { CareTask, Plant, PlantCareProfile, PlantHealthEntry, UserSchedule } from '../src/types.ts';
import {
  isSafePublicHttpUrl,
  isValidImageUpload,
} from '../server/security.ts';
import { revokeSessionsForUid, getRevocationCutoff } from '../server/auth.ts';
import { createApp } from '../server.ts';

const TEST_SPECIES_FIXTURES = [
  {
    commonName: 'Peace Lily',
    scientificName: 'Spathiphyllum wallisii',
    indoorOutdoor: 'indoor' as const,
    wateringIntervalDays: 5,
    wateringAmount: 'Water thoroughly when top 2-3 cm feels dry.',
    soilMoisturePreference: 'Evenly moist',
    sunlight: 'Bright indirect sunlight',
    fertilizingIntervalDays: 42,
    fertilizerType: 'Balanced liquid fertilizer',
    pruningIntervalDays: 30,
    pestInspectionDays: 14,
    humidity: '50%-65%',
    temperatureRange: '18C-27C',
    soilType: 'Peat-free aroid mix',
    suggestedLocation: 'Living Room Window',
  },
  {
    commonName: 'Monstera Deliciosa',
    scientificName: 'Monstera deliciosa',
    indoorOutdoor: 'indoor' as const,
    wateringIntervalDays: 8,
    wateringAmount: 'Water thoroughly once top 5 cm is dry.',
    soilMoisturePreference: 'Dry top layer',
    sunlight: 'Bright indirect sunlight',
    fertilizingIntervalDays: 30,
    fertilizerType: 'Balanced liquid fertilizer',
    pruningIntervalDays: 60,
    pestInspectionDays: 14,
    humidity: '55%-70%',
    temperatureRange: '18C-29C',
    soilType: 'Chunky bark mix',
    suggestedLocation: 'Near a Window',
  },
  {
    commonName: 'Snake Plant',
    scientificName: 'Dracaena trifasciata',
    indoorOutdoor: 'both' as const,
    wateringIntervalDays: 14,
    wateringAmount: 'Water sparingly after soil dries completely.',
    soilMoisturePreference: 'Dry between waterings',
    sunlight: 'Low to bright indirect light',
    fertilizingIntervalDays: 60,
    fertilizerType: 'Diluted cactus fertilizer',
    pruningIntervalDays: 90,
    pestInspectionDays: 21,
    humidity: '30%-50%',
    temperatureRange: '15C-30C',
    soilType: 'Fast-draining sandy mix',
    suggestedLocation: 'Bedroom',
  },
  {
    commonName: 'Holy Basil (Tulsi)',
    scientificName: 'Ocimum tenuiflorum',
    indoorOutdoor: 'outdoor' as const,
    wateringIntervalDays: 2,
    wateringAmount: 'Keep soil lightly moist in warm sun.',
    soilMoisturePreference: 'Consistently moist',
    sunlight: 'Full sunlight',
    fertilizingIntervalDays: 21,
    fertilizerType: 'Organic compost tea',
    pruningIntervalDays: 14,
    pestInspectionDays: 10,
    humidity: '40%-65%',
    temperatureRange: '20C-35C',
    soilType: 'Loamy garden soil',
    suggestedLocation: 'Balcony',
  },
];

function buildStudentSchedule(ownerId = 'user_test_1'): UserSchedule {
  return {
    ownerId,
    timezone: 'Asia/Kolkata',
    reminderMethod: 'in_app',
    unavailableDays: [],
    weekday: {
      wakeUpTime: '06:00',
      sleepTime: '22:30',
      workStartTime: '09:00',
      workEndTime: '16:00',
      lunchStartTime: '12:30',
      lunchEndTime: '13:15',
      preferredCareStart: '06:30',
      preferredCareEnd: '08:00',
      freePeriods: [
        { id: 'f1', slotType: 'free', startTime: '06:30', endTime: '08:00', label: 'Morning free' },
        { id: 'f2', slotType: 'free', startTime: '17:00', endTime: '19:00', label: 'Evening free' },
      ],
      busyPeriods: [],
    },
    weekend: {
      wakeUpTime: '07:30',
      sleepTime: '23:00',
      workStartTime: '11:00',
      workEndTime: '12:00',
      lunchStartTime: '13:00',
      lunchEndTime: '14:00',
      preferredCareStart: '08:00',
      preferredCareEnd: '09:30',
      freePeriods: [
        { id: 'w1', slotType: 'free', startTime: '08:00', endTime: '10:30', label: 'Weekend morning' },
      ],
      busyPeriods: [],
    },
  };
}

function presetToPlantAndProfile(presetIdx: number, id: string, today: string): { plant: Plant; profile: PlantCareProfile } {
  const p = TEST_SPECIES_FIXTURES[presetIdx];
  return {
    plant: {
      id,
      ownerId: 'user_test_1',
      commonName: p.commonName,
      scientificName: p.scientificName,
      confirmedLocation: p.suggestedLocation,
      indoorOutdoor: p.indoorOutdoor,
      growthStage: 'mature',
      lastWateredDate: addDays(today, -1),
      lastFertilizedDate: addDays(today, -5),
    },
    profile: {
      ownerId: 'user_test_1',
      plantId: id,
      wateringIntervalDays: p.wateringIntervalDays,
      wateringAmount: p.wateringAmount,
      soilMoisturePreference: p.soilMoisturePreference,
      sunlight: p.sunlight,
      fertilizingIntervalDays: p.fertilizingIntervalDays,
      fertilizerType: p.fertilizerType,
      pruningIntervalDays: p.pruningIntervalDays,
      pestInspectionDays: p.pestInspectionDays,
      humidity: p.humidity,
      temperatureRange: p.temperatureRange,
      soilType: p.soilType,
    },
  };
}

describe('PLANTIFY Scheduler, Security & API Core Tests', () => {
  it('passes scheduler differentiation, routine recalculation, health follow-ups, SSRF, and 401 gates', async () => {
  const today = '2026-11-24'; // Tuesday (weekday)
  const schedule = buildStudentSchedule();

  // 1. College hours excluded from available slots
  const weekdaySlots = getAvailableSlotsForDate(schedule, today);
  assert.ok(weekdaySlots.length >= 2, 'Expected morning and evening free slots');
  for (const s of weekdaySlots) {
    assert.ok(!(s.startTime >= '09:00' && s.endTime <= '16:00'), `Slot ${s.startTime}-${s.endTime} overlaps college hours`);
  }

  // 2. Different species get distinct schedules (no uniform daily watering)
  const peaceLily = presetToPlantAndProfile(0, 'p_lily', today); // 5d
  const snakePlant = presetToPlantAndProfile(2, 'p_snake', today); // 14d
  const tulsi = presetToPlantAndProfile(3, 'p_tulsi', today); // 2d outdoor

  const lilyTasks = generatePlantTasksForHorizon({
    ownerId: 'user_test_1',
    plant: peaceLily.plant,
    profile: peaceLily.profile,
    schedule,
    existingTasks: [],
    healthHistory: [],
    todayStr: today,
    horizonDays: 21,
  });
  const snakeTasks = generatePlantTasksForHorizon({
    ownerId: 'user_test_1',
    plant: snakePlant.plant,
    profile: snakePlant.profile,
    schedule,
    existingTasks: [],
    healthHistory: [],
    todayStr: today,
    horizonDays: 21,
  });
  const tulsiTasks = generatePlantTasksForHorizon({
    ownerId: 'user_test_1',
    plant: tulsi.plant,
    profile: tulsi.profile,
    schedule,
    existingTasks: [],
    healthHistory: [],
    todayStr: today,
    horizonDays: 21,
  });

  const lilyWatering = lilyTasks.filter((t) => t.taskType === 'watering');
  const snakeWatering = snakeTasks.filter((t) => t.taskType === 'watering');
  const tulsiWatering = tulsiTasks.filter((t) => t.taskType === 'watering');

  assert.ok(tulsiWatering.length > lilyWatering.length, 'Tulsi should require watering more often than Peace Lily');
  assert.ok(lilyWatering.length > snakeWatering.length, 'Peace Lily should require watering more often than Snake Plant');
  assert.equal(snakeWatering.length, 1, 'Snake Plant (14d) should only appear once within 21 days from -1d');

  // 3. Routine change recalculates pending tasks and preserves completed history
  const sampleTasks: CareTask[] = [
    {
      id: 't_pending',
      ownerId: 'user_test_1',
      plantId: 'p_lily',
      plantName: 'Peace Lily',
      taskType: 'watering',
      scheduledDate: today,
      recommendedTime: '06:30',
      estimatedMinutes: 10,
      instructions: 'Check topsoil',
      priority: 'high',
      status: 'pending',
      needsExternalHelp: false,
    },
    {
      id: 't_done',
      ownerId: 'user_test_1',
      plantId: 'p_lily',
      plantName: 'Peace Lily',
      taskType: 'watering',
      scheduledDate: addDays(today, -5),
      recommendedTime: '06:30',
      estimatedMinutes: 10,
      instructions: 'Check topsoil',
      priority: 'high',
      status: 'completed',
      needsExternalHelp: false,
    },
  ];

  const shiftedRoutine: UserSchedule = {
    ...schedule,
    weekday: {
      ...schedule.weekday,
      preferredCareStart: '17:30',
      preferredCareEnd: '18:30',
      busyPeriods: [{ id: 'b_morn', slotType: 'busy', startTime: '06:00', endTime: '08:30', label: 'Early lab' }],
    },
  };
  const updates = recalculatePendingTasksForRoutineChange({
    pendingTasks: sampleTasks,
    newSchedule: shiftedRoutine,
  });
  assert.equal(updates.length, 1, 'Only pending task should be moved');
  assert.equal(updates[0].taskId, 't_pending');
  assert.ok(updates[0].recommendedTime >= '17:00', 'Moved into evening slot after early lab became busy');

  // 4. Impossible schedule triggers needsExternalHelp explanation
  const impossibleSchedule: UserSchedule = {
    ...schedule,
    unavailableDays: [0, 1, 2, 3, 4, 5, 6],
  };
  const stuckUpdates = recalculatePendingTasksForRoutineChange({
    pendingTasks: [sampleTasks[0]],
    newSchedule: impossibleSchedule,
  });
  assert.equal(stuckUpdates[0].needsExternalHelp, true);

  // 5. Unresolved Health History triggers urgent follow-up task
  const activeHealth: PlantHealthEntry[] = [
    {
      id: 'h1',
      ownerId: 'user_test_1',
      plantId: 'p_lily',
      eventDate: today,
      issueType: 'pest_infestation',
      severity: 'high',
      description: 'White mealybugs spotted under lower leaves',
      resolved: false,
    },
  ];
  const withHealthTasks = generatePlantTasksForHorizon({
    ownerId: 'user_test_1',
    plant: peaceLily.plant,
    profile: peaceLily.profile,
    schedule,
    existingTasks: [],
    healthHistory: activeHealth,
    todayStr: today,
    horizonDays: 10,
  });
  assert.ok(
    withHealthTasks.some((t) => t.priority === 'urgent' && t.taskType === 'pest_inspection'),
    'Unresolved pest infestation must create urgent pest inspection follow-up',
  );

  // 6. SSRF URL guard & upload validation
  assert.equal(isSafePublicHttpUrl('https://extension.umn.edu/houseplants/peace-lily'), true);
  assert.equal(isSafePublicHttpUrl('http://127.0.0.1:8080/admin'), false);
  assert.equal(isSafePublicHttpUrl('http://169.254.169.254/latest/meta-data'), false);
  assert.equal(isSafePublicHttpUrl('http://10.0.0.1/internal'), false);
  assert.equal(isSafePublicHttpUrl('file:///etc/passwd'), false);

  assert.equal(isValidImageUpload('image/jpeg', '/9j/4AAQSkZJRgABAQAAAQABAAD/'), true);
  assert.equal(isValidImageUpload('image/jpeg', 'AAAA'.repeat(10)), false);
  assert.equal(isValidImageUpload('application/pdf', '/9j/4AAQSkZJRgABAQAAAQABAAD/'), false);
  assert.equal(isValidImageUpload('image/svg+xml', '/9j/4AAQSkZJRgABAQAAAQABAAD/'), false);

  // 7. Session revocation cutoff
  const cutoff = revokeSessionsForUid('uid_revoke_test');
  assert.equal(getRevocationCutoff('uid_revoke_test'), cutoff);
  assert.ok(cutoff > 0);

  // 8. Backend API Auth Gate (401 when unauthenticated)
  process.env.NODE_ENV = 'test';
  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const protectedEndpoints: Array<{ method: string; path: string; body?: unknown }> = [
      { method: 'POST', path: '/api/ai/identify', body: { mimeType: 'image/jpeg', imageBase64: 'AAAA'.repeat(10) } },
      { method: 'POST', path: '/api/ai/diagnose', body: { mimeType: 'image/jpeg', imageBase64: 'AAAA'.repeat(10) } },
      { method: 'POST', path: '/api/ai/research', body: { plantQuery: 'Monstera' } },
      { method: 'POST', path: '/api/ai/assistant', body: { question: 'Watering?' } },
      { method: 'POST', path: '/api/catalog/search', body: { query: 'Monstera' } },
      { method: 'GET', path: '/api/weather?city=Bengaluru' },
      { method: 'POST', path: '/api/planner/replan', body: { schedule: {} } },
      { method: 'GET', path: '/api/planner/cron-status' },
      { method: 'POST', path: '/api/security/revoke-sessions', body: {} },
      { method: 'GET', path: '/api/location/reverse?lat=12.97&lon=77.59' },
    ];

    for (const ep of protectedEndpoints) {
      const resp = await fetch(`${baseUrl}${ep.path}`, {
        method: ep.method,
        headers: { 'Content-Type': 'application/json' },
        body: ep.body ? JSON.stringify(ep.body) : undefined,
      });
      assert.equal(resp.status, 401, `${ep.method} ${ep.path} must return 401 without Authorization header`);
    }

    const healthResp = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthResp.status, 200);
    const healthJson = (await healthResp.json()) as { status: string; service: string };
    assert.equal(healthJson.status, 'ok');
    assert.equal(healthJson.service, 'PLANTIFY');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log('ALL PLANTIFY SCHEDULER & SECURITY TESTS PASSED');
  });
});
