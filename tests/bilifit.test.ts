import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { NextRequest } from 'next/server';
import { pickFitStepCount } from '../src/lib/parsers/fit';
import JSZip from 'jszip';
import sharp from 'sharp';
import { FitBaseType, FitEncoder } from 'fit-file-parser/encoder';

// Usar una DB temporal aislada durante los tests
const tmpDb = path.join(os.tmpdir(), `bilifit-test-${Date.now()}.db`);
process.env.BILIFIT_DB_PATH = tmpDb;
process.env.BILIFIT_UPLOADS_DIR = path.join(os.tmpdir(), `bilifit-test-uploads-${Date.now()}`);
process.env.BILIFIT_SECRET = 'bilifit-test-secret';
process.env.BILIFIT_DISABLE_SCHEDULER = '1';

import {
  mapClientXToSvgViewBoxX,
  resolveTelemetryPointIndexFromSvgX,
} from '../src/components/Charts';
import {
  calculateCyclingTSS,
  calculateNormalizedPower,
  calculatePMC,
  computePowerCurve,
  defaultMapLayerForSport,
  defaultSubSportForSport,
  getEffectiveAvgSpeedMs,
  getEffectiveDurationSec,
  isMismatchedSubSport,
  resolveDisplaySubSport,
  sportColor,
  sportLabel,
} from '../src/lib/metrics';
import { hasConcreteActivityName, resolveActivityTitle } from '../src/lib/activity-naming';
import {
  buildMonthGrid,
  filterActivitiesByIsoRange,
  formatMetricValue,
  groupActivitiesByDay,
  isNextDisabled,
  localDayKey,
  resolveRange,
  shiftAnchorKey,
  statsForBuckets,
  summarizeActivities,
  todayKey,
} from '../src/lib/time-range';
import { previewActivityTrim, resolveTrimSpecFromInput } from '../src/lib/activity-trim';
import { parseFitBuffer } from '../src/lib/parsers/fit';
import { decodePolyline, encodePolyline } from '../src/lib/polyline';
import { parseGpxString, generateGpxString } from '../src/lib/parsers/gpx';
import { parseTcxString } from '../src/lib/parsers/tcx';
import { parseUploadedActivityBatch, parseUploadedActivityFile } from '../src/lib/parsers';
import {
  applyHealthSyncMetadata,
  groupHealthSyncFiles,
  parseHealthSyncCsv,
  parseHuaweiMotionPathJson,
  parseHiTrackText,
} from '../src/lib/parsers/huawei';
import {
  disconnectGoogleDrive,
  exchangeGoogleDriveCode,
  getGoogleDriveAuthUrl,
  getHuaweiStatus,
  syncHuaweiActivities,
  updateHuaweiPreferences,
} from '../src/lib/huawei-sync';
import {
  buildRoutineItemFromExercise,
  calculateStrengthSetVolumeKg,
  DEFAULT_EXERCISES,
  DEFAULT_HOME_EQUIPMENT,
  generateHomeRoutine,
  getAlternativeExercises,
  isExerciseCompatible,
  PER_DUMBBELL_EXERCISE_IDS,
  SINGLE_DUMBBELL_EXERCISE_IDS,
} from '../src/lib/home-workouts';
import { countPrefilledExercises, planSetRows } from '../src/lib/workout-prefill';
import {
  DEM_HYSTERESIS_M,
  MIN_SAMPLE_SPACING_M,
  assessElevationNeed,
  buildMapElevation,
  cumulativeDistances,
  deviceElevationStats,
  elevationCacheKey,
  fetchElevations,
  interpolateElevation,
  pickElevationSamples,
  smoothElevationSeries,
} from '../src/lib/elevation';
import {
  ELEVATION_MAX_CONSECUTIVE_FAILURES,
  backfillMissingElevation,
  reloadActivityElevation,
} from '../src/lib/elevation-backfill';
import {
  MAX_TRACKED_SESSION_SEC,
  OFFAPP_GRACE_SEC,
  adoptResumedClock,
  clearSessionClock,
  createSessionClock,
  elapsedSessionSec,
  isSessionClockPaused,
  keepAwayTime,
  parseSessionClock,
  pauseSessionClock,
  readSessionClock,
  resolveSessionDurationSec,
  resumeSessionClock,
  serializeSessionClock,
  sessionClockStorageKey,
  sumTimedSetSec,
  writeSessionClock,
} from '../src/lib/session-clock';
import type { RoutineExerciseItem } from '../src/types';
import {
  backfillMismatchedSubSports,
  backfillMyWhooshWorlds,
  backfillSplitTrailActivities,
  backfillWalkingActivities,
  assignGearToActivities,
  createActivity,
  createGear,
  deleteGear,
  listElevationCandidateIds,
  listGear,
  createCustomEquipment,
  createSegmentAndMatch,
  deleteActivity,
  deleteCustomPalette,
  deleteRoutine,
  ensurePreset5DayRoutines,
  getActivityById,
  getAppSettings,
  getAthleteProfile,
  getDb,
  getDbPath,
  getSegmentWithEfforts,
  listActivities,
  listAllExercises,
  listHomeEquipment,
  listRoutines,
  listSegments,
  toggleHomeEquipment,
  updateActivity,
  updateAppSettings,
} from '../src/lib/db';
import { runWithAccount } from '../src/lib/account-context';
import { ACCOUNT_COOKIE_NAME, normalizeAccountId } from '../src/lib/accounts';
import { generateDarkPaletteColors } from '../src/lib/theme-palettes';
import { SETTINGS_SYNC_PROTOCOL, THEMES } from '../src/lib/themes';
import { GET as getSettingsRoute, PUT as putSettingsRoute } from '../src/app/api/settings/route';
import {
  DELETE as deletePaletteRoute,
  PUT as putPaletteRoute,
} from '../src/app/api/settings/custom-palettes/[id]/route';
import { GET as getActivitiesRoute, POST as postActivitiesRoute } from '../src/app/api/activities/route';
import { GET as getActivityByIdRoute, PATCH as patchActivityRoute } from '../src/app/api/activities/[id]/route';
import { POST as postReloadActivitiesRoute } from '../src/app/api/activities/reload/route';
import { POST as postTrimActivityRoute } from '../src/app/api/activities/[id]/trim/route';
import { GET as getDashboardRoute } from '../src/app/api/dashboard/route';
import { GET as getProfileRoute } from '../src/app/api/profile/route';
import { GET as getHuaweiGoogleAuthRoute } from '../src/app/api/huawei/google/auth/route';
import { GET as getStravaAuthRoute } from '../src/app/api/strava/auth/route';
import { GET as getExercisesRoute, POST as postExercisesRoute } from '../src/app/api/exercises/route';
import { PATCH as patchExerciseRoute } from '../src/app/api/exercises/[id]/route';
import { GET as getRoutinesRoute, POST as postRoutinesRoute } from '../src/app/api/routines/route';
import { GET as getRoutineLastSessionRoute } from '../src/app/api/routines/last-session/route';
import { PATCH as patchRoutineRoute } from '../src/app/api/routines/[id]/route';
import { POST as postCompleteRoutineRoute } from '../src/app/api/routines/complete/route';
import { POST as postUploadRoute } from '../src/app/api/uploads/route';
import { GET as getUploadedFileRoute } from '../src/app/api/uploads/[filename]/route';
import {
  calculateMinettiGapFactor,
  computeBestEfforts,
  computeHeartRateZones,
  computeKmSplits,
  computePaceZones,
  computeSessionExtras,
  estimateStepsFromTrack,
  computeTerrainBreakdown,
  enrichPointsTelemetry,
} from '../src/lib/analytics';
import {
  alignCoordsToMyWhooshWorld,
  getMyWhooshWorldByIdOrName,
  getWorldDisplayBounds,
  MYWHOOSH_WORLDS,
  matchGpsToWorldRoads,
  resolveMyWhooshWorldForActivity,
  toWorldDisplayCoord,
  toWorldDisplayCoords,
} from '../src/lib/mywhoosh-maps';
import roadsDataset from '../src/lib/mywhoosh-roads-data.json';
import {
  connectMyWhooshAccount,
  decodeJwtExpiry,
  decryptSecret,
  disconnectMyWhoosh,
  encryptSecret,
  extractMyWhooshActivityBuffer,
  getMyWhooshStatus,
  parseMyWhooshActivityPage,
  syncMyWhooshActivities,
  updateMyWhooshSyncPreferences,
  validateMyWhooshDownloadUrl,
  type FetchLike,
} from '../src/lib/mywhoosh-sync';
import { buildSegmentFromRange, detectClimbCandidates, matchPointsToSegment } from '../src/lib/segments';
import { mapStravaSport } from '../src/lib/strava';
import {
  buildThemedDarkMapStyle,
  DARK_MAP_ATTRIBUTION,
  DARK_MAP_BACKGROUND,
  DARK_MAP_STYLE,
  resolveDarkMapColors,
} from '../src/lib/dark-map-style';

test.after(() => {
  const peqDb = getDbPath('pequenaja');
  for (const base of [tmpDb, peqDb]) {
    for (const suffix of ['', '-wal', '-shm']) {
      const f = `${base}${suffix}`;
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  }
});

test('Polyline encode/decode roundtrip preserves coordinates', () => {
  const input: Array<[number, number]> = [
    [43.3619, -5.8494],
    [43.3721, -5.8612],
    [43.385, -5.868],
  ];
  const encoded = encodePolyline(input);
  const decoded = decodePolyline(encoded);
  assert.equal(decoded.length, input.length);
  for (let i = 0; i < input.length; i++) {
    assert.ok(Math.abs(decoded[i][0] - input[i][0]) < 0.0001);
    assert.ok(Math.abs(decoded[i][1] - input[i][1]) < 0.0001);
  }
});

test('GPX parser extracts MyWhoosh power, cadence, heart rate and detects sport', () => {
  const myWhooshGpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="MyWhoosh 5.3" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
  <trk>
    <name>Hudayriyat Tempo Ride</name>
    <type>VirtualRide</type>
    <trkseg>
      ${Array.from({ length: 20 })
        .map((_, i) => {
          const ts = new Date(Date.UTC(2026, 10, 1, 18, 0, i * 10)).toISOString();
          const watts = 220 + (i % 4) * 15;
          const hr = 148 + i;
          const cad = 88 + (i % 3);
          return `<trkpt lat="24.41${10 + i}" lon="54.34${10 + i}"><ele>${10 + i * 0.5}</ele><time>${ts}</time><extensions><power>${watts}</power><gpxtpx:TrackPointExtension><gpxtpx:hr>${hr}</gpxtpx:hr><gpxtpx:cad>${cad}</gpxtpx:cad></gpxtpx:TrackPointExtension></extensions></trkpt>`;
        })
        .join('\n')}
    </trkseg>
  </trk>
</gpx>`;

  const parsed = parseGpxString(myWhooshGpx, 'hudayriyat.gpx');
  assert.equal(parsed.sport, 'mywhoosh');
  assert.equal(parsed.worldName, 'Hudayriyat');
  assert.ok(parsed.avgWatts && parsed.avgWatts >= 230);
  assert.ok(parsed.normalizedPower && parsed.normalizedPower >= 230);
  assert.ok(parsed.avgHr && parsed.avgHr >= 150);
  assert.ok(parsed.avgCadence && parsed.avgCadence >= 85);
  assert.equal(parsed.points.length, 20);

  // Roundtrip export GPX
  const exported = generateGpxString('Test Export', parsed.points, 'hiking');
  assert.ok(exported.includes('<trkpt'));
});

test('TCX parser extracts mountain trail activity and elevation', () => {
  const tcx = `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">
  <Activities>
    <Activity Sport="Hiking">
      <Id>2026-10-15T08:00:00Z</Id>
      <Notes>Subida Picu Pienzu</Notes>
      <Lap StartTime="2026-10-15T08:00:00Z">
        <TotalTimeSeconds>3600</TotalTimeSeconds>
        <DistanceMeters>9500</DistanceMeters>
        <Calories>620</Calories>
        <Track>
          <Trackpoint>
            <Time>2026-10-15T08:00:00Z</Time>
            <Position><LatitudeDegrees>43.462</LatitudeDegrees><LongitudeDegrees>-5.228</LongitudeDegrees></Position>
            <AltitudeMeters>600</AltitudeMeters>
            <DistanceMeters>0</DistanceMeters>
            <HeartRateBpm><Value>132</Value></HeartRateBpm>
          </Trackpoint>
          <Trackpoint>
            <Time>2026-10-15T08:30:00Z</Time>
            <Position><LatitudeDegrees>43.469</LatitudeDegrees><LongitudeDegrees>-5.234</LongitudeDegrees></Position>
            <AltitudeMeters>1150</AltitudeMeters>
            <DistanceMeters>4800</DistanceMeters>
            <HeartRateBpm><Value>156</Value></HeartRateBpm>
          </Trackpoint>
        </Track>
      </Lap>
    </Activity>
  </Activities>
</TrainingCenterDatabase>`;

  const parsed = parseTcxString(tcx, 'pienzu.tcx');
  assert.equal(parsed.sport, 'mountain');
  assert.equal(parsed.distanceMeters, 4800);
  assert.equal(parsed.elevationGain, 550);
  assert.equal(parsed.avgHr, 144);
});

test('FIT binary parser decodes encoded FIT buffer and ZIP importer extracts multiple files', async () => {
  const encoder = new FitEncoder();
  const baseDate = new Date('2026-10-20T09:00:00Z');
  const fitTs = FitEncoder.toFitTimestamp(baseDate);
  const degToSemicircles = (deg: number) => Math.round((deg * 2147483648) / 180);

  // file_id (msg 0)
  encoder.writeMessage(0, [
    { number: 0, size: 1, baseType: FitBaseType.Enum, value: 4 },
    { number: 4, size: 4, baseType: FitBaseType.Uint32, value: fitTs },
  ], 0);

  // session (msg 18) -> running (1), trail (3)
  encoder.writeMessage(18, [
    { number: 253, size: 4, baseType: FitBaseType.Uint32, value: fitTs + 1800 },
    { number: 2, size: 4, baseType: FitBaseType.Uint32, value: fitTs },
    { number: 5, size: 1, baseType: FitBaseType.Enum, value: 1 },
    { number: 6, size: 1, baseType: FitBaseType.Enum, value: 3 },
    { number: 7, size: 4, baseType: FitBaseType.Uint32, value: 1800 * 1000 },
    { number: 8, size: 4, baseType: FitBaseType.Uint32, value: 1800 * 1000 },
    { number: 9, size: 4, baseType: FitBaseType.Uint32, value: 6200 * 100 },
    { number: 22, size: 2, baseType: FitBaseType.Uint16, value: 240 },
    { number: 16, size: 1, baseType: FitBaseType.Uint8, value: 154 },
  ], 1);

  // records (msg 20)
  encoder.writeMessage(20, [
    { number: 253, size: 4, baseType: FitBaseType.Uint32, value: fitTs },
    { number: 0, size: 4, baseType: FitBaseType.Sint32, value: degToSemicircles(43.385) },
    { number: 1, size: 4, baseType: FitBaseType.Sint32, value: degToSemicircles(-5.868) },
    { number: 2, size: 2, baseType: FitBaseType.Uint16, value: (220 + 500) * 5 },
    { number: 3, size: 1, baseType: FitBaseType.Uint8, value: 145 },
    { number: 5, size: 4, baseType: FitBaseType.Uint32, value: 0 },
  ], 2);

  encoder.writeMessage(20, [
    { number: 253, size: 4, baseType: FitBaseType.Uint32, value: fitTs + 900 },
    { number: 0, size: 4, baseType: FitBaseType.Sint32, value: degToSemicircles(43.391) },
    { number: 1, size: 4, baseType: FitBaseType.Sint32, value: degToSemicircles(-5.875) },
    { number: 2, size: 2, baseType: FitBaseType.Uint16, value: (460 + 500) * 5 },
    { number: 3, size: 1, baseType: FitBaseType.Uint8, value: 163 },
    { number: 5, size: 4, baseType: FitBaseType.Uint32, value: 3100 * 100 },
  ], 2);

  const fitBytes = encoder.close();
  const fitBuf = Buffer.from(fitBytes.buffer, fitBytes.byteOffset, fitBytes.byteLength);

  const zip = new JSZip();
  zip.file('activities/trail_naranco.fit', fitBuf);
  const zipBuf = await zip.generateAsync({ type: 'nodebuffer' });

  const imported = await parseUploadedActivityFile('strava_export.zip', zipBuf);
  assert.equal(imported.errors.length, 0);
  assert.equal(imported.activities.length, 1);
  assert.equal(imported.activities[0].sport, 'trail');
  assert.equal(imported.activities[0].subSport, 'Trail Running');
  assert.equal(imported.activities[0].distanceMeters, 6200);
  assert.equal(imported.activities[0].elevationGain, 240);
});

test('Metrics engine calculates NP, TSS, power curve and PMC accurately', () => {
  const points = Array.from({ length: 120 }, (_, i) => ({
    t: i * 15,
    watts: i % 2 === 0 ? 260 : 220,
    hr: 152,
  }));
  const np = calculateNormalizedPower(points);
  assert.ok(np && np >= 235 && np <= 255);
  const tss = calculateCyclingTSS(3600, 245, 245);
  assert.equal(tss, 100);

  const curve = computePowerCurve(points);
  assert.ok(curve.some((c) => c.label === '5m' && c.watts >= 230));

  const pmc = calculatePMC([], 30);
  assert.equal(pmc.length, 30);
});

test('Home workout generator strictly respects selected equipment and offers compatible swaps', () => {
  // Caso 1: solo esterilla y bandas (sin mancuernas ni barra)
  const minimalEq = ['mat', 'bands'];
  const planMinimal = generateHomeRoutine({
    goal: 'correr_montana',
    level: 'intermedio',
    durationMin: 30,
    availableEquipmentIds: minimalEq,
    variationSeed: 3,
  });

  assert.equal(planMinimal.items.length, 5);
  const eqSet = new Set(minimalEq);
  for (const item of planMinimal.items) {
    const ex = DEFAULT_EXERCISES.find((e) => e.id === item.exerciseId);
    assert.ok(ex, `Exercise ${item.exerciseId} should exist`);
    assert.ok(
      isExerciseCompatible(ex, eqSet),
      `Exercise ${ex.name} requires [${ex.requiredEquipment.join(',')}] which is not in [${minimalEq.join(',')}]`
    );
  }

  // Caso 2: sin ningún material (solo peso corporal)
  const bwPlan = generateHomeRoutine({
    goal: 'fuerza_general',
    level: 'principiante',
    durationMin: 20,
    availableEquipmentIds: [],
    variationSeed: 1,
  });
  assert.equal(bwPlan.items.length, 4);
  for (const item of bwPlan.items) {
    assert.equal(item.requiredEquipment.length, 0);
  }

  // Caso 3: alternativas compatibles para intercambiar
  const alts = getAlternativeExercises(
    planMinimal.items[0].exerciseId,
    minimalEq,
    planMinimal.items.map((i) => i.exerciseId)
  );
  assert.ok(alts.length > 0);
  for (const alt of alts) {
    assert.ok(isExerciseCompatible(alt, eqSet));
  }
});

test('SQLite DB initializes seed data, toggles equipment, and persists activities', () => {
  const profile = getAthleteProfile();
  assert.ok(profile.ftpWatts > 100);

  const activities = listActivities();
  assert.ok(activities.length >= 10);

  const equipment = listHomeEquipment();
  assert.ok(equipment.length >= 10);

  const kettlebell = equipment.find((e) => e.id === 'kettlebell')!;
  const toggled = toggleHomeEquipment(kettlebell.id, !kettlebell.owned);
  assert.equal(toggled?.owned, !kettlebell.owned);

  const customEq = createCustomEquipment({
    id: 'eq_test_vest',
    name: 'Chaleco lastrado 10kg',
    category: 'peso_libre',
    description: 'Para dominadas y zancadas',
    owned: true,
    details: '10 kg',
  });
  assert.equal(customEq.name, 'Chaleco lastrado 10kg');

  const created = createActivity({
    id: 'act_test_1',
    externalId: null,
    source: 'manual',
    sport: 'mywhoosh',
    subSport: 'MyWhoosh Indoor',
    title: 'Test MyWhoosh Session',
    description: 'Prueba unitaria',
    startedAt: new Date().toISOString(),
    durationSec: 2400,
    movingTimeSec: 2400,
    distanceMeters: 26000,
    elevationGain: 180,
    elevationLoss: 180,
    avgSpeedMs: 10.8,
    maxSpeedMs: 14,
    avgHr: 150,
    maxHr: 170,
    avgWatts: 225,
    normalizedPower: 235,
    maxWatts: 340,
    avgCadence: 90,
    calories: 500,
    tss: 62,
    rpe: 7,
    gearId: null,
    worldName: 'Belgium',
    polyline: null,
    startLat: null,
    startLon: null,
    points: [],
    strengthLogs: [],
    totalVolumeKg: null,
    createdAt: new Date().toISOString(),
  });
  assert.equal(created.worldName, 'Belgium');

  // Strava mapper check
  assert.equal(mapStravaSport('VirtualRide', 'VirtualRide', 'MyWhoosh Arabia').sport, 'mywhoosh');
  assert.equal(mapStravaSport('Run', 'TrailRun', 'Trail Picos').sport, 'trail');
  assert.equal(mapStravaSport('Hike', 'Hike', 'Subida Pienzu').sport, 'mountain');
});

test('MyWhoosh virtual worlds resolve, align (including Free Rides), avoid outdoor false positives, and backfill safely', async () => {
  assert.equal(MYWHOOSH_WORLDS.length, 19);

  const mercatorY = (lat: number) => {
    const rad = (lat * Math.PI) / 180;
    return Math.log(Math.tan(Math.PI / 4 + rad / 2));
  };

  // 1. Verificar los 19 mapas WebP 3D en disco, cabecera WebP válida, dimensiones y relación de aspecto Mercator acorde a bounds visibles
  for (const w of MYWHOOSH_WORLDS) {
    assert.ok(w.imageUrl.endsWith('.webp'), `Expected .webp asset for ${w.id}, got ${w.imageUrl}`);
    const rel = w.imageUrl.replace(/^\//, '');
    const full = path.join(process.cwd(), 'public', rel);
    assert.ok(fs.existsSync(full), `Missing MyWhoosh WebP map file: ${full}`);
    const rawHead = fs.readFileSync(full);
    assert.equal(rawHead.subarray(0, 4).toString('ascii'), 'RIFF', `Invalid RIFF header for ${w.id}.webp`);
    assert.equal(rawHead.subarray(8, 12).toString('ascii'), 'WEBP', `Invalid WEBP signature for ${w.id}.webp`);

    const meta = await sharp(full).metadata();
    assert.ok(meta.width && meta.height && meta.width >= 1000 && meta.height >= 700, `Unexpected size for ${w.id}.webp`);
    assert.deepEqual([meta.width, meta.height], w.svgSize, `Size mismatch between ${w.id}.webp and mywhoosh-roads-data.json`);

    const [[s, west], [n, east]] = getWorldDisplayBounds(w);
    const expectedRatio = ((east - west) * (Math.PI / 180)) / (mercatorY(n) - mercatorY(s));
    const actualRatio = meta.width / meta.height;
    assert.ok(
      Math.abs(actualRatio - expectedRatio) < 0.006,
      `Mercator aspect ratio mismatch for ${w.id}: webp=${actualRatio.toFixed(3)} vs displayBounds=${expectedRatio.toFixed(3)}`
    );
    for (const lm of w.landmarks) {
      const [dl, dlo] = toWorldDisplayCoord(w, lm.lat, lm.lon);
      assert.ok(
        dl >= s && dl <= n && dlo >= west && dlo <= east,
        `Landmark ${w.id}/${lm.name} out of displayBounds`
      );
    }
  }

  // Verificar asignaciones oficiales Grupo A (rotación 90° CW), Grupo B (sin rotación) y corrección swap UCI 2024/2025
  for (const id of [
    'hudayriyat', 'alula', 'arabia', 'belgium', 'colombia',
    'australia', 'california', 'japan', 'mywhoosh-world', 'switzerland', 'france',
  ]) {
    assert.equal(getMyWhooshWorldByIdOrName(id)?.mapRotationDeg, 90, `Group A ${id} must use 90° display rotation`);
  }
  for (const id of ['bhutan', 'canada', 'endurance-climb', 'supertri', 'uci-2024', 'uci-2025', 'uci-2026', 'bled']) {
    assert.equal(getMyWhooshWorldByIdOrName(id)?.mapRotationDeg ?? 0, 0, `Group B/schematic ${id} must stay 0°`);
  }
  const uci24 = getMyWhooshWorldByIdOrName('uci-2024')!;
  const uci25 = getMyWhooshWorldByIdOrName('uci-2025')!;
  assert.equal(uci24.mywhooshInfoId, 15);
  assert.equal(uci24.maxElevationM, 203);
  assert.equal(uci25.mywhooshInfoId, 8);
  assert.equal(uci25.maxElevationM, 751);

  // Verificar calibración real y rotación 90° CW de Switzerland (5000x4974 + red viaria vectorizada + snap in-bounds)
  const swiWorld = getMyWhooshWorldByIdOrName('switzerland')!;
  assert.equal(swiWorld.mapRotationDeg, 90);
  assert.deepEqual(swiWorld.svgSize, [5000, 4974]);
  const swiNet = (roadsDataset.worlds as unknown as Record<string, { tracks?: Array<Array<[number, number]>> }>).switzerland;
  assert.ok((swiNet.tracks?.length ?? 0) >= 50, 'Switzerland should carry full vectorized road network');
  const swiBaseTrack = swiNet.tracks![0];
  assert.equal(alignCoordsToMyWhooshWorld(swiWorld, swiBaseTrack).mode, 'native');
  const swiShifted = swiBaseTrack.map(([la, lo]): [number, number] => [la + 0.012, lo + 0.015]);
  const swiLocked = alignCoordsToMyWhooshWorld(swiWorld, swiShifted);
  assert.equal(swiLocked.mode, 'rigid-road-lock');
  assert.ok((swiLocked.rmsErrorM ?? 99) < 8, `Expected crisp Switzerland rigid lock, got RMS ${swiLocked.rmsErrorM}`);

  // Verificar rotación cartográfica 90° CW de France para coincidir con mywhooshinfo.com
  const franceWorld = getMyWhooshWorldByIdOrName('france')!;
  assert.equal(franceWorld.mapRotationDeg, 90);
  const franceDispBounds = getWorldDisplayBounds(franceWorld);
  const [fDispLat, fDispLon] = toWorldDisplayCoord(franceWorld, 47.301, 3.895);
  assert.ok(
    fDispLat >= franceDispBounds[0][0] &&
      fDispLat <= franceDispBounds[1][0] &&
      fDispLon >= franceDispBounds[0][1] &&
      fDispLon <= franceDispBounds[1][1],
    'Transformed France display coord must stay inside rotated displayBounds'
  );
  const franceRotSample = toWorldDisplayCoords(franceWorld, [
    [47.2835, 3.8723],
    [47.3158, 3.9153],
  ]);
  assert.equal(franceRotSample.length, 2);

  // Verificar que ActivityMap usa rotación conformal, overlay en tilePane e inicialización segura
  const activityMapSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/ActivityMap.tsx'), 'utf8');
  assert.ok(activityMapSrc.includes('mapReadyTick'), 'ActivityMap should trigger layer setup once Leaflet finishes async import');
  assert.ok(activityMapSrc.includes('center: initialCenter'), 'ActivityMap should initialize L.map with center/zoom before fitBounds/imageOverlay');
  assert.ok(activityMapSrc.includes("pane: 'tilePane'"), 'ActivityMap should mount virtual WebP overlay inside tilePane under route polylines');
  assert.ok(activityMapSrc.includes('getWorldDisplayBounds'), 'ActivityMap should project virtual map bounds with conformal rotation support');
  assert.ok(activityMapSrc.includes('toWorldDisplayCoords'), 'ActivityMap should rotate GPS polylines consistently with world display rotation');

  // 2. Detección por coordenadas dentro del bounding box de Colombia (con contexto virtual sí; sin contexto virtual no)
  const colMatch = resolveMyWhooshWorldForActivity({
    coords: [
      [4.605, -72.825],
      [4.622, -72.801],
    ],
    sport: 'mywhoosh',
    title: 'Entreno matinal sin nombre de mundo',
  });
  assert.equal(colMatch?.world.id, 'colombia');
  assert.equal(
    resolveMyWhooshWorldForActivity({
      coords: [
        [4.605, -72.825],
        [4.622, -72.801],
      ],
      sport: 'cycling',
      title: 'Entreno real por Colombia',
    }),
    null
  );

  // 3. Detección por nombre de ruta/título cuando existe contexto virtual
  const arabiaMatch = resolveMyWhooshWorldForActivity({
    title: 'Subida dura a Jebel Jais',
    sport: 'mywhoosh',
  });
  assert.equal(arabiaMatch?.world.id, 'arabia');

  // 4. Protección anti-falsos-positivos en salidas reales exteriores (Zúrich y Oviedo)
  assert.equal(
    resolveMyWhooshWorldForActivity({
      title: 'Morning Commute Zurich',
      sport: 'cycling',
      subSport: 'road',
      deviceName: 'Garmin Edge 540',
      coords: [
        [47.3769, 8.5417],
        [47.3785, 8.5442],
      ],
    }),
    null
  );
  assert.equal(
    resolveMyWhooshWorldForActivity({
      title: 'Salida carretera Oviedo - Naranco',
      sport: 'cycling',
      coords: [
        [43.3619, -5.8494],
        [43.385, -5.868],
      ],
    }),
    null
  );

  // GPX real de exterior en Zúrich sin marca virtual no debe clasificarse como MyWhoosh
  const outdoorZurichGpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Garmin Connect" xmlns="http://www.topografix.com/GPX/1/1">
  <trk><name>Morning Commute Zurich</name><type>Cycling</type><trkseg>
    <trkpt lat="47.3769" lon="8.5417"><ele>408</ele><time>2026-10-12T07:00:00Z</time></trkpt>
    <trkpt lat="47.3792" lon="8.5448"><ele>416</ele><time>2026-10-12T07:04:00Z</time></trkpt>
  </trkseg></trk>
</gpx>`;
  const parsedOutdoor = parseGpxString(outdoorZurichGpx, 'morning_commute_zurich.gpx');
  assert.equal(parsedOutdoor.sport, 'cycling');
  assert.equal(parsedOutdoor.worldName ?? null, null);

  // 5. Alineación: modo native, datum offset rigid-road-lock, Free Ride parcial y centered
  const alulaWorld = getMyWhooshWorldByIdOrName('alula')!;
  const alulaNetwork = (roadsDataset.worlds as unknown as Record<string, { tracks?: Array<Array<[number, number]>> }>).alula;
  const baseTrack: Array<[number, number]> = [];
  for (const seg of (alulaNetwork.tracks ?? []).slice(0, 6)) {
    for (const pt of seg) {
      baseTrack.push([pt[0], pt[1]]);
    }
  }
  assert.ok(baseTrack.length >= 25, 'AlUla road dataset should have sample coordinates');

  // 5a. Native (sin offset)
  const nativeAligned = alignCoordsToMyWhooshWorld(alulaWorld, baseTrack);
  assert.equal(nativeAligned.mode, 'native');
  assert.equal(nativeAligned.alignedCoords.length, baseTrack.length);

  // 5b. Datum offset completo -> rigid-road-lock
  const shiftedTrack = baseTrack.map(([la, lo]): [number, number] => [la + 0.0085, lo - 0.0065]);
  const lockedMatch = matchGpsToWorldRoads(shiftedTrack);
  assert.ok(lockedMatch && lockedMatch.world.id === 'alula');
  const rigidAligned = alignCoordsToMyWhooshWorld(alulaWorld, shiftedTrack);
  assert.equal(rigidAligned.mode, 'rigid-road-lock');
  assert.equal(rigidAligned.alignedCoords.length, shiftedTrack.length);
  assert.ok((rigidAligned.rmsErrorM ?? 99) < 15);

  // 5c. Free Ride con un 30% de extensión/intersección nueva no cartografiada + desplazamiento -> Huber lock
  const splitIdx = Math.floor(shiftedTrack.length * 0.72);
  const lastShifted = shiftedTrack[splitIdx - 1];
  const freeRideTrack: Array<[number, number]> = shiftedTrack.map((pt, i) =>
    i < splitIdx ? pt : [lastShifted[0] + (i - splitIdx + 1) * 0.0018, lastShifted[1] + (i - splitIdx + 1) * 0.0015]
  );
  const freeRideAligned = alignCoordsToMyWhooshWorld(alulaWorld, freeRideTrack);
  assert.equal(freeRideAligned.mode, 'rigid-road-lock');
  assert.equal(freeRideAligned.alignedCoords.length, freeRideTrack.length);

  // 5d. Mundo esquemático / traza degenerada -> centered dentro de los bounds
  const bhutanWorld = getMyWhooshWorldByIdOrName('bhutan')!;
  const centeredAligned = alignCoordsToMyWhooshWorld(bhutanWorld, [
    [43.36, -5.85],
    [43.38, -5.86],
    [43.39, -5.84],
  ]);
  assert.equal(centeredAligned.mode, 'centered');
  assert.equal(centeredAligned.alignedCoords.length, 3);
  const [[bS, bW], [bN, bE]] = bhutanWorld.bounds;
  for (const [lat, lon] of centeredAligned.alignedCoords) {
    assert.ok(lat >= bS && lat <= bN && lon >= bW && lon <= bE, 'Centered track must fit inside Bhutan bounds');
  }

  // 5e. Mundo esquemático sin red viaria (Bled) y alineación cross-latitude + rotación arbitraria en Grupo B (Canada -32°)
  const bledWorld = getMyWhooshWorldByIdOrName('bled')!;
  const bledCentered = alignCoordsToMyWhooshWorld(
    bledWorld,
    Array.from({ length: 12 }, (_, i) => [43.36 + i * 0.002, -5.85 - i * 0.002] as [number, number])
  );
  assert.equal(bledCentered.mode, 'centered');

  const canadaWorld = getMyWhooshWorldByIdOrName('canada')!;
  const canadaNet = (roadsDataset.worlds as unknown as Record<string, { tracks?: Array<Array<[number, number]>> }>).canada;
  const canadaTrack = canadaNet.tracks![0];
  const cOrigin = canadaTrack[0];
  const cosCan = Math.cos((cOrigin[0] * Math.PI) / 180);
  const rad32 = (32 * Math.PI) / 180;
  const canadaAbuQraynShifted = canadaTrack.map(([la, lo]): [number, number] => {
    const x = (lo - cOrigin[1]) * cosCan;
    const y = la - cOrigin[0];
    const rx = x * Math.cos(rad32) - y * Math.sin(rad32);
    const ry = x * Math.sin(rad32) + y * Math.cos(rad32);
    return [24.55 + ry, 54.45 + rx / Math.cos((24.55 * Math.PI) / 180)];
  });
  const canadaAligned = alignCoordsToMyWhooshWorld(canadaWorld, canadaAbuQraynShifted);
  assert.equal(canadaAligned.mode, 'rigid-road-lock');
  assert.ok((canadaAligned.rmsErrorM ?? 99) < 8, `Expected crisp cross-latitude lock for Canada, got RMS ${canadaAligned.rmsErrorM}`);

  // 6. FIT virtual MyWhoosh con nombre de archivo genérico + Health Sync CSV con título virtual
  const mwEncoder = new FitEncoder();
  const mwDate = new Date('2026-08-18T09:00:00Z');
  const mwFitTs = FitEncoder.toFitTimestamp(mwDate);
  const degSemi = (d: number) => Math.round((d * 2147483648) / 180);
  const devNameBytes = FitEncoder.string('MyWhoosh');
  mwEncoder.writeMessage(0, [
    { number: 0, size: 1, baseType: FitBaseType.Enum, value: 4 },
    { number: 4, size: 4, baseType: FitBaseType.Uint32, value: mwFitTs },
  ], 0);
  mwEncoder.writeMessage(23, [
    { number: 0, size: 1, baseType: FitBaseType.Uint8, value: 0 },
    { number: 27, size: devNameBytes.byteLength, baseType: FitBaseType.String, value: devNameBytes },
  ], 3);
  mwEncoder.writeMessage(18, [
    { number: 253, size: 4, baseType: FitBaseType.Uint32, value: mwFitTs + 900 },
    { number: 2, size: 4, baseType: FitBaseType.Uint32, value: mwFitTs },
    { number: 5, size: 1, baseType: FitBaseType.Enum, value: 2 }, // cycling
    { number: 6, size: 1, baseType: FitBaseType.Enum, value: 58 }, // virtual_activity
    { number: 7, size: 4, baseType: FitBaseType.Uint32, value: 900 * 1000 },
    { number: 8, size: 4, baseType: FitBaseType.Uint32, value: 900 * 1000 },
    { number: 9, size: 4, baseType: FitBaseType.Uint32, value: 8500 * 100 },
  ], 1);
  mwEncoder.writeMessage(20, [
    { number: 253, size: 4, baseType: FitBaseType.Uint32, value: mwFitTs },
    { number: 0, size: 4, baseType: FitBaseType.Sint32, value: degSemi(baseTrack[0][0]) },
    { number: 1, size: 4, baseType: FitBaseType.Sint32, value: degSemi(baseTrack[0][1]) },
    { number: 5, size: 4, baseType: FitBaseType.Uint32, value: 0 },
  ], 2);
  mwEncoder.writeMessage(20, [
    { number: 253, size: 4, baseType: FitBaseType.Uint32, value: mwFitTs + 900 },
    { number: 0, size: 4, baseType: FitBaseType.Sint32, value: degSemi(baseTrack[10][0]) },
    { number: 1, size: 4, baseType: FitBaseType.Sint32, value: degSemi(baseTrack[10][1]) },
    { number: 5, size: 4, baseType: FitBaseType.Uint32, value: 8500 * 100 },
  ], 2);
  const mwFitBytes = mwEncoder.close();
  const mwFitBuf = Buffer.from(mwFitBytes.buffer, mwFitBytes.byteOffset, mwFitBytes.byteLength);
  const fitParsed = await parseUploadedActivityFile('2026.08.18 11.00-CYCLING.fit', mwFitBuf);
  assert.equal(fitParsed.activities.length, 1);
  assert.equal(fitParsed.activities[0].sport, 'mywhoosh');
  assert.equal(fitParsed.activities[0].worldName, 'AlUla');

  const csvOverride = applyHealthSyncMetadata(
    {
      ...fitParsed.activities[0],
      sport: 'cycling',
      subSport: 'Carretera',
      worldName: undefined,
      title: 'CYCLING',
    },
    {
      originApp: 'MyWhoosh',
      activityType: 'VIRTUAL_RIDE',
      activityName: 'MyWhoosh Free Ride Hudayriyat',
      dateTimeRaw: null,
      elapsedSec: 900,
      activeSec: 900,
      distanceMeters: 8500,
      calories: 250,
      steps: null,
      avgHr: 145,
      maxHr: 165,
      avgSpeedMs: null,
      maxSpeedMs: null,
    }
  );
  assert.equal(csvOverride.sport, 'mywhoosh');
  assert.equal(csvOverride.worldName, 'Hudayriyat');

  // 7. Migración backfillMyWhooshWorlds: corrige sesiones históricas sin tocar salidas outdoor reales
  const legacyMw = createActivity({
    id: 'act_legacy_mw_backfill',
    externalId: null,
    source: 'strava',
    sport: 'cycling',
    subSport: 'Carretera',
    title: 'MyWhoosh - Culture Ride',
    description: null,
    startedAt: '2026-08-19T10:00:00Z',
    durationSec: 1800,
    movingTimeSec: 1800,
    distanceMeters: 18000,
    elevationGain: 150,
    elevationLoss: 150,
    avgSpeedMs: 10,
    maxSpeedMs: 13,
    avgHr: 148,
    maxHr: 168,
    avgWatts: 215,
    normalizedPower: 225,
    maxWatts: 350,
    avgCadence: 88,
    calories: 420,
    tss: 55,
    rpe: 6,
    gearId: null,
    worldName: null,
    polyline: encodePolyline(baseTrack.slice(0, 12)),
    startLat: baseTrack[0][0],
    startLon: baseTrack[0][1],
    points: [],
    strengthLogs: [],
    totalVolumeKg: null,
    extras: { deviceName: 'MyWhoosh' },
    createdAt: new Date().toISOString(),
  });
  assert.equal(legacyMw.worldName, null);

  const realOutdoor = createActivity({
    id: 'act_real_zurich_outdoor',
    externalId: null,
    source: 'gpx',
    sport: 'cycling',
    subSport: 'Carretera',
    title: 'Morning Commute Zurich',
    description: null,
    startedAt: '2026-08-20T07:30:00Z',
    durationSec: 1200,
    movingTimeSec: 1200,
    distanceMeters: 7500,
    elevationGain: 90,
    elevationLoss: 80,
    avgSpeedMs: 6.25,
    maxSpeedMs: 10,
    avgHr: 130,
    maxHr: 152,
    avgWatts: null,
    normalizedPower: null,
    maxWatts: null,
    avgCadence: null,
    calories: 210,
    tss: 25,
    rpe: 4,
    gearId: null,
    worldName: null,
    polyline: encodePolyline([
      [47.3769, 8.5417],
      [47.3792, 8.5448],
    ]),
    startLat: 47.3769,
    startLon: 8.5417,
    points: [],
    strengthLogs: [],
    totalVolumeKg: null,
    extras: { deviceName: 'Garmin Edge 540' },
    createdAt: new Date().toISOString(),
  });

  const db = getDb();
  const updatedCount = backfillMyWhooshWorlds(db);
  assert.ok(updatedCount >= 1);
  assert.equal(backfillMyWhooshWorlds(db), 0, 'backfillMyWhooshWorlds must be idempotent');

  const migrated = getActivityById('act_legacy_mw_backfill');
  assert.equal(migrated?.sport, 'mywhoosh');
  assert.equal(migrated?.worldName, 'AlUla');

  const untouchedOutdoor = getActivityById(realOutdoor.id);
  assert.equal(untouchedOutdoor?.sport, 'cycling');
  assert.equal(untouchedOutdoor?.worldName, null);
});

test('Analytics engine computes splits, GAP, best efforts, HR/pace zones, terrain and extras', () => {
  assert.ok(calculateMinettiGapFactor(10) > 1.5);
  assert.ok(calculateMinettiGapFactor(-10) < 0.85);

  // Construimos 6.2 km de carrera ondulada con pulso, cadencia y temperatura
  const pts = Array.from({ length: 125 }, (_, i) => {
    const dist = i * 50;
    const t = i * 14; // ~4:40 min/km base
    const ele = 150 + Math.sin(i / 10) * 35 + i * 0.4;
    return {
      t,
      lat: 43.36 + i * 0.00038,
      lon: -5.85 - i * 0.00022,
      ele: Math.round(ele * 10) / 10,
      hr: 142 + (i % 25),
      cad: 86 + (i % 4), // 86-89 ciclo simple -> debe normalizarse a ~172-178 spm
      temp: 16 + (i % 3),
      dist,
    };
  });

  const enriched = enrichPointsTelemetry(pts, 'running');
  assert.ok(enriched[10].cad && enriched[10].cad >= 168);
  assert.ok(typeof enriched[10].grade === 'number');

  const splits = computeKmSplits(enriched, 'running');
  assert.ok(splits.length >= 6);
  assert.ok(splits[0].gapSpeedMs && splits[0].avgSpeedMs);

  const efforts = computeBestEfforts(enriched, 'running');
  assert.ok(efforts.some((e) => e.label === '400 m'));
  assert.ok(efforts.some((e) => e.label === '1 km'));
  assert.ok(efforts.some((e) => e.label === '5 km'));

  const hrZones = computeHeartRateZones(enriched, getAthleteProfile());
  assert.equal(hrZones.length, 5);
  assert.ok(hrZones.reduce((s, z) => s + z.seconds, 0) > 1000);

  const paceZones = computePaceZones(enriched, 'running');
  assert.equal(paceZones.length, 5);

  const terrain = computeTerrainBreakdown(enriched);
  assert.equal(terrain.length, 3);

  const extras = computeSessionExtras(
    {
      sport: 'running',
      durationSec: 1736,
      movingTimeSec: 1736,
      distanceMeters: 6200,
      elevationGain: 120,
      avgSpeedMs: 3.57,
      avgHr: 154,
      avgWatts: null,
      normalizedPower: null,
      extras: null,
    },
    enriched
  );
  assert.ok(extras.avgTemp !== null && extras.avgTemp !== undefined);
  assert.ok(extras.gapSpeedMs !== null && extras.gapSpeedMs !== undefined);
});

test('Segments engine seeds initial segments, detects climb candidates and matches new activities', () => {
  const segs = listSegments('all');
  assert.ok(segs.length >= 3, 'Should seed initial segments across Naranco, Pista Finlandesa and Hudayriyat');

  const narancoSeg = segs.find((s) => s.name.includes('Naranco'));
  assert.ok(narancoSeg, 'Seeded Naranco segment should exist');
  const detail = getSegmentWithEfforts(narancoSeg.id);
  assert.ok(detail && detail.efforts.length >= 2, 'Naranco segment should match multiple historical runs');

  // Verificar detalle enriquecido de actividad existente
  const actDetail = getActivityById('act_seed_mtn_1');
  assert.ok(actDetail);
  assert.ok(actDetail.kmSplits && actDetail.kmSplits.length >= 10);
  assert.ok(actDetail.segmentEfforts && actDetail.segmentEfforts.length >= 1);
  assert.ok(actDetail.hrZones && actDetail.hrZones.length === 5);

  // Crear un nuevo segmento personalizado en un recorrido con subida y emparejarlo
  const routePts = Array.from({ length: 60 }, (_, i) => ({
    t: i * 15,
    lat: 43.5 + i * 0.00045,
    lon: -5.9 + i * 0.0002,
    ele: i < 10 ? 100 : i < 45 ? 100 + (i - 10) * 6 : 310,
    hr: 158,
    watts: 260,
    dist: i * 55,
  }));
  const climbs = detectClimbCandidates(routePts);
  assert.ok(climbs.length >= 1, 'Should detect synthetic climb >45m gain and >3% grade');

  const baseActivity = createActivity({
    id: 'act_seg_test_climb',
    externalId: null,
    source: 'gpx',
    sport: 'trail',
    subSport: 'Trail Running',
    title: 'Subida de Prueba Segmento',
    description: null,
    startedAt: new Date().toISOString(),
    durationSec: 885,
    movingTimeSec: 885,
    distanceMeters: 3245,
    elevationGain: 210,
    elevationLoss: 0,
    avgSpeedMs: 3.66,
    maxSpeedMs: 4.5,
    avgHr: 158,
    maxHr: 174,
    avgWatts: null,
    normalizedPower: null,
    maxWatts: null,
    avgCadence: 166,
    calories: 320,
    tss: 44,
    rpe: 7,
    gearId: null,
    worldName: null,
    polyline: null,
    startLat: 43.5,
    startLon: -5.9,
    points: routePts,
    strengthLogs: [],
    totalVolumeKg: null,
    laps: [],
    extras: null,
    createdAt: new Date().toISOString(),
  });

  const built = buildSegmentFromRange({
    activity: baseActivity,
    points: routePts,
    startDistM: climbs[0].startDistM,
    endDistM: climbs[0].endDistM,
    name: 'Test Ascenso Sintético',
    category: 'climb',
  });
  assert.ok(built);
  const createdSeg = createSegmentAndMatch(built);
  assert.ok(createdSeg.matchedEfforts >= 1);

  const directMatch = matchPointsToSegment(baseActivity, routePts, built);
  assert.ok(directMatch && directMatch.durationSec > 100);
});

test('MyWhoosh native sync engine encrypts secrets, validates URLs, refreshes tokens and imports FIT/BOM-GPX rides', async () => {
  // 1. Cifrado simétrico AES-256-GCM
  const cipher = encryptSecret('mi-clave-super-secreta');
  assert.ok(cipher.startsWith('v1:'));
  assert.notEqual(cipher, 'mi-clave-super-secreta');
  assert.equal(decryptSecret(cipher), 'mi-clave-super-secreta');

  // 2. Decodificación exp JWT
  const futureExp = Math.floor(Date.now() / 1000) + 14 * 86400;
  const makeJwt = (exp: number) =>
    `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.sig`;
  const validJwt = makeJwt(futureExp);
  const soonExpiringJwt = makeJwt(Math.floor(Date.now() / 1000) + 3600);
  assert.equal(decodeJwtExpiry(validJwt), futureExp);

  // 3. Validación anti-SSRF de URLs firmadas
  assert.doesNotThrow(() =>
    validateMyWhooshDownloadUrl('https://mywhooshprod.s3.eu-west-1.amazonaws.com/ride/123/abc.fit?X-Amz-Signature=deadbeef')
  );
  for (const unsafe of [
    'http://mywhooshprod.s3.amazonaws.com/ride.fit',
    'https://localhost/ride.fit',
    'https://127.0.0.1/ride.fit',
    'https://192.168.1.47/ride.fit',
    'https://evil.example.com/ride.fit',
  ]) {
    assert.throws(() => validateMyWhooshDownloadUrl(unsafe), `Should reject unsafe URL: ${unsafe}`);
  }

  // 4. Parseo de respuesta de actividades con distintos formatos de fecha
  const parsedPage = parseMyWhooshActivityPage(
    {
      data: {
        totalPages: 1,
        results: [
          {
            id: 'mw-act-1',
            activityFileId: 'mw-file-1',
            title: 'Jebel Jais Climb',
            startDatetime: '2026-11-05T17:30:00.000Z',
            worldName: 'Arabia',
          },
          {
            id: 'mw-act-2',
            activityFileId: 'mw-file-2',
            title: 'Hudayriyat Evening Spin',
            date: 1762444800_000,
          },
        ],
      },
    },
    1
  );
  assert.equal(parsedPage.items.length, 2);
  assert.equal(parsedPage.items[0].activityFileId, 'mw-file-1');
  assert.ok(parsedPage.items[1].startedAt?.startsWith('2025-'));

  // 5. Detección binaria de FIT / DMS y GPX con BOM UTF-8
  const bomGpx = Buffer.concat([
    Buffer.from([0xef, 0xbb, 0xbf]),
    Buffer.from(
      `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="MyWhoosh" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
  <trk><name>Hudayriyat Evening Spin</name><type>VirtualRide</type><trkseg>
    <trkpt lat="24.410" lon="54.340"><ele>12</ele><time>2026-11-06T18:00:00Z</time><extensions><power>210</power><gpxtpx:TrackPointExtension><gpxtpx:hr>145</gpxtpx:hr><gpxtpx:cad>88</gpxtpx:cad></gpxtpx:TrackPointExtension></extensions></trkpt>
    <trkpt lat="24.414" lon="54.345"><ele>15</ele><time>2026-11-06T18:05:00Z</time><extensions><power>235</power><gpxtpx:TrackPointExtension><gpxtpx:hr>152</gpxtpx:hr><gpxtpx:cad>91</gpxtpx:cad></gpxtpx:TrackPointExtension></extensions></trkpt>
    <trkpt lat="24.418" lon="54.350"><ele>18</ele><time>2026-11-06T18:10:00Z</time><extensions><power>245</power><gpxtpx:TrackPointExtension><gpxtpx:hr>158</gpxtpx:hr><gpxtpx:cad>92</gpxtpx:cad></gpxtpx:TrackPointExtension></extensions></trkpt>
  </trkseg></trk>
</gpx>`,
      'utf8'
    ),
  ]);
  const extractedBom = extractMyWhooshActivityBuffer(bomGpx, 'mw-act-2');
  assert.equal(extractedBom.fileName, 'mywhoosh_mw-act-2.gpx');

  // Construir FIT binario real con evento incompleto (caso FitTrackee) y timestamp válido
  const encoder = new FitEncoder();
  const baseDate = new Date('2026-11-05T17:30:00Z');
  const fitTs = FitEncoder.toFitTimestamp(baseDate);
  const degToSemi = (deg: number) => Math.round((deg * 2147483648) / 180);
  encoder.writeMessage(0, [
    { number: 0, size: 1, baseType: FitBaseType.Enum, value: 4 },
    { number: 4, size: 4, baseType: FitBaseType.Uint32, value: fitTs },
  ], 0);
  encoder.writeMessage(18, [
    { number: 253, size: 4, baseType: FitBaseType.Uint32, value: fitTs + 1200 },
    { number: 2, size: 4, baseType: FitBaseType.Uint32, value: fitTs },
    { number: 5, size: 1, baseType: FitBaseType.Enum, value: 2 }, // cycling
    { number: 6, size: 1, baseType: FitBaseType.Enum, value: 58 }, // virtual_activity
    { number: 7, size: 4, baseType: FitBaseType.Uint32, value: 1200 * 1000 },
    { number: 8, size: 4, baseType: FitBaseType.Uint32, value: 1200 * 1000 },
    { number: 9, size: 4, baseType: FitBaseType.Uint32, value: 12500 * 100 },
    { number: 20, size: 2, baseType: FitBaseType.Uint16, value: 245 }, // avg_power
  ], 1);
  encoder.writeMessage(20, [
    { number: 253, size: 4, baseType: FitBaseType.Uint32, value: fitTs },
    { number: 0, size: 4, baseType: FitBaseType.Sint32, value: degToSemi(23.40) },
    { number: 1, size: 4, baseType: FitBaseType.Sint32, value: degToSemi(52.20) },
    { number: 5, size: 4, baseType: FitBaseType.Uint32, value: 0 },
    { number: 7, size: 2, baseType: FitBaseType.Uint16, value: 240 },
    { number: 3, size: 1, baseType: FitBaseType.Uint8, value: 150 },
    { number: 4, size: 1, baseType: FitBaseType.Uint8, value: 90 },
  ], 2);
  encoder.writeMessage(20, [
    { number: 253, size: 4, baseType: FitBaseType.Uint32, value: fitTs + 1200 },
    { number: 0, size: 4, baseType: FitBaseType.Sint32, value: degToSemi(23.48) },
    { number: 1, size: 4, baseType: FitBaseType.Sint32, value: degToSemi(52.24) },
    { number: 5, size: 4, baseType: FitBaseType.Uint32, value: 12500 * 100 },
    { number: 7, size: 2, baseType: FitBaseType.Uint16, value: 255 },
    { number: 3, size: 1, baseType: FitBaseType.Uint8, value: 164 },
    { number: 4, size: 1, baseType: FitBaseType.Uint8, value: 94 },
  ], 2);
  const fitUint8 = encoder.close();
  const fitBuf = Buffer.from(fitUint8.buffer, fitUint8.byteOffset, fitUint8.byteLength);

  // 6. Mock completo de API MyWhoosh (login + player-data + refresh 401->200 + S3 FIT/GPX)
  let refreshedOnce = false;
  let activitiesCalls = 0;
  const mockFetch: FetchLike = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const authHeader =
      init?.headers && !Array.isArray(init.headers)
        ? (init.headers as Record<string, string>).Authorization || (init.headers as Record<string, string>).authorization
        : undefined;

    if (url.includes('/http-service/api/login')) {
      return new Response(
        JSON.stringify({
          Success: true,
          AccessToken: soonExpiringJwt,
          RefreshToken: 'mw-refresh-1',
          WhooshId: 'rider-999',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/http-service/api/tokens/generate')) {
      refreshedOnce = true;
      return new Response(
        JSON.stringify({
          AccessToken: validJwt,
          RefreshToken: 'mw-refresh-2',
          WhooshId: 'rider-999',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/player/player-data')) {
      return new Response(
        JSON.stringify({
          PlayerDataStruct: {
            PlayerProfileStruct: { PlayerFirstName: 'Raul', PlayerLastName: 'Oviedo' },
            PlayerPersonalStruct: { FtpPlayer: 262 },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/v2/rider/profile/activities')) {
      activitiesCalls++;
      if (authHeader === `Bearer ${soonExpiringJwt}`) {
        return new Response('Unauthorized', { status: 401 });
      }
      return new Response(
        JSON.stringify({
          data: {
            totalPages: 1,
            results: [
              {
                id: 'mw-fit-100',
                activityFileId: 'file-fit-100',
                title: 'Subida Jebel Jais',
                startDatetime: '2026-11-05T17:30:00.000Z',
                worldName: 'Arabia',
              },
              {
                id: 'mw-gpx-101',
                activityFileId: 'file-gpx-101',
                title: 'Hudayriyat Evening Spin',
                startDatetime: '2026-11-06T18:00:00.000Z',
                worldName: 'Hudayriyat',
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/v2/rider/profile/download-activity-file')) {
      const parsedBody = JSON.parse(String(init?.body || '{}')) as { fileId?: string };
      const signed =
        parsedBody.fileId === 'file-fit-100'
          ? 'https://mywhooshprod.s3.eu-west-1.amazonaws.com/ride/rider-999/file-fit-100.dms'
          : 'https://mywhooshprod.s3.eu-west-1.amazonaws.com/ride/rider-999/file-gpx-101.gpx';
      return new Response(JSON.stringify({ data: signed }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('file-fit-100.dms')) {
      assert.equal(authHeader, undefined, 'Must not forward Bearer token to S3');
      return new Response(new Uint8Array(fitBuf), { status: 200 });
    }
    if (url.includes('file-gpx-101.gpx')) {
      assert.equal(authHeader, undefined, 'Must not forward Bearer token to S3');
      return new Response(new Uint8Array(bomGpx), { status: 200 });
    }
    return new Response('Not found', { status: 404 });
  };

  const connectedStatus = await connectMyWhooshAccount(
    {
      email: 'raul@example.com',
      password: 'secret-password',
      rememberPassword: false,
      autoSyncEnabled: true,
      syncIntervalMin: 15,
    },
    mockFetch
  );
  assert.equal(connectedStatus.connected, true);
  assert.equal(connectedStatus.riderName, 'Raul Oviedo');
  assert.equal(connectedStatus.ftpWatts, 262);
  assert.equal(connectedStatus.hasSavedPassword, false);
  assert.equal(connectedStatus.autoSyncEnabled, true);

  const firstSync = await syncMyWhooshActivities({ fetchImpl: mockFetch });
  assert.equal(refreshedOnce, true, 'Should refresh soon-to-expire token automatically');
  assert.ok(activitiesCalls >= 1);
  assert.equal(firstSync.imported, 2);
  assert.equal(firstSync.failed, 0);

  const allActivities = listActivities({ sport: 'mywhoosh' });
  const fitImported = allActivities.find((a) => a.externalId === 'mywhoosh_mw-fit-100');
  const gpxImported = allActivities.find((a) => a.externalId === 'mywhoosh_mw-gpx-101');
  assert.ok(fitImported, 'FIT activity from MyWhoosh should be persisted');
  assert.equal(fitImported.source, 'mywhoosh');
  assert.equal(fitImported.title, 'Subida Jebel Jais');
  assert.equal(fitImported.worldName, 'Arabia');
  assert.ok(gpxImported, 'BOM-GPX activity from MyWhoosh should be persisted');
  assert.equal(gpxImported.worldName, 'Hudayriyat');

  // Segunda sincronización debe omitir las 2 existentes sin duplicar
  const secondSync = await syncMyWhooshActivities({ fetchImpl: mockFetch });
  assert.equal(secondSync.imported, 0);
  assert.equal(secondSync.skipped, 2);

  // Preferencias y desconexión mantienen actividades
  const updatedPrefs = updateMyWhooshSyncPreferences({ autoSyncEnabled: false, syncIntervalMin: 30 });
  assert.equal(updatedPrefs.autoSyncEnabled, false);
  assert.equal(updatedPrefs.syncIntervalMin, 30);

  const afterDisconnect = disconnectMyWhoosh();
  assert.equal(afterDisconnect.connected, false);
  assert.ok(getMyWhooshStatus().importedCount >= 2, 'Imported MyWhoosh rides remain in Bilifit after disconnect');
});

test('Huawei Health parsers, Health Sync smart bundling, local watch folder and Google Drive sync work end-to-end', async () => {
  // 1. Parser HiTrack nativo (ignora centinelas lat=90,lon=-80 y lat=0,lon=0)
  const hitrackText = [
    'tp=lbs;k=1;lat=0.0;lon=0.0;alt=0;t=0',
    'tp=lbs;k=2;lat=43.37845;lon=-5.81892;alt=193;t=1785219720',
    'tp=lbs;k=3;lat=43.38120;lon=-5.81650;alt=210;t=1785220020',
    'tp=lbs;k=4;lat=90.0;lon=-80.0;alt=0;t=0',
    'tp=h-r;k=1785219720;v=142',
    'tp=h-r;k=1785220020;v=164',
    'tp=s-r;k=1785219720;v=168',
    'tp=s-r;k=1785220020;v=174',
    'tp=alti;k=1785219720;v=195.5',
    'tp=alti;k=1785220020;v=214.0',
    'tp=rs;k=0;v=33',
  ].join('\n');

  const hiParsed = parseHiTrackText(hitrackText, {
    fileName: 'HiTrack_1785219720000',
    sportTypeCode: 4,
    startTimeMs: 1785219720_000,
    totalTimeMs: 300_000,
    totalDistanceM: 1250,
    caloriesKcal: 112,
    steps: 1480,
  });
  assert.equal(hiParsed.sport, 'running');
  assert.equal(hiParsed.distanceMeters, 1250);
  assert.equal(hiParsed.calories, 112);
  assert.equal(hiParsed.extras?.steps, 1480);
  assert.ok(hiParsed.points.length >= 2);
  assert.ok(hiParsed.points.every((p) => p.lat !== 90 && p.lat !== 0));

  // 2. Parser JSON Centro de Privacidad Huawei (incluyendo partTimeMap malformado) + ZIP
  const huaweiPrivacyJson = `[{
    "recordDay": 20260728,
    "partTimeMap": {0:1234, 60:5678},
    "motionPathData": [{
      "sportType": 282,
      "startTime": 1785314067000,
      "timeZone": "+0200",
      "attribute": "HW_EXT_TRACK_DETAIL@is${hitrackText.replace(/\n/g, '\\n')}&&HW_EXT_TRACK_SIMPLIFY@is{\\"totalDistance\\": 6420, \\"totalTime\\": 2700000, \\"totalCalories\\": 512000, \\"avgHeartRate\\": 138, \\"maxHeartRate\\": 166, \\"totalSteps\\": 7890}"
    }]
  }]`;
  const motionList = parseHuaweiMotionPathJson(huaweiPrivacyJson, 'motion path detail data.json');
  assert.equal(motionList.length, 1);
  assert.equal(motionList[0].sport, 'mountain');
  assert.equal(motionList[0].distanceMeters, 6420);
  assert.equal(motionList[0].calories, 512);
  assert.equal(motionList[0].extras?.steps, 7890);

  const privacyZip = new JSZip();
  privacyZip.file('Motion path detail data & description/motion path detail data1785314067.json', huaweiPrivacyJson);
  const privacyZipBuf = await privacyZip.generateAsync({ type: 'nodebuffer' });
  const zipParsed = await parseUploadedActivityFile('huawei_privacy_export.zip', privacyZipBuf);
  assert.equal(zipParsed.activities.length, 1);
  assert.equal(zipParsed.activities[0].sport, 'mountain');

  // 3. Health Sync CSV + agrupación inteligente (.fit > .tcx > .gpx, ignorando .kml)
  const csvSample = [
    'Aplicación de origen,Tipo de actividad,Nombre de la actividad,Fecha,Hora,Tiempo transcurrido,Tiempo activo,Distancia (km),Calorías (kcal),Pasos,Frecuencia cardíaca media,Frecuencia cardíaca máxima,Velocidad media,Máxima velocidad,Estilo principal,Número de brazadas,Número de largos',
    'HuaweiHealth,RUNNING,Rodaje Naranco Matinal,2026.07.28 08.22,08:22:00,1809,1806,4.2,319.0,5120,152,169,8.37,14.76,,0,0',
  ].join('\n');
  const csvMeta = parseHealthSyncCsv(csvSample);
  assert.ok(csvMeta);
  assert.equal(csvMeta.activityName, 'Rodaje Naranco Matinal');
  assert.equal(csvMeta.steps, 5120);
  assert.equal(csvMeta.originApp, 'HuaweiHealth');

  // Construir FIT válido de Health Sync
  const encoder = new FitEncoder();
  const runDate = new Date('2026-07-28T06:22:00Z');
  const fitTs = FitEncoder.toFitTimestamp(runDate);
  const degToSemi = (deg: number) => Math.round((deg * 2147483648) / 180);
  encoder.writeMessage(0, [
    { number: 0, size: 1, baseType: FitBaseType.Enum, value: 4 },
    { number: 4, size: 4, baseType: FitBaseType.Uint32, value: fitTs },
  ], 0);
  encoder.writeMessage(18, [
    { number: 253, size: 4, baseType: FitBaseType.Uint32, value: fitTs + 1806 },
    { number: 2, size: 4, baseType: FitBaseType.Uint32, value: fitTs },
    { number: 5, size: 1, baseType: FitBaseType.Enum, value: 1 }, // running
    { number: 7, size: 4, baseType: FitBaseType.Uint32, value: 1809 * 1000 },
    { number: 8, size: 4, baseType: FitBaseType.Uint32, value: 1806 * 1000 },
    { number: 9, size: 4, baseType: FitBaseType.Uint32, value: 4200 * 100 },
  ], 1);
  encoder.writeMessage(20, [
    { number: 253, size: 4, baseType: FitBaseType.Uint32, value: fitTs },
    { number: 0, size: 4, baseType: FitBaseType.Sint32, value: degToSemi(43.378) },
    { number: 1, size: 4, baseType: FitBaseType.Sint32, value: degToSemi(-5.818) },
    { number: 5, size: 4, baseType: FitBaseType.Uint32, value: 0 },
    { number: 3, size: 1, baseType: FitBaseType.Uint8, value: 145 },
  ], 2);
  encoder.writeMessage(20, [
    { number: 253, size: 4, baseType: FitBaseType.Uint32, value: fitTs + 1806 },
    { number: 0, size: 4, baseType: FitBaseType.Sint32, value: degToSemi(43.395) },
    { number: 1, size: 4, baseType: FitBaseType.Sint32, value: degToSemi(-5.805) },
    { number: 5, size: 4, baseType: FitBaseType.Uint32, value: 4200 * 100 },
    { number: 3, size: 1, baseType: FitBaseType.Uint8, value: 162 },
  ], 2);
  const fitUint8 = encoder.close();
  const hsFitBuf = Buffer.from(fitUint8.buffer, fitUint8.byteOffset, fitUint8.byteLength);

  const gpxDummy = Buffer.from(
    `<gpx version="1.1"><trk><name>RUNNING</name><trkseg><trkpt lat="43.378" lon="-5.818"><time>2026-07-28T06:22:00Z</time></trkpt></trkseg></trk></gpx>`,
    'utf8'
  );

  const grouped = groupHealthSyncFiles([
    { fileName: '2026.07.28 08.22-RUNNING.kml', item: 'kml' },
    { fileName: '2026.07.28 08.22-RUNNING.gpx', item: 'gpx' },
    { fileName: '2026.07.28 08.22-RUNNING.fit', item: 'fit' },
    { fileName: 'RUNNING 2026.07.28 08.22 Strava.csv', item: 'csv' },
  ]);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].primary.item, 'fit');
  assert.equal(grouped[0].csvMetaItem?.item, 'csv');

  const batchParsed = await parseUploadedActivityBatch([
    { fileName: '2026.07.28 08.22-RUNNING.gpx', buffer: gpxDummy },
    { fileName: '2026.07.28 08.22-RUNNING.fit', buffer: hsFitBuf },
    { fileName: 'RUNNING 2026.07.28 08.22 Strava.csv', buffer: Buffer.from(csvSample, 'utf8') },
  ]);
  assert.equal(batchParsed.activities.length, 1);
  assert.equal(batchParsed.activities[0].title, 'Rodaje Naranco Matinal');
  assert.equal(batchParsed.activities[0].extras?.steps, 5120);

  // 4. Sincronización automática desde carpeta local (Watch Folder)
  const watchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bilifit-huawei-watch-'));
  try {
    fs.writeFileSync(path.join(watchDir, '2026.07.28 08.22-RUNNING.fit'), hsFitBuf);
    fs.writeFileSync(path.join(watchDir, '2026.07.28 08.22-RUNNING.gpx'), gpxDummy);
    fs.writeFileSync(path.join(watchDir, 'RUNNING 2026.07.28 08.22 Strava.csv'), csvSample, 'utf8');

    updateHuaweiPreferences({ watchDir, autoSyncEnabled: true, syncIntervalMin: 15 });
    const folderSync1 = await syncHuaweiActivities({ mode: 'folder' });
    assert.equal(folderSync1.imported, 1);
    assert.equal(folderSync1.failed, 0);

    const huaweiActs = listActivities({ sport: 'running' }).filter((a) => a.source === 'huawei');
    assert.ok(huaweiActs.some((a) => a.title === 'Rodaje Naranco Matinal'));

    const folderSync2 = await syncHuaweiActivities({ mode: 'folder' });
    assert.equal(folderSync2.imported, 0);
    assert.equal(folderSync2.skipped, 1);
  } finally {
    fs.rmSync(watchDir, { recursive: true, force: true });
  }

  // 5. Google Drive OAuth + autodescubrimiento carpeta + descarga priorizada (.fit > .gpx) + CSV
  updateHuaweiPreferences({
    googleClientId: 'google-client-123',
    googleClientSecret: 'google-secret-xyz',
  });
  const authUrl = getGoogleDriveAuthUrl('http://localhost:3000', 'state-abc');
  assert.ok(authUrl.includes('drive.readonly') && authUrl.includes('state=state-abc'));

  // Segunda sesión distinta (Caminata 2026.08.15) para probar descarga desde Drive sin colisionar con la de carpeta
  const encWalk = new FitEncoder();
  const walkDate = new Date('2026-08-15T07:10:00Z');
  const walkFitTs = FitEncoder.toFitTimestamp(walkDate);
  encWalk.writeMessage(0, [
    { number: 0, size: 1, baseType: FitBaseType.Enum, value: 4 },
    { number: 4, size: 4, baseType: FitBaseType.Uint32, value: walkFitTs },
  ], 0);
  encWalk.writeMessage(18, [
    { number: 253, size: 4, baseType: FitBaseType.Uint32, value: walkFitTs + 2400 },
    { number: 2, size: 4, baseType: FitBaseType.Uint32, value: walkFitTs },
    { number: 5, size: 1, baseType: FitBaseType.Enum, value: 11 }, // walking
    { number: 7, size: 4, baseType: FitBaseType.Uint32, value: 2400 * 1000 },
    { number: 8, size: 4, baseType: FitBaseType.Uint32, value: 2400 * 1000 },
    { number: 9, size: 4, baseType: FitBaseType.Uint32, value: 3100 * 100 },
  ], 1);
  encWalk.writeMessage(20, [
    { number: 253, size: 4, baseType: FitBaseType.Uint32, value: walkFitTs },
    { number: 0, size: 4, baseType: FitBaseType.Sint32, value: degToSemi(43.370) },
    { number: 1, size: 4, baseType: FitBaseType.Sint32, value: degToSemi(-5.840) },
    { number: 5, size: 4, baseType: FitBaseType.Uint32, value: 0 },
  ], 2);
  const walkFitUint8 = encWalk.close();
  const walkFitBuf = Buffer.from(walkFitUint8.buffer, walkFitUint8.byteOffset, walkFitUint8.byteLength);
  const walkCsv = [
    'Aplicación de origen,Tipo de actividad,Nombre de la actividad,Fecha,Hora,Tiempo transcurrido,Tiempo activo,Distancia (km),Calorías (kcal),Pasos',
    'HuaweiHealth,WALKING,Paseo Senda del Oso,2026.08.15 09.10,09:10:00,2400,2400,3.1,195,4320',
  ].join('\n');

  let gpxDownloadAttempted = false;
  const mockGoogleFetch: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(
        JSON.stringify({
          access_token: 'gdrive-access-token',
          refresh_token: 'gdrive-refresh-token',
          expires_in: 3600,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/drive/v3/about')) {
      return new Response(JSON.stringify({ user: { emailAddress: 'raul@gmail.com' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.includes('/drive/v3/files') && url.includes('application%2Fvnd.google-apps.folder')) {
      return new Response(
        JSON.stringify({
          files: [{ id: 'folder-hs-1', name: 'Health Sync Actividades', mimeType: 'application/vnd.google-apps.folder' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/drive/v3/files/file-walk-fit?alt=media')) {
      return new Response(new Uint8Array(walkFitBuf), { status: 200 });
    }
    if (url.includes('/drive/v3/files/file-walk-gpx?alt=media')) {
      gpxDownloadAttempted = true;
      return new Response(new Uint8Array(gpxDummy), { status: 200 });
    }
    if (url.includes('/drive/v3/files/file-walk-csv?alt=media')) {
      return new Response(walkCsv, { status: 200 });
    }
    if (url.includes('/drive/v3/files?')) {
      return new Response(
        JSON.stringify({
          files: [
            { id: 'file-walk-gpx', name: '2026.08.15 09.10-WALKING.gpx' },
            { id: 'file-walk-fit', name: '2026.08.15 09.10-WALKING.fit' },
            { id: 'file-walk-csv', name: 'WALKING 2026.08.15 09.10 Strava.csv' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('Not found', { status: 404 });
  };

  const gdStatus = await exchangeGoogleDriveCode('auth-code-1', 'http://localhost:3000', mockGoogleFetch);
  assert.equal(gdStatus.googleConnected, true);
  assert.equal(gdStatus.googleAccountEmail, 'raul@gmail.com');
  assert.equal(gdStatus.driveFolderId, 'folder-hs-1');
  assert.equal(gdStatus.driveFolderName, 'Health Sync Actividades');

  const driveSync = await syncHuaweiActivities({ mode: 'drive', fetchImpl: mockGoogleFetch });
  assert.equal(driveSync.imported, 1);
  assert.equal(gpxDownloadAttempted, false, 'Should only download .fit and skip redundant .gpx in Drive bundle');

  const walkImported = listActivities({ sport: 'walking' }).find((a) => a.title === 'Paseo Senda del Oso');
  assert.ok(walkImported, 'Google Drive Huawei walk should be imported with CSV title under walking sport');
  assert.equal(walkImported.sport, 'walking');
  assert.equal(walkImported.subSport, 'Caminar');
  assert.equal(walkImported.source, 'huawei');
  assert.equal(walkImported.extras?.steps, 4320);

  const afterGdDisconnect = disconnectGoogleDrive();
  assert.equal(afterGdDisconnect.googleConnected, false);
  assert.ok(getHuaweiStatus().importedCount >= 2);
});

test('Caminar (walking) sport classification, analytics, DB backfill, and Oscuro map tile layer', async () => {
  assert.equal(sportLabel('walking'), 'Caminar');
  assert.equal(sportColor('walking'), '#F59E0B');

  // 1. GPX / TCX / Strava / Huawei mapping for walking vs mountain
  const walkGpx = `<?xml version="1.0" encoding="UTF-8"?>
  <gpx version="1.1" creator="Reloj GPS">
    <trk>
      <name>Caminata por el Parque</name>
      <type>walking</type>
      <trkseg>
        <trkpt lat="43.3600" lon="-5.8500"><ele>220</ele><time>2026-09-01T08:00:00Z</time></trkpt>
        <trkpt lat="43.3645" lon="-5.8500"><ele>225</ele><time>2026-09-01T08:05:00Z</time></trkpt>
        <trkpt lat="43.3690" lon="-5.8500"><ele>222</ele><time>2026-09-01T08:10:00Z</time></trkpt>
      </trkseg>
    </trk>
  </gpx>`;
  const gpxWalk = parseGpxString(walkGpx, 'paseo.gpx');
  assert.equal(gpxWalk.sport, 'walking');
  assert.equal(gpxWalk.subSport, 'Caminar');

  const walkTcx = `<?xml version="1.0" encoding="UTF-8"?>
  <TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">
    <Activities>
      <Activity Sport="Walking">
        <Id>2026-09-02T09:00:00Z</Id>
        <Notes>Paseo Matinal</Notes>
        <Lap StartTime="2026-09-02T09:00:00Z">
          <TotalTimeSeconds>600</TotalTimeSeconds>
          <DistanceMeters>1000</DistanceMeters>
          <Track>
            <Trackpoint><Time>2026-09-02T09:00:00Z</Time><Position><LatitudeDegrees>43.360</LatitudeDegrees><LongitudeDegrees>-5.850</LongitudeDegrees></Position><AltitudeMeters>220</AltitudeMeters><Cadence>56</Cadence></Trackpoint>
            <Trackpoint><Time>2026-09-02T09:05:00Z</Time><Position><LatitudeDegrees>43.3645</LatitudeDegrees><LongitudeDegrees>-5.850</LongitudeDegrees></Position><AltitudeMeters>222</AltitudeMeters><Cadence>58</Cadence></Trackpoint>
            <Trackpoint><Time>2026-09-02T09:10:00Z</Time><Position><LatitudeDegrees>43.3690</LatitudeDegrees><LongitudeDegrees>-5.850</LongitudeDegrees></Position><AltitudeMeters>224</AltitudeMeters><Cadence>57</Cadence></Trackpoint>
          </Track>
        </Lap>
      </Activity>
    </Activities>
  </TrainingCenterDatabase>`;
  const tcxWalk = parseTcxString(walkTcx, 'paseo.tcx');
  assert.equal(tcxWalk.sport, 'walking');
  assert.equal(tcxWalk.subSport, 'Caminar');
  assert.equal(tcxWalk.avgCadence, 114); // 57 * 2 spm

  const hiWalk = parseHiTrackText(
    [
      'tp=lbs;k=1;lat=43.3600;lon=-5.8500;alt=220;t=1785400000;',
      'tp=lbs;k=2;lat=43.3645;lon=-5.8500;alt=225;t=1785400300;',
      'tp=s-r;k=1785400060;v=112;',
      'tp=s-r;k=1785400120;v=116;',
    ].join('\n'),
    {
      fileName: 'HiTrack_1785400000',
      sportTypeCode: 5,
      startTimeMs: 1785400000_000,
      totalTimeMs: 300_000,
      totalDistanceM: 500,
    }
  );
  assert.equal(hiWalk.sport, 'walking');
  assert.equal(hiWalk.subSport, 'Caminar');
  assert.ok(hiWalk.points.some((p) => p.cad === 112), 'Already-spm walking cadence >= 80 must not double');

  assert.equal(mapStravaSport('Walk', 'Walk', 'Paseo urbano').sport, 'walking');
  assert.equal(mapStravaSport('Hike', 'Hike', 'Subida al Angliru').sport, 'mountain');
  assert.equal(mapStravaSport('Run', 'TrailRun', 'Trail Picos').sport, 'trail');
  assert.equal(sportLabel('mountain'), 'Senderismo');
  assert.equal(sportLabel('trail'), 'Trail Running');
  assert.equal(sportColor('trail'), '#84CC16');

  // 2. Walking pace zones and stride length extras
  const walkPts = enrichPointsTelemetry(
    [
      { t: 0, lat: 43.36, lon: -5.85, ele: 220, speed: 1.55, cad: 58, hr: 105 },
      { t: 60, lat: 43.3608, lon: -5.85, ele: 222, speed: 1.65, cad: 60, hr: 110 },
      { t: 120, lat: 43.3617, lon: -5.85, ele: 224, speed: 1.75, cad: 62, hr: 114 },
      { t: 180, lat: 43.3626, lon: -5.85, ele: 225, speed: 1.6, cad: 59, hr: 112 },
    ],
    'walking'
  );
  const walkZones = computePaceZones(walkPts, 'walking');
  assert.equal(walkZones.length, 5);
  assert.ok(walkZones.some((z) => z.seconds > 0 && z.zone !== 'Z1'), 'Walking pace zones should differentiate walking speeds');

  const walkExtras = computeSessionExtras(
    {
      sport: 'walking',
      durationSec: 180,
      movingTimeSec: 180,
      distanceMeters: 295,
      elevationGain: 5,
      avgSpeedMs: 1.64,
      avgHr: 110,
      avgWatts: null,
      normalizedPower: null,
      extras: null,
    },
    walkPts
  );
  assert.ok(walkExtras.avgStrideLenM && walkExtras.avgStrideLenM > 0.5 && walkExtras.avgStrideLenM < 1.3);
  assert.ok(walkExtras.gapSpeedMs && walkExtras.gapSpeedMs > 1.4);

  // 3. DB backfill migrates legacy Caminata rows from mountain -> walking without touching genuine mountain hikes
  const db = getDb();
  const legacyWalkId = 'act_legacy_walk_test';
  const realHikeId = 'act_real_hike_test';
  db.prepare(
    `INSERT INTO activities (id, external_id, source, sport, sub_sport, title, started_at, duration_sec, moving_time_sec, distance_meters, elevation_gain, elevation_loss, tss, created_at)
     VALUES (?, ?, 'huawei', 'mountain', 'Caminata', 'Paseo Antiguo', '2026-07-05T08:39:00Z', 1800, 1800, 2500, 30, 30, 20, '2026-07-05T09:15:00Z')`
  ).run(legacyWalkId, 'huawei_ht_1783240740000_5');
  db.prepare(
    `INSERT INTO activities (id, external_id, source, sport, sub_sport, title, started_at, duration_sec, moving_time_sec, distance_meters, elevation_gain, elevation_loss, tss, created_at)
     VALUES (?, ?, 'huawei', 'mountain', 'Senderismo', 'Ruta Picos', '2026-07-06T08:00:00Z', 7200, 7200, 14000, 950, 950, 120, '2026-07-06T10:30:00Z')`
  ).run(realHikeId, 'huawei_ht_1783324800000_282');

  const migratedWalks = backfillWalkingActivities(db);
  assert.ok(migratedWalks >= 1);
  assert.equal(getActivityById(legacyWalkId)?.sport, 'walking');
  assert.equal(getActivityById(legacyWalkId)?.subSport, 'Caminar');
  assert.equal(getActivityById(realHikeId)?.sport, 'mountain');

  // 4. ActivityMap Oscuro mode uses OpenFreeMap monochrome dark vector style + monochrome grayscale fallback (no CartoDB API key tile URL)
  const mapSource = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'ActivityMap.tsx'), 'utf8');
  const cssSource = fs.readFileSync(path.join(process.cwd(), 'src', 'app', 'globals.css'), 'utf8');
  assert.ok(!mapSource.includes('basemaps.cartocdn.com'), 'CartoDB dark tiles require API keys and must not be used');
  assert.ok(mapSource.includes('DARK_MAP_STYLE'));
  const tileSource = fs.readFileSync(path.join(process.cwd(), 'src', 'lib', 'map-tile-layers.ts'), 'utf8');
  assert.ok(tileSource.includes("className: 'bilifit-dark-tiles'"));
  assert.ok(cssSource.includes('grayscale(100%)'), 'Fallback raster dark filter must be fully desaturated monochrome');
  assert.ok(cssSource.includes('.bilifit-map-dark'));
  assert.ok(fs.existsSync(path.join(process.cwd(), 'public', 'vendor', 'maplibre-gl-worker.mjs')));
  const pkgJson = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')) as {
    scripts?: Record<string, string>;
  };
  assert.equal(pkgJson.scripts?.postinstall, undefined, 'postinstall must not reference scripts/ before Docker builder stage COPY . .');

  assert.equal(DARK_MAP_STYLE.version, 8);
  assert.equal(DARK_MAP_BACKGROUND, '#212121');
  assert.ok(DARK_MAP_ATTRIBUTION.includes('OpenFreeMap'));
  const openMapTiles = DARK_MAP_STYLE.sources.openmaptiles as { type: string; url?: string };
  assert.equal(openMapTiles.type, 'vector');
  assert.equal(openMapTiles.url, 'https://tiles.openfreemap.org/planet');
  assert.ok(DARK_MAP_STYLE.layers.length >= 25);

  // Verify every hex color in DARK_MAP_STYLE stays neutral monochrome/charcoal (max channel spread <= 14)
  const hexMatches = JSON.stringify(DARK_MAP_STYLE).match(/#[0-9a-fA-F]{6}/g) ?? [];
  assert.ok(hexMatches.length >= 20);
  for (const hex of hexMatches) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    assert.ok(spread <= 14, `Expected monochrome/slate tone in Oscuro map style, got ${hex} (spread=${spread})`);
  }

  // 5. Splitting Senderismo (mountain) vs Trail Running (trail), syncing subSport on edit, and DB backfills
  assert.equal(isMismatchedSubSport('mountain', 'Caminar'), true);
  assert.equal(isMismatchedSubSport('mountain', 'Trail Running'), true);
  assert.equal(isMismatchedSubSport('trail', 'Trail Running'), false);
  assert.equal(isMismatchedSubSport('mountain', 'Senderismo'), false);
  assert.equal(resolveDisplaySubSport('mountain', 'Caminar'), null);
  assert.equal(resolveDisplaySubSport('mountain', 'Trail Running'), null);
  assert.equal(resolveDisplaySubSport('trail', 'Trail Running'), 'Trail Running');
  assert.equal(resolveDisplaySubSport('walking', 'Caminar'), 'Caminar');
  assert.equal(defaultSubSportForSport('mountain'), 'Senderismo');
  assert.equal(defaultSubSportForSport('trail'), 'Trail Running');

  const badgeSource = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'SportBadge.tsx'), 'utf8');
  assert.ok(badgeSource.includes('resolveDisplaySubSport'));
  assert.ok(badgeSource.includes('TrailRunningIcon'));
  assert.ok(badgeSource.includes("mountain: 'Senderismo'"));
  assert.ok(badgeSource.includes("trail: 'Trail Running'"));

  const editedWalkToMountain = createActivity({
    id: 'act_walk_edited_to_mtn',
    externalId: 'huawei_ht_1789999000000_5',
    source: 'huawei',
    sport: 'walking',
    subSport: 'Caminar',
    title: '2026.09.20 10.53 WALKING',
    description: null,
    startedAt: '2026-09-20T10:53:00Z',
    durationSec: 28020,
    movingTimeSec: 28020,
    distanceMeters: 11790,
    elevationGain: 618,
    elevationLoss: 618,
    avgSpeedMs: 0.88,
    maxSpeedMs: 1.5,
    avgHr: 125,
    maxHr: 162,
    avgWatts: null,
    normalizedPower: null,
    maxWatts: null,
    avgCadence: 102,
    calories: 1400,
    tss: 126,
    rpe: 7,
    gearId: null,
    worldName: null,
    polyline: null,
    startLat: null,
    startLon: null,
    points: [],
    strengthLogs: [],
    totalVolumeKg: null,
    createdAt: new Date().toISOString(),
  });
  const updatedToMountain = updateActivity(editedWalkToMountain.id, { sport: 'mountain' });
  assert.equal(updatedToMountain?.sport, 'mountain');
  assert.equal(updatedToMountain?.subSport, 'Senderismo');

  const updatedToTrail = updateActivity(editedWalkToMountain.id, { sport: 'trail' });
  assert.equal(updatedToTrail?.sport, 'trail');
  assert.equal(updatedToTrail?.subSport, 'Trail Running');

  // Re-running backfillWalkingActivities must NOT revert a user-retagged trail/mountain activity
  const updatedBackToHike = updateActivity(editedWalkToMountain.id, { sport: 'mountain' });
  assert.equal(updatedBackToHike?.subSport, 'Senderismo');
  backfillWalkingActivities(db);
  assert.equal(getActivityById(editedWalkToMountain.id)?.sport, 'mountain');
  assert.equal(getActivityById(editedWalkToMountain.id)?.subSport, 'Senderismo');

  // Legacy Trail Running stored under mountain migrates to sport='trail', while stuck mountain/Caminar repairs to Senderismo
  const legacyTrailId = 'act_legacy_trail_split';
  db.prepare(
    `INSERT INTO activities (id, external_id, source, sport, sub_sport, title, started_at, duration_sec, moving_time_sec, distance_meters, elevation_gain, elevation_loss, tss, created_at)
     VALUES (?, ?, 'huawei', 'mountain', 'Trail Running', 'Trail Antiguo', '2026-09-18T08:00:00Z', 3600, 3600, 10000, 450, 450, 75, '2026-09-18T09:10:00Z')`
  ).run(legacyTrailId, 'huawei_ht_1789800000000_118');

  const stuckMtnId = 'act_stuck_mtn_caminar';
  db.prepare(
    `INSERT INTO activities (id, external_id, source, sport, sub_sport, title, started_at, duration_sec, moving_time_sec, distance_meters, elevation_gain, elevation_loss, tss, created_at)
     VALUES (?, ?, 'huawei', 'mountain', 'Caminar', '2026.09.20 10.53 WALKING', '2026-09-20T10:53:00Z', 28020, 28020, 11790, 618, 618, 126, '2026-09-20T18:45:00Z')`
  ).run(stuckMtnId, 'huawei_hs_20260920_1053');

  const splitMigrated = backfillSplitTrailActivities(db);
  assert.ok(splitMigrated >= 1);
  assert.equal(getActivityById(legacyTrailId)?.sport, 'trail');
  assert.equal(getActivityById(legacyTrailId)?.subSport, 'Trail Running');

  const fixedSubSports = backfillMismatchedSubSports(db);
  assert.ok(fixedSubSports >= 1);
  assert.equal(getActivityById(stuckMtnId)?.sport, 'mountain');
  assert.equal(getActivityById(stuckMtnId)?.subSport, 'Senderismo');

  // Direct createActivity with mismatched subSport (e.g. import sportOverride) also normalizes subSport
  const overriddenImport = createActivity({
    id: 'act_import_override_mtn',
    externalId: null,
    source: 'gpx',
    sport: 'mountain',
    subSport: 'Caminar',
    title: 'Ruta Override',
    description: null,
    startedAt: '2026-09-21T08:00:00Z',
    durationSec: 7200,
    movingTimeSec: 7200,
    distanceMeters: 12000,
    elevationGain: 700,
    elevationLoss: 700,
    avgSpeedMs: 1.66,
    maxSpeedMs: 2.5,
    avgHr: 140,
    maxHr: 170,
    avgWatts: null,
    normalizedPower: null,
    maxWatts: null,
    avgCadence: null,
    calories: 900,
    tss: 110,
    rpe: 7,
    gearId: null,
    worldName: null,
    polyline: null,
    startLat: null,
    startLon: null,
    points: [],
    strengthLogs: [],
    totalVolumeKg: null,
    createdAt: new Date().toISOString(),
  });
  assert.equal(overriddenImport.subSport, 'Senderismo');

  // Running activities use 'Correr' instead of 'Asfalto' across parsers, display resolution, and DB backfill
  assert.equal(resolveDisplaySubSport('running', 'Asfalto'), 'Correr');
  assert.equal(mapStravaSport('Run', 'Run', 'Rodaje').subSport, 'Correr');
  const gpxRun = parseGpxString(
    `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1"><trk><name>Rodaje</name><type>running</type><trkseg><trkpt lat="43.36" lon="-5.85"><ele>220</ele><time>2026-09-22T08:00:00Z</time></trkpt><trkpt lat="43.365" lon="-5.85"><ele>222</ele><time>2026-09-22T08:05:00Z</time></trkpt></trkseg></trk></gpx>`,
    'rodaje.gpx'
  );
  assert.equal(gpxRun.subSport, 'Correr');
  const legacyAsfaltoId = 'act_legacy_asfalto_run';
  db.prepare(
    `INSERT INTO activities (id, external_id, source, sport, sub_sport, title, started_at, duration_sec, moving_time_sec, distance_meters, elevation_gain, elevation_loss, tss, created_at)
     VALUES (?, NULL, 'strava', 'running', 'Asfalto', 'Rodaje Asfalto Antiguo', '2026-09-22T08:00:00Z', 1800, 1800, 5000, 30, 30, 40, '2026-09-22T08:35:00Z')`
  ).run(legacyAsfaltoId);
  backfillMismatchedSubSports(db);
  assert.equal(getActivityById(legacyAsfaltoId)?.subSport, 'Correr');
});

test('Multi-account profiles, server themes/palettes, doneTogether, and OAuth isolation work end-to-end', async () => {
  // 1. Account resolution & DB separation
  assert.equal(normalizeAccountId('raul'), 'raul');
  assert.equal(normalizeAccountId('pequenaja'), 'pequenaja');
  assert.equal(normalizeAccountId('unknown'), null);
  assert.notEqual(getDbPath('raul'), getDbPath('pequenaja'));

  const raulProfile = runWithAccount('raul', () => getAthleteProfile());
  const peqProfile = runWithAccount('pequenaja', () => getAthleteProfile());
  assert.equal(raulProfile.name, 'Raúl');
  assert.equal(peqProfile.name, 'Pequeñaja');

  // Pequeñaja starts clean (no demo activities from Raúl) while still having home equipment catalog
  const raulActsInitial = runWithAccount('raul', () => listActivities());
  const peqActsInitial = runWithAccount('pequenaja', () => listActivities());
  assert.ok(raulActsInitial.length >= 10);
  assert.equal(peqActsInitial.length, 0);
  const peqEquipment = runWithAccount('pequenaja', () => listHomeEquipment());
  assert.ok(peqEquipment.length >= 10);

  // Separate Huawei watch dirs per account
  const raulHuawei = runWithAccount('raul', () => getHuaweiStatus());
  const peqHuawei = runWithAccount('pequenaja', () => getHuaweiStatus());
  assert.equal(raulHuawei.accountId, 'raul');
  assert.equal(peqHuawei.accountId, 'pequenaja');
  assert.notEqual(raulHuawei.watchDir, peqHuawei.watchDir);

  // 2. Shared Google OAuth App credentials vs per-account tokens & auto-sync activation
  // 2a. Credentials entered on Raúl's profile are shared with Pequeñaja automatically
  runWithAccount('raul', () =>
    updateHuaweiPreferences({
      googleClientId: 'raul-shared-client-id',
      googleClientSecret: 'raul-shared-client-secret',
    })
  );
  const peqInherited = runWithAccount('pequenaja', () => getHuaweiStatus());
  assert.equal(peqInherited.googleConfigured, true);
  assert.equal(peqInherited.sharedOAuthAppConfigured, true);
  assert.equal(peqInherited.googleConnected, false);

  // 2b. Env Google OAuth App credentials work for both accounts with separate tokens
  process.env.GOOGLE_CLIENT_ID = 'shared-google-client-id';
  process.env.GOOGLE_CLIENT_SECRET = 'shared-google-client-secret';
  try {
    const raulSharedStatus = runWithAccount('raul', () => getHuaweiStatus());
    const peqSharedStatus = runWithAccount('pequenaja', () => getHuaweiStatus());
    assert.equal(raulSharedStatus.googleConfigured, true);
    assert.equal(peqSharedStatus.googleConfigured, true);
    assert.equal(peqSharedStatus.hasGoogleEnvCredentials, true);
    assert.equal(peqSharedStatus.sharedOAuthAppConfigured, true);

    // OAuth /auth redirect binds the initiating account inside state (<account>.<hex>)
    const peqAuthReq = new NextRequest('http://localhost:3000/api/huawei/google/auth', {
      headers: { cookie: `${ACCOUNT_COOKIE_NAME}=pequenaja` },
    });
    const peqAuthRes = await getHuaweiGoogleAuthRoute(peqAuthReq);
    assert.equal(peqAuthRes.status, 307);
    const redirectLocation = new URL(peqAuthRes.headers.get('location')!);
    const oauthState = redirectLocation.searchParams.get('state') || '';
    assert.ok(oauthState.startsWith('pequenaja.'), `Expected state to carry pequenaja account prefix, got ${oauthState}`);

    // Exchange Google code exclusively on pequenaja -> autoSyncEnabled activates automatically & raul stays disconnected
    const fakeDriveFetch: FetchLike = async (url) => {
      const target = typeof url === 'string' ? url : url.toString();
      if (target.includes('oauth2.googleapis.com/token')) {
        return new Response(
          JSON.stringify({
            access_token: 'peq-access',
            refresh_token: 'peq-refresh',
            expires_in: 3600,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (target.includes('googleapis.com/drive/v3/about')) {
        return new Response(JSON.stringify({ user: { emailAddress: 'pequenaja@example.com' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ files: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const connectedPeq = await runWithAccount('pequenaja', () =>
      exchangeGoogleDriveCode('dummy-code', 'http://localhost:3000/api/huawei/google/callback', fakeDriveFetch)
    );
    assert.equal(connectedPeq.googleConnected, true);
    assert.equal(connectedPeq.googleAccountEmail, 'pequenaja@example.com');
    assert.equal(connectedPeq.autoSyncEnabled, true);
    assert.equal(runWithAccount('raul', () => getHuaweiStatus()).googleConnected, false);

    runWithAccount('pequenaja', () => disconnectGoogleDrive());
  } finally {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
  }

  // Strava auth state also carries account prefix when configured
  process.env.STRAVA_CLIENT_ID = 'strava-shared-id';
  process.env.STRAVA_CLIENT_SECRET = 'strava-shared-secret';
  try {
    const stravaReq = new NextRequest('http://localhost:3000/api/strava/auth', {
      headers: { cookie: `${ACCOUNT_COOKIE_NAME}=pequenaja` },
    });
    const stravaRes = await getStravaAuthRoute(stravaReq);
    assert.equal(stravaRes.status, 307);
    const stravaLoc = new URL(stravaRes.headers.get('location')!);
    assert.ok((stravaLoc.searchParams.get('state') || '').startsWith('pequenaja.'));
  } finally {
    delete process.env.STRAVA_CLIENT_ID;
    delete process.env.STRAVA_CLIENT_SECRET;
  }

  // 3. Themes, custom palettes & /api/settings* isolation
  assert.equal(THEMES.length, 8);
  assert.equal(SETTINGS_SYNC_PROTOCOL, 2);

  const peqHeaders = { cookie: `${ACCOUNT_COOKIE_NAME}=pequenaja` };
  const raulHeaders = { cookie: `${ACCOUNT_COOKIE_NAME}=raul` };

  const putSettingsReq = new NextRequest('http://localhost:3000/api/settings', {
    method: 'PUT',
    headers: { ...peqHeaders, 'content-type': 'application/json' },
    body: JSON.stringify({ theme: 'lavanda', dark: false }),
  });
  const putSettingsRes = await putSettingsRoute(putSettingsReq);
  assert.equal(putSettingsRes.status, 200);
  assert.equal(putSettingsRes.headers.get('cache-control')?.includes('no-store'), true);
  const peqSettingsAfterTheme = (await putSettingsRes.json()) as { theme: string; dark: boolean; settingsVersion: number };
  assert.equal(peqSettingsAfterTheme.theme, 'lavanda');
  assert.equal(peqSettingsAfterTheme.dark, false);
  assert.ok(peqSettingsAfterTheme.settingsVersion >= 1);

  // Raúl's theme remains unaffected & direct updateAppSettings increments version
  const getRaulSettingsRes = await getSettingsRoute(
    new NextRequest('http://localhost:3000/api/settings', { headers: raulHeaders })
  );
  const raulSettings = (await getRaulSettingsRes.json()) as { theme: string; dark: boolean };
  assert.equal(raulSettings.theme, 'calido');
  const raulUpdated = runWithAccount('raul', () => updateAppSettings({ dark: true }));
  assert.equal(raulUpdated.dark, true);
  runWithAccount('raul', () => updateAppSettings({ dark: false }));

  // Custom palette upsert + activate + delete via API routes
  const customLight = {
    bg: '#FAF6EF',
    surface: '#FFFFFF',
    ink: '#1E242B',
    primary: '#B84A24',
    accent: '#2D6A4F',
    accent2: '#D97706',
  };
  const customPalette = {
    id: 'pal-test-peq',
    name: 'Bosque Asturias',
    baseTheme: 'bosque' as const,
    light: customLight,
    dark: generateDarkPaletteColors(customLight),
    createdAt: Date.now(),
  };

  const putPalRes = await putPaletteRoute(
    new NextRequest('http://localhost:3000/api/settings/custom-palettes/pal-test-peq', {
      method: 'PUT',
      headers: { ...peqHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ palette: customPalette, activate: true }),
    }),
    { params: Promise.resolve({ id: 'pal-test-peq' }) }
  );
  assert.equal(putPalRes.status, 200);
  const withCustom = (await putPalRes.json()) as { customPaletteId: string | null; customPalettes: Array<{ id: string }> };
  assert.equal(withCustom.customPaletteId, 'pal-test-peq');
  assert.equal(withCustom.customPalettes.some((p) => p.id === 'pal-test-peq'), true);

  const missingPalRes = await putSettingsRoute(
    new NextRequest('http://localhost:3000/api/settings', {
      method: 'PUT',
      headers: { ...peqHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ customPaletteId: 'missing-id' }),
    })
  );
  assert.equal(missingPalRes.status, 409);

  const delPalRes = await deletePaletteRoute(
    new NextRequest('http://localhost:3000/api/settings/custom-palettes/pal-test-peq', {
      method: 'DELETE',
      headers: peqHeaders,
    }),
    { params: Promise.resolve({ id: 'pal-test-peq' }) }
  );
  assert.equal(delPalRes.status, 200);
  const afterDelPal = (await delPalRes.json()) as { customPaletteId: string | null; customPalettes: Array<{ id: string }> };
  assert.equal(afterDelPal.customPaletteId, null);
  assert.equal(afterDelPal.customPalettes.length, 0);

  // Profile route respects cookie
  const peqProfileRes = await getProfileRoute(new NextRequest('http://localhost:3000/api/profile', { headers: peqHeaders }));
  const peqProfilePayload = (await peqProfileRes.json()) as { profile: { name: string } };
  assert.equal(peqProfilePayload.profile.name, 'Pequeñaja');

  // 4. doneTogether API creation, filtering (?together=1), toggling (PATCH), and isolation
  const createTogetherRes = await postActivitiesRoute(
    new NextRequest('http://localhost:3000/api/activities', {
      method: 'POST',
      headers: { ...peqHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Paseo juntos por Oviedo',
        sport: 'walking',
        durationMin: 50,
        distanceKm: 4.5,
        doneTogether: true,
      }),
    })
  );
  assert.equal(createTogetherRes.status, 201);
  const createdTogetherJson = (await createTogetherRes.json()) as { activity: { id: string; doneTogether?: boolean } };
  assert.equal(createdTogetherJson.activity.doneTogether, true);

  const createSoloRes = await postActivitiesRoute(
    new NextRequest('http://localhost:3000/api/activities', {
      method: 'POST',
      headers: { ...peqHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Entreno en casa solo',
        sport: 'strength',
        durationMin: 30,
        doneTogether: false,
      }),
    })
  );
  assert.equal(createSoloRes.status, 201);
  const createdSoloJson = (await createSoloRes.json()) as { activity: { id: string; doneTogether?: boolean } };
  assert.equal(createdSoloJson.activity.doneTogether, false);

  // Filter ?together=1 only returns activities with doneTogether=true
  const filteredRes = await getActivitiesRoute(
    new NextRequest('http://localhost:3000/api/activities?together=1', { headers: peqHeaders })
  );
  const filteredJson = (await filteredRes.json()) as { activities: Array<{ id: string; doneTogether?: boolean }> };
  assert.equal(filteredJson.activities.length, 1);
  assert.equal(filteredJson.activities[0].id, createdTogetherJson.activity.id);

  // PATCH toggles doneTogether on an activity
  const toggledRes = await patchActivityRoute(
    new NextRequest(`http://localhost:3000/api/activities/${createdSoloJson.activity.id}`, {
      method: 'PATCH',
      headers: { ...peqHeaders, 'content-type': 'application/json' },
      body: JSON.stringify({ doneTogether: true }),
    }),
    { params: Promise.resolve({ id: createdSoloJson.activity.id }) }
  );
  assert.equal(toggledRes.status, 200);
  const toggledJson = (await toggledRes.json()) as { activity: { doneTogether?: boolean } };
  assert.equal(toggledJson.activity.doneTogether, true);

  // Raúl's activities do NOT include Pequeñaja's entries
  const raulActsAfter = runWithAccount('raul', () => listActivities());
  assert.equal(raulActsAfter.some((a) => a.id === createdTogetherJson.activity.id), false);

  // Clean up test account settings
  runWithAccount('pequenaja', () => {
    const s = getAppSettings();
    for (const p of s.customPalettes) deleteCustomPalette(p.id);
  });
});

test('Canonical default activity names, stopped time toggle, and activity trimming work end-to-end', async () => {
  // 1. Canonical default naming (<Deporte> · <dd mmm yyyy>) while preserving real names
  assert.equal(hasConcreteActivityName('2026.07.28 08.22-RUNNING.fit'), false);
  assert.equal(hasConcreteActivityName('HiTrack_1760000000000'), false);
  assert.equal(hasConcreteActivityName('Carrera al aire libre · 28 jul'), false);
  assert.equal(hasConcreteActivityName('mw12345'), false);
  assert.equal(hasConcreteActivityName('Hudayriyat Evening Spin'), true);
  assert.equal(hasConcreteActivityName('Subida Jebel Jais'), true);

  assert.equal(resolveActivityTitle('2026.07.28 08.22-RUNNING.fit', 'running', '2026-07-28T06:22:00Z'), 'Correr · 28 jul 2026');
  assert.equal(resolveActivityTitle(null, 'walking', '2026-09-20T10:53:00Z'), 'Caminar · 20 sept 2026');
  assert.equal(resolveActivityTitle('Rodaje Naranco Matinal', 'trail', '2026-07-28T06:22:00Z'), 'Rodaje Naranco Matinal');

  const gpxGeneric = `<?xml version="1.0" encoding="UTF-8"?>
  <gpx version="1.1" creator="Health Sync">
    <trk>
      <name>2026.07.28 08.22-RUNNING.gpx</name>
      <type>running</type>
      <trkseg>
        <trkpt lat="43.3600" lon="-5.8500"><ele>200</ele><time>2026-07-28T06:22:00Z</time></trkpt>
        <trkpt lat="43.3645" lon="-5.8500"><ele>215</ele><time>2026-07-28T06:25:00Z</time></trkpt>
        <trkpt lat="43.3690" lon="-5.8500"><ele>230</ele><time>2026-07-28T06:28:00Z</time></trkpt>
      </trkseg>
    </trk>
  </gpx>`;
  const parsedGenericGpx = parseGpxString(gpxGeneric, '2026.07.28 08.22-RUNNING.gpx');
  assert.equal(parsedGenericGpx.title, 'Correr · 28 jul 2026');

  const blankManualRes = await postActivitiesRoute(
    new NextRequest('http://localhost:3000/api/activities', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: '',
        sport: 'walking',
        durationMin: 40,
        distanceKm: 3.2,
        startedAt: '2026-09-20T10:53:00Z',
      }),
    })
  );
  assert.equal(blankManualRes.status, 201);
  const blankManualJson = (await blankManualRes.json()) as { activity: { title: string } };
  assert.equal(blankManualJson.activity.title, 'Caminar · 20 sept 2026');

  // 2. Stopped time vs elapsed time metrics & FIT / Health Sync CSV / PATCH toggle
  const pausedSample = {
    durationSec: 3600,
    movingTimeSec: 3000,
    distanceMeters: 10_000,
    avgSpeedMs: 2.78,
    excludePausedTime: false,
  };
  assert.equal(getEffectiveDurationSec(pausedSample), 3600);
  assert.equal(getEffectiveAvgSpeedMs(pausedSample), 2.78);
  assert.equal(getEffectiveDurationSec({ ...pausedSample, excludePausedTime: true }), 3000);
  assert.equal(getEffectiveAvgSpeedMs({ ...pausedSample, excludePausedTime: true }), 3.33);

  const encPausedFit = new FitEncoder();
  const fitT0 = new Date('2026-09-22T07:00:00Z');
  const fitT0Ts = FitEncoder.toFitTimestamp(fitT0);
  const toSemi = (d: number) => Math.round((d * 2147483648) / 180);
  encPausedFit.writeMessage(0, [
    { number: 0, size: 1, baseType: FitBaseType.Enum, value: 4 },
    { number: 4, size: 4, baseType: FitBaseType.Uint32, value: fitT0Ts },
  ], 0);
  encPausedFit.writeMessage(18, [
    { number: 253, size: 4, baseType: FitBaseType.Uint32, value: fitT0Ts + 600 },
    { number: 2, size: 4, baseType: FitBaseType.Uint32, value: fitT0Ts },
    { number: 5, size: 1, baseType: FitBaseType.Enum, value: 1 },
    { number: 7, size: 4, baseType: FitBaseType.Uint32, value: 600 * 1000 },
    { number: 8, size: 4, baseType: FitBaseType.Uint32, value: 600 * 1000 },
    { number: 9, size: 4, baseType: FitBaseType.Uint32, value: 1500 * 100 },
    { number: 59, size: 4, baseType: FitBaseType.Uint32, value: 450 * 1000 },
  ], 1);
  for (let i = 0; i <= 20; i++) {
    const isPaused = i >= 8 && i <= 12;
    const stepLat = isPaused ? 8 * 0.0005 : (i > 12 ? i - 4 : i) * 0.0005;
    encPausedFit.writeMessage(20, [
      { number: 253, size: 4, baseType: FitBaseType.Uint32, value: fitT0Ts + i * 30 },
      { number: 0, size: 4, baseType: FitBaseType.Sint32, value: toSemi(43.36 + stepLat) },
      { number: 1, size: 4, baseType: FitBaseType.Sint32, value: toSemi(-5.85) },
      { number: 2, size: 2, baseType: FitBaseType.Uint16, value: (220 + i + 500) * 5 },
      { number: 3, size: 1, baseType: FitBaseType.Uint8, value: 140 },
      { number: 6, size: 2, baseType: FitBaseType.Uint16, value: isPaused ? 0 : 2800 },
    ], 2);
  }
  const pausedFitBytes = encPausedFit.close();
  const parsedPausedFit = await parseFitBuffer(
    Buffer.from(pausedFitBytes.buffer, pausedFitBytes.byteOffset, pausedFitBytes.byteLength),
    '2026.09.22 09.00-RUNNING.fit'
  );
  assert.equal(parsedPausedFit.durationSec, 600);
  assert.equal(parsedPausedFit.movingTimeSec, 450);
  assert.equal(parsedPausedFit.title, 'Correr · 22 sept 2026');

  const csvMeta = parseHealthSyncCsv(
    `Aplicación de origen,Tipo de actividad,Nombre de la actividad,Fecha,Tiempo transcurrido,Tiempo activo,Distancia (km)\nHuawei Health,running,Carrera con semáforos,2026.09.22 09.00,600,450,1.5`
  );
  assert.equal(csvMeta?.elapsedSec, 600);
  assert.equal(csvMeta?.activeSec, 450);

  // Create activity with paused time, toggle via PATCH, and check dashboard totals
  const nowIso = new Date(Date.now() - 2 * 3600_000).toISOString();
  const trimPoints = Array.from({ length: 21 }, (_, idx) => ({
    t: idx * 60,
    lat: 43.36 + idx * 0.0009,
    lon: -5.85,
    ele: 200 + idx * 5,
    hr: 138 + (idx % 5),
    speed: idx >= 18 ? 0.1 : 3.0,
    dist: Math.min(idx, 18) * 180,
  }));
  const trimTarget = createActivity({
    id: 'act_trim_paused_test',
    externalId: null,
    source: 'fit',
    sport: 'running',
    subSport: 'Correr',
    title: 'Correr · Prueba recorte',
    description: null,
    startedAt: nowIso,
    durationSec: 1200,
    movingTimeSec: 1020,
    distanceMeters: 3240,
    elevationGain: 90,
    elevationLoss: 0,
    avgSpeedMs: 2.7,
    maxSpeedMs: 3.4,
    avgHr: 140,
    maxHr: 155,
    avgWatts: null,
    normalizedPower: null,
    maxWatts: null,
    avgCadence: 170,
    calories: 240,
    tss: 35,
    rpe: 6,
    gearId: null,
    worldName: null,
    polyline: encodePolyline(trimPoints.map((p) => [p.lat, p.lon])),
    startLat: trimPoints[0].lat,
    startLon: trimPoints[0].lon,
    points: trimPoints,
    strengthLogs: [],
    totalVolumeKg: null,
    laps: [
      {
        lapNumber: 1,
        name: 'Segmento 1',
        startDistM: 0,
        endDistM: 1800,
        distanceMeters: 1800,
        durationSec: 600,
        movingTimeSec: 600,
        avgSpeedMs: 3.0,
        maxSpeedMs: 3.2,
        elevationGain: 50,
        elevationLoss: 0,
        avgHr: 140,
        maxHr: 150,
        trigger: 'segment',
      },
      {
        lapNumber: 2,
        name: 'Segmento 2',
        startDistM: 1800,
        endDistM: 3240,
        distanceMeters: 1440,
        durationSec: 600,
        movingTimeSec: 420,
        avgSpeedMs: 2.4,
        maxSpeedMs: 3.1,
        elevationGain: 40,
        elevationLoss: 0,
        avgHr: 141,
        maxHr: 155,
        trigger: 'segment',
      },
    ],
    createdAt: nowIso,
  });

  const dashBefore = (await (await getDashboardRoute(new NextRequest('http://localhost:3000/api/dashboard'))).json()) as {
    summary: { weekDurationHours: number };
  };
  const patchExcludeRes = await patchActivityRoute(
    new NextRequest(`http://localhost:3000/api/activities/${trimTarget.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ excludePausedTime: true }),
    }),
    { params: Promise.resolve({ id: trimTarget.id }) }
  );
  assert.equal(patchExcludeRes.status, 200);
  const patchedAct = (await patchExcludeRes.json()) as { activity: { excludePausedTime?: boolean } };
  assert.equal(patchedAct.activity.excludePausedTime, true);

  const dashAfter = (await (await getDashboardRoute(new NextRequest('http://localhost:3000/api/dashboard'))).json()) as {
    summary: { weekDurationHours: number };
  };
  assert.ok(dashAfter.summary.weekDurationHours <= dashBefore.summary.weekDurationHours);

  // 3. Activity trimming (previewOnly + start/end/middle + segment effort recomputation)
  const builtSeg = buildSegmentFromRange({
    activity: trimTarget,
    points: trimPoints,
    startDistM: 360,
    endDistM: 1620,
    name: 'Tramo Trim Test',
    category: 'climb',
  });
  assert.ok(builtSeg);
  const seg = createSegmentAndMatch(builtSeg);
  assert.ok(seg.segment.id);

  const previewOnlyRes = await postTrimActivityRoute(
    new NextRequest(`http://localhost:3000/api/activities/${trimTarget.id}/trim`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'end', unit: 'km', toKm: 2.52, previewOnly: true }),
    }),
    { params: Promise.resolve({ id: trimTarget.id }) }
  );
  assert.equal(previewOnlyRes.status, 200);
  const previewOnlyJson = (await previewOnlyRes.json()) as {
    preview: { valid: boolean; newDistanceMeters: number; removedPolyline: string | null; keptCount: number };
  };
  assert.equal(previewOnlyJson.preview.valid, true);
  assert.ok(previewOnlyJson.preview.newDistanceMeters < trimTarget.distanceMeters);
  assert.ok(previewOnlyJson.preview.removedPolyline);
  // Confirm DB was not mutated by previewOnly
  assert.equal(getActivityById(trimTarget.id)?.distanceMeters, 3240);

  // Confirm start trim shifts startedAt and slices laps
  const startSpec = resolveTrimSpecFromInput(trimPoints, { mode: 'start', unit: 'sec', fromSec: 180 });
  const startPreview = previewActivityTrim(trimPoints, 'running', startSpec);
  assert.equal(startPreview.valid, true);

  const middleSpec = resolveTrimSpecFromInput(trimPoints, {
    mode: 'middle',
    unit: 'sec',
    fromSec: 420,
    toSec: 660,
  });
  const middlePreview = previewActivityTrim(trimPoints, 'running', middleSpec);
  assert.equal(middlePreview.valid, true);
  assert.ok(middlePreview.keptCount < trimPoints.length);

  // Execute actual end trim via POST /api/activities/[id]/trim
  const commitEndRes = await postTrimActivityRoute(
    new NextRequest(`http://localhost:3000/api/activities/${trimTarget.id}/trim`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'end', unit: 'km', toKm: 2.52 }),
    }),
    { params: Promise.resolve({ id: trimTarget.id }) }
  );
  assert.equal(commitEndRes.status, 200);
  const commitEndJson = (await commitEndRes.json()) as {
    activity: { distanceMeters: number; durationSec: number; points: unknown[]; laps?: unknown[] };
  };
  assert.ok(commitEndJson.activity.distanceMeters <= 2550 && commitEndJson.activity.distanceMeters >= 2400);
  assert.ok(commitEndJson.activity.durationSec < 1200);
  assert.ok(commitEndJson.activity.points.length < trimPoints.length);
  const segEffortsAfterTrim = getSegmentWithEfforts(seg.segment.id);
  assert.ok(segEffortsAfterTrim && segEffortsAfterTrim.efforts.length >= 1);
});

test('Map attribution removal, theme-toned dark maps, and Huawei/FIT/GPX custom segments work end-to-end', async () => {
  // 4 & 5. Attribution removal & theme-toned dynamic Oscuro maps
  const activityMapSource = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'ActivityMap.tsx'), 'utf8');
  const multiMapSource = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'MultiRouteMap.tsx'), 'utf8');
  const cssSource = fs.readFileSync(path.join(process.cwd(), 'src', 'app', 'globals.css'), 'utf8');

  assert.ok(activityMapSource.includes('attributionControl: false'));
  assert.ok(multiMapSource.includes('attributionControl: false'));
  assert.ok(cssSource.includes('.leaflet-control-attribution'));
  assert.ok(activityMapSource.includes('buildThemedDarkMapStyle'));
  assert.ok(activityMapSource.includes('MutationObserver'));

  const nocturnoPalette = {
    bg: [12, 14, 25] as [number, number, number],
    surface: [21, 24, 40] as [number, number, number],
    raised: [29, 33, 54] as [number, number, number],
    sunken: [16, 19, 33] as [number, number, number],
    line: [43, 48, 73] as [number, number, number],
    ink: [238, 234, 222] as [number, number, number],
    ink2: [178, 176, 191] as [number, number, number],
    primary: [201, 162, 75] as [number, number, number],
    accent: [212, 175, 94] as [number, number, number],
    accent2: [142, 158, 224] as [number, number, number],
  };
  const bosquePalette = {
    bg: [13, 21, 16] as [number, number, number],
    surface: [22, 34, 26] as [number, number, number],
    raised: [31, 47, 36] as [number, number, number],
    sunken: [17, 27, 20] as [number, number, number],
    line: [45, 68, 52] as [number, number, number],
    ink: [235, 244, 236] as [number, number, number],
    ink2: [175, 196, 180] as [number, number, number],
    primary: [74, 222, 128] as [number, number, number],
    accent: [52, 211, 153] as [number, number, number],
    accent2: [20, 184, 166] as [number, number, number],
  };
  const lightCalidoPalette = {
    bg: [251, 247, 240] as [number, number, number],
    surface: [255, 252, 246] as [number, number, number],
    raised: [255, 255, 255] as [number, number, number],
    sunken: [243, 235, 222] as [number, number, number],
    line: [228, 216, 198] as [number, number, number],
    ink: [36, 28, 20] as [number, number, number],
    ink2: [98, 84, 70] as [number, number, number],
    primary: [194, 65, 12] as [number, number, number],
    accent: [217, 119, 6] as [number, number, number],
    accent2: [13, 148, 136] as [number, number, number],
  };

  const nocturnoColors = resolveDarkMapColors(nocturnoPalette);
  const bosqueColors = resolveDarkMapColors(bosquePalette);
  const calidoLightDarkColors = resolveDarkMapColors(lightCalidoPalette);
  assert.notEqual(nocturnoColors.background, DARK_MAP_BACKGROUND);
  assert.notEqual(nocturnoColors.background, bosqueColors.background);
  assert.notEqual(calidoLightDarkColors.background, bosqueColors.background);

  const nocturnoStyle = buildThemedDarkMapStyle(nocturnoPalette);
  const bosqueStyle = buildThemedDarkMapStyle(bosquePalette);
  assert.equal(nocturnoStyle.layers.length, DARK_MAP_STYLE.layers.length);
  const nocturnoBgLayer = nocturnoStyle.layers.find((l) => l.id === 'background') as { paint?: Record<string, string> };
  const bosqueBgLayer = bosqueStyle.layers.find((l) => l.id === 'background') as { paint?: Record<string, string> };
  assert.equal(nocturnoBgLayer?.paint?.['background-color'], nocturnoColors.background);
  assert.equal(bosqueBgLayer?.paint?.['background-color'], bosqueColors.background);
  // Ensure light theme also yields genuinely dark background luminance (< 55 per channel avg)
  const rCal = parseInt(calidoLightDarkColors.background.slice(1, 3), 16);
  const gCal = parseInt(calidoLightDarkColors.background.slice(3, 5), 16);
  const bCal = parseInt(calidoLightDarkColors.background.slice(5, 7), 16);
  assert.ok((rCal + gCal + bCal) / 3 < 55);

  // 6. Custom segments/laps across Huawei JSON, HiTrack, GPX <trkseg>, FIT, and Health Sync .fit + .tcx fallback
  const huaweiMotionWithSegments = JSON.stringify([
    {
      sportType: 258,
      startTime: 1785200000000,
      partTimeMap: { 0: 120, 400: 110 },
      attribute: 'HW_EXT_TRACK_DETAIL@is\n' +
        'tp=lbs;k=1785200000000000000;lat=43.3600;lon=-5.8500;alt=200;t=1785200000;\n' +
        'tp=lbs;k=1785200300000000000;lat=43.3645;lon=-5.8500;alt=220;t=1785200300;\n' +
        'tp=lbs;k=1785200600000000000;lat=43.3690;lon=-5.8500;alt=250;t=1785200600;\n',
      simplifyJson: JSON.stringify({
        totalTime: 600000,
        totalDistance: 1000,
        partTimeMap: { 1000: 300 },
        segmentList: [
          { name: 'Tramo Llano', startTime: 1785200000000, endTime: 1785200300000, distance: 500, duration: 300, avgHeartRate: 142 },
          { name: 'Rampa Naranco', startTime: 1785200300000, endTime: 1785200600000, distance: 500, duration: 300, avgHeartRate: 165 },
        ],
      }),
    },
  ]).replace('"partTimeMap": { "0": 120, "400": 110 }', '"partTimeMap": { 0: 120, 400: 110 }');

  const parsedHwSegs = parseHuaweiMotionPathJson(huaweiMotionWithSegments, 'motion_path.json');
  assert.equal(parsedHwSegs.length, 1);
  assert.equal(parsedHwSegs[0].laps?.length, 2);
  assert.equal(parsedHwSegs[0].laps?.[0].name, 'Tramo Llano');
  assert.equal(parsedHwSegs[0].laps?.[1].name, 'Rampa Naranco');
  assert.equal(parsedHwSegs[0].laps?.[1].avgHr, 165);
  assert.equal(parsedHwSegs[0].laps?.[0].trigger, 'segment');

  const hiTrackWithSegMarkers = [
    'tp=lbs;k=1785200000000000000;lat=43.3600;lon=-5.8500;alt=200;t=1785200000;',
    'tp=lbs;k=1785200200000000000;lat=43.3630;lon=-5.8500;alt=215;t=1785200200;',
    'tp=seg;k=1785200200000000000;t=1785200200;n=Cambio Ritmo;',
    'tp=lbs;k=1785200400000000000;lat=43.3660;lon=-5.8500;alt=235;t=1785200400;',
  ].join('\n');
  const parsedHiSeg = parseHiTrackText(hiTrackWithSegMarkers);
  assert.equal(parsedHiSeg.laps?.length, 2);
  assert.equal(parsedHiSeg.laps?.[0].name, 'Cambio Ritmo');

  // GPX with multiple <trkseg> creates segment laps
  const multiSegGpx = `<?xml version="1.0" encoding="UTF-8"?>
  <gpx version="1.1">
    <trk>
      <name>Series Oviedo</name>
      <type>running</type>
      <trkseg>
        <trkpt lat="43.3600" lon="-5.8500"><ele>200</ele><time>2026-09-25T08:00:00Z</time></trkpt>
        <trkpt lat="43.3640" lon="-5.8500"><ele>205</ele><time>2026-09-25T08:02:00Z</time></trkpt>
      </trkseg>
      <trkseg>
        <trkpt lat="43.3640" lon="-5.8500"><ele>205</ele><time>2026-09-25T08:03:00Z</time></trkpt>
        <trkpt lat="43.3680" lon="-5.8500"><ele>215</ele><time>2026-09-25T08:05:00Z</time></trkpt>
      </trkseg>
    </trk>
  </gpx>`;
  const parsedMultiSegGpx = parseGpxString(multiSegGpx, 'series.gpx');
  assert.equal(parsedMultiSegGpx.laps?.length, 2);
  assert.equal(parsedMultiSegGpx.laps?.[0].trigger, 'segment');

  // FIT file with manual laps & workout step names
  const encSegFit = new FitEncoder();
  const sFitT0 = new Date('2026-09-26T08:00:00Z');
  const sFitTs = FitEncoder.toFitTimestamp(sFitT0);
  const toSemiSeg = (d: number) => Math.round((d * 2147483648) / 180);
  encSegFit.writeMessage(0, [
    { number: 0, size: 1, baseType: FitBaseType.Enum, value: 4 },
    { number: 4, size: 4, baseType: FitBaseType.Uint32, value: sFitTs },
  ], 0);
  encSegFit.writeMessage(18, [
    { number: 253, size: 4, baseType: FitBaseType.Uint32, value: sFitTs + 360 },
    { number: 2, size: 4, baseType: FitBaseType.Uint32, value: sFitTs },
    { number: 5, size: 1, baseType: FitBaseType.Enum, value: 1 },
    { number: 7, size: 4, baseType: FitBaseType.Uint32, value: 360 * 1000 },
    { number: 8, size: 4, baseType: FitBaseType.Uint32, value: 360 * 1000 },
    { number: 9, size: 4, baseType: FitBaseType.Uint32, value: 1100 * 100 },
  ], 1);
  encSegFit.writeMessage(19, [
    { number: 2, size: 4, baseType: FitBaseType.Uint32, value: sFitTs },
    { number: 7, size: 4, baseType: FitBaseType.Uint32, value: 180 * 1000 },
    { number: 8, size: 4, baseType: FitBaseType.Uint32, value: 180 * 1000 },
    { number: 9, size: 4, baseType: FitBaseType.Uint32, value: 550 * 100 },
    { number: 15, size: 1, baseType: FitBaseType.Uint8, value: 145 },
    { number: 24, size: 1, baseType: FitBaseType.Enum, value: 0 },
  ], 2);
  encSegFit.writeMessage(19, [
    { number: 2, size: 4, baseType: FitBaseType.Uint32, value: sFitTs + 180 },
    { number: 7, size: 4, baseType: FitBaseType.Uint32, value: 180 * 1000 },
    { number: 8, size: 4, baseType: FitBaseType.Uint32, value: 180 * 1000 },
    { number: 9, size: 4, baseType: FitBaseType.Uint32, value: 550 * 100 },
    { number: 15, size: 1, baseType: FitBaseType.Uint8, value: 165 },
    { number: 24, size: 1, baseType: FitBaseType.Enum, value: 0 },
  ], 2);
  encSegFit.writeMessage(20, [
    { number: 253, size: 4, baseType: FitBaseType.Uint32, value: sFitTs },
    { number: 0, size: 4, baseType: FitBaseType.Sint32, value: toSemiSeg(43.36) },
    { number: 1, size: 4, baseType: FitBaseType.Sint32, value: toSemiSeg(-5.85) },
    { number: 2, size: 2, baseType: FitBaseType.Uint16, value: (200 + 500) * 5 },
    { number: 3, size: 1, baseType: FitBaseType.Uint8, value: 135 },
  ], 3);
  encSegFit.writeMessage(20, [
    { number: 253, size: 4, baseType: FitBaseType.Uint32, value: sFitTs + 180 },
    { number: 0, size: 4, baseType: FitBaseType.Sint32, value: toSemiSeg(43.365) },
    { number: 1, size: 4, baseType: FitBaseType.Sint32, value: toSemiSeg(-5.85) },
    { number: 2, size: 2, baseType: FitBaseType.Uint16, value: (225 + 500) * 5 },
    { number: 3, size: 1, baseType: FitBaseType.Uint8, value: 155 },
  ], 3);
  encSegFit.writeMessage(20, [
    { number: 253, size: 4, baseType: FitBaseType.Uint32, value: sFitTs + 360 },
    { number: 0, size: 4, baseType: FitBaseType.Sint32, value: toSemiSeg(43.37) },
    { number: 1, size: 4, baseType: FitBaseType.Sint32, value: toSemiSeg(-5.85) },
    { number: 2, size: 2, baseType: FitBaseType.Uint16, value: (260 + 500) * 5 },
    { number: 3, size: 1, baseType: FitBaseType.Uint8, value: 170 },
  ], 3);
  const segFitBytes = encSegFit.close();
  const parsedSegFit = await parseFitBuffer(
    Buffer.from(segFitBytes.buffer, segFitBytes.byteOffset, segFitBytes.byteLength),
    '2026.09.26 10.00-RUNNING.fit'
  );
  assert.equal(parsedSegFit.laps?.length, 2);
  assert.equal(parsedSegFit.laps?.[0].name, 'Segmento 1');
  assert.equal(parsedSegFit.laps?.[1].name, 'Segmento 2');
  assert.ok((parsedSegFit.laps?.[0].elevationGain ?? 0) > 0);

  // Health Sync batch fallback: .fit without laps inherits laps from sibling .tcx
  const encNoLapFit = new FitEncoder();
  encNoLapFit.writeMessage(0, [
    { number: 0, size: 1, baseType: FitBaseType.Enum, value: 4 },
    { number: 4, size: 4, baseType: FitBaseType.Uint32, value: sFitTs },
  ], 0);
  encNoLapFit.writeMessage(18, [
    { number: 253, size: 4, baseType: FitBaseType.Uint32, value: sFitTs + 360 },
    { number: 2, size: 4, baseType: FitBaseType.Uint32, value: sFitTs },
    { number: 5, size: 1, baseType: FitBaseType.Enum, value: 1 },
    { number: 7, size: 4, baseType: FitBaseType.Uint32, value: 360 * 1000 },
    { number: 8, size: 4, baseType: FitBaseType.Uint32, value: 360 * 1000 },
    { number: 9, size: 4, baseType: FitBaseType.Uint32, value: 1100 * 100 },
  ], 1);
  encNoLapFit.writeMessage(20, [
    { number: 253, size: 4, baseType: FitBaseType.Uint32, value: sFitTs },
    { number: 0, size: 4, baseType: FitBaseType.Sint32, value: toSemiSeg(43.36) },
    { number: 1, size: 4, baseType: FitBaseType.Sint32, value: toSemiSeg(-5.85) },
    { number: 2, size: 2, baseType: FitBaseType.Uint16, value: (200 + 500) * 5 },
  ], 2);
  encNoLapFit.writeMessage(20, [
    { number: 253, size: 4, baseType: FitBaseType.Uint32, value: sFitTs + 360 },
    { number: 0, size: 4, baseType: FitBaseType.Sint32, value: toSemiSeg(43.37) },
    { number: 1, size: 4, baseType: FitBaseType.Sint32, value: toSemiSeg(-5.85) },
    { number: 2, size: 2, baseType: FitBaseType.Uint16, value: (240 + 500) * 5 },
  ], 2);
  const noLapFitBytes = encNoLapFit.close();
  const siblingTcx = `<?xml version="1.0" encoding="UTF-8"?>
  <TrainingCenterDatabase>
    <Activities>
      <Activity Sport="Running">
        <Id>2026-09-26T08:00:00Z</Id>
        <Lap StartTime="2026-09-26T08:00:00Z">
          <TotalTimeSeconds>180</TotalTimeSeconds>
          <DistanceMeters>550</DistanceMeters>
          <TriggerMethod>Manual</TriggerMethod>
          <Track>
            <Trackpoint><Time>2026-09-26T08:00:00Z</Time><Position><LatitudeDegrees>43.36</LatitudeDegrees><LongitudeDegrees>-5.85</LongitudeDegrees></Position><AltitudeMeters>200</AltitudeMeters></Trackpoint>
            <Trackpoint><Time>2026-09-26T08:03:00Z</Time><Position><LatitudeDegrees>43.365</LatitudeDegrees><LongitudeDegrees>-5.85</LongitudeDegrees></Position><AltitudeMeters>220</AltitudeMeters></Trackpoint>
          </Track>
        </Lap>
        <Lap StartTime="2026-09-26T08:03:00Z">
          <TotalTimeSeconds>180</TotalTimeSeconds>
          <DistanceMeters>550</DistanceMeters>
          <TriggerMethod>Manual</TriggerMethod>
          <Track>
            <Trackpoint><Time>2026-09-26T08:03:00Z</Time><Position><LatitudeDegrees>43.365</LatitudeDegrees><LongitudeDegrees>-5.85</LongitudeDegrees></Position><AltitudeMeters>220</AltitudeMeters></Trackpoint>
            <Trackpoint><Time>2026-09-26T08:06:00Z</Time><Position><LatitudeDegrees>43.37</LatitudeDegrees><LongitudeDegrees>-5.85</LongitudeDegrees></Position><AltitudeMeters>240</AltitudeMeters></Trackpoint>
          </Track>
        </Lap>
      </Activity>
    </Activities>
  </TrainingCenterDatabase>`;
  const hsBatch = await parseUploadedActivityBatch([
    {
      fileName: '2026.09.26 10.00-RUNNING.fit',
      buffer: Buffer.from(noLapFitBytes.buffer, noLapFitBytes.byteOffset, noLapFitBytes.byteLength),
    },
    { fileName: '2026.09.26 10.00-RUNNING.tcx', buffer: Buffer.from(siblingTcx, 'utf8') },
  ]);
  assert.equal(hsBatch.activities.length, 1);
  assert.equal(hsBatch.activities[0].laps?.length, 2);
  assert.equal(hsBatch.activities[0].laps?.[0].name, 'Segmento 1');
});

test('Settings reload endpoint reprocesses all activities, refreshes sources safely, and discovers/matches segments', async () => {
  const ajustesSource = fs.readFileSync(path.join(process.cwd(), 'src', 'app', 'ajustes', 'page.tsx'), 'utf8');
  const settingsMenuSource = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'SettingsMenu.tsx'), 'utf8');
  assert.ok(ajustesSource.includes('/api/activities/reload'));
  assert.ok(settingsMenuSource.includes('/api/activities/reload'));

  // Prepare an isolated local Huawei folder in temp dir with a FIT + sibling TCX containing 2 custom laps
  const tmpWatchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bilifit-reload-watch-'));
  try {
    const prevHw = getHuaweiStatus();
    const fitDate = new Date('2026-08-29T07:30:00Z');
    const fitTs = FitEncoder.toFitTimestamp(fitDate);
    const toSemi = (d: number) => Math.round((d * 2147483648) / 180);

    const enc = new FitEncoder();
    enc.writeMessage(0, [
      { number: 0, size: 1, baseType: FitBaseType.Enum, value: 4 },
      { number: 4, size: 4, baseType: FitBaseType.Uint32, value: fitTs },
    ], 0);
    enc.writeMessage(18, [
      { number: 253, size: 4, baseType: FitBaseType.Uint32, value: fitTs + 360 },
      { number: 2, size: 4, baseType: FitBaseType.Uint32, value: fitTs },
      { number: 5, size: 1, baseType: FitBaseType.Enum, value: 1 },
      { number: 7, size: 4, baseType: FitBaseType.Uint32, value: 360 * 1000 },
      { number: 8, size: 4, baseType: FitBaseType.Uint32, value: 360 * 1000 },
      { number: 9, size: 4, baseType: FitBaseType.Uint32, value: 1000 * 100 },
    ], 1);
    enc.writeMessage(20, [
      { number: 253, size: 4, baseType: FitBaseType.Uint32, value: fitTs },
      { number: 0, size: 4, baseType: FitBaseType.Sint32, value: toSemi(43.400) },
      { number: 1, size: 4, baseType: FitBaseType.Sint32, value: toSemi(-5.900) },
      { number: 2, size: 2, baseType: FitBaseType.Uint16, value: (120 + 500) * 5 },
    ], 2);
    enc.writeMessage(20, [
      { number: 253, size: 4, baseType: FitBaseType.Uint32, value: fitTs + 360 },
      { number: 0, size: 4, baseType: FitBaseType.Sint32, value: toSemi(43.409) },
      { number: 1, size: 4, baseType: FitBaseType.Sint32, value: toSemi(-5.900) },
      { number: 2, size: 2, baseType: FitBaseType.Uint16, value: (140 + 500) * 5 },
    ], 2);
    const fitBytes = enc.close();
    fs.writeFileSync(
      path.join(tmpWatchDir, '2026.08.29 09.30-RUNNING.fit'),
      Buffer.from(fitBytes.buffer, fitBytes.byteOffset, fitBytes.byteLength)
    );

    // Import first WITHOUT sibling TCX
    updateHuaweiPreferences({ watchDir: tmpWatchDir });
    const firstSync = await syncHuaweiActivities({ mode: 'folder' });
    assert.equal(firstSync.imported, 1);

    const syncedBefore = listActivities({ sport: 'running' }).find((a) => a.startedAt.startsWith('2026-08-29'));
    assert.ok(syncedBefore);
    // Simulate legacy generic title & manual user RPE before reload
    getDb().prepare("UPDATE activities SET title = 'Carrera al aire libre · 29 ago', rpe = 8 WHERE id = ?").run(syncedBefore.id);

    // Now place sibling TCX with 2 manual laps into folder to test source refresh
    const siblingTcx = `<?xml version="1.0" encoding="UTF-8"?>
    <TrainingCenterDatabase>
      <Activities>
        <Activity Sport="Running">
          <Id>2026-08-29T07:30:00Z</Id>
          <Lap StartTime="2026-08-29T07:30:00Z">
            <TotalTimeSeconds>180</TotalTimeSeconds>
            <DistanceMeters>500</DistanceMeters>
            <TriggerMethod>Manual</TriggerMethod>
            <Track>
              <Trackpoint><Time>2026-08-29T07:30:00Z</Time><Position><LatitudeDegrees>43.400</LatitudeDegrees><LongitudeDegrees>-5.900</LongitudeDegrees></Position><AltitudeMeters>120</AltitudeMeters></Trackpoint>
              <Trackpoint><Time>2026-08-29T07:33:00Z</Time><Position><LatitudeDegrees>43.4045</LatitudeDegrees><LongitudeDegrees>-5.900</LongitudeDegrees></Position><AltitudeMeters>130</AltitudeMeters></Trackpoint>
            </Track>
          </Lap>
          <Lap StartTime="2026-08-29T07:33:00Z">
            <TotalTimeSeconds>180</TotalTimeSeconds>
            <DistanceMeters>500</DistanceMeters>
            <TriggerMethod>Manual</TriggerMethod>
            <Track>
              <Trackpoint><Time>2026-08-29T07:33:00Z</Time><Position><LatitudeDegrees>43.4045</LatitudeDegrees><LongitudeDegrees>-5.900</LongitudeDegrees></Position><AltitudeMeters>130</AltitudeMeters></Trackpoint>
              <Trackpoint><Time>2026-08-29T07:36:00Z</Time><Position><LatitudeDegrees>43.409</LatitudeDegrees><LongitudeDegrees>-5.900</LongitudeDegrees></Position><AltitudeMeters>140</AltitudeMeters></Trackpoint>
            </Track>
          </Lap>
        </Activity>
      </Activities>
    </TrainingCenterDatabase>`;
    fs.writeFileSync(path.join(tmpWatchDir, '2026.08.29 09.30-RUNNING.tcx'), siblingTcx, 'utf8');

    // Create two distinct GPS activities climbing the exact same unique hill (far from Naranco seed),
    // with one containing a stationary pause and stale movingTimeSec === durationSec.
    const makeHillPoints = (totalDurSec: number, withPause = false) =>
      Array.from({ length: 15 }, (_, idx) => {
        const paused = withPause && idx >= 5 && idx <= 6;
        const stepIdx = withPause && idx > 6 ? idx - 2 : paused ? 4 : idx;
        const t = Math.round((idx / 14) * totalDurSec);
        const lat = 43.520 + stepIdx * 0.0008;
        const lon = -5.650;
        const ele = idx >= 13 ? 210 - (idx - 12) * 15 : 100 + stepIdx * 9;
        return {
          t,
          lat,
          lon,
          ele,
          hr: 145 + idx,
          speed: paused ? 0 : 2.8,
          dist: stepIdx * 90,
        };
      });

    const climb1Pts = makeHillPoints(700, true);
    const climb2Pts = makeHillPoints(560, false);

    const climbAct1 = createActivity({
      id: 'act_reload_climb_1',
      externalId: null,
      source: 'gpx',
      sport: 'running',
      subSport: 'Correr',
      title: '2026.10.01 09.00-RUNNING.gpx',
      description: null,
      startedAt: '2026-10-01T07:00:00Z',
      durationSec: 700,
      movingTimeSec: 700, // stale: should recover paused interval on reload
      distanceMeters: climb1Pts[climb1Pts.length - 1].dist ?? 1080,
      elevationGain: 100,
      elevationLoss: 20,
      avgSpeedMs: 1.54,
      maxSpeedMs: 3.0,
      avgHr: 152,
      maxHr: 165,
      avgWatts: null,
      normalizedPower: null,
      maxWatts: null,
      avgCadence: 170,
      calories: 140,
      tss: 25,
      rpe: null,
      gearId: null,
      worldName: null,
      polyline: encodePolyline(climb1Pts.map((p) => [p.lat, p.lon])),
      startLat: climb1Pts[0].lat,
      startLon: climb1Pts[0].lon,
      points: climb1Pts,
      strengthLogs: [],
      totalVolumeKg: null,
      laps: [],
      createdAt: '2026-10-01T08:00:00Z',
    });

    const climbAct2 = createActivity({
      id: 'act_reload_climb_2',
      externalId: null,
      source: 'gpx',
      sport: 'running',
      subSport: 'Correr',
      title: 'Subida Somió Rápida',
      description: null,
      startedAt: '2026-10-05T07:00:00Z',
      durationSec: 560,
      movingTimeSec: 560,
      distanceMeters: climb2Pts[climb2Pts.length - 1].dist ?? 1260,
      elevationGain: 110,
      elevationLoss: 25,
      avgSpeedMs: 2.25,
      maxSpeedMs: 3.4,
      avgHr: 162,
      maxHr: 178,
      avgWatts: null,
      normalizedPower: null,
      maxWatts: null,
      avgCadence: 178,
      calories: 135,
      tss: 28,
      rpe: null,
      gearId: null,
      worldName: null,
      polyline: encodePolyline(climb2Pts.map((p) => [p.lat, p.lon])),
      startLat: climb2Pts[0].lat,
      startLon: climb2Pts[0].lon,
      points: climb2Pts,
      strengthLogs: [],
      totalVolumeKg: null,
      laps: [],
      createdAt: '2026-10-05T08:00:00Z',
    });

    // Verify trimmed activity title & trimmed distance stay protected
    const trimmedCustom = getActivityById('act_trim_paused_test');
    assert.ok(trimmedCustom?.trimmed);
    const trimmedDistBefore = trimmedCustom.distanceMeters;

    const countBefore = listActivities().length;

    const reloadRes1 = await postReloadActivitiesRoute(
      new NextRequest('http://localhost:3000/api/activities/reload', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reloadSources: true, detectClimbs: true }),
      })
    );
    assert.equal(reloadRes1.status, 200);
    const json1 = (await reloadRes1.json()) as {
      ok: boolean;
      totalActivities: number;
      reprocessedActivities: number;
      sources: { huawei: { status: string; imported: number; updated: number } };
      segments: { before: number; created: number; total: number; effortsMatched: number };
    };

    assert.equal(json1.ok, true);
    assert.equal(json1.totalActivities, countBefore);
    assert.equal(json1.reprocessedActivities, countBefore);
    assert.equal(json1.sources.huawei.status, 'ok');
    assert.equal(json1.sources.huawei.imported, 0);
    assert.equal(json1.sources.huawei.updated, 1);

    // Check Huawei activity refreshed laps, fixed generic title, and kept user RPE=8
    const syncedAfter = getActivityById(syncedBefore.id)!;
    assert.equal(syncedAfter.title, 'Correr · 29 ago 2026');
    assert.equal(syncedAfter.rpe, 8);
    assert.equal(syncedAfter.laps?.length, 2);

    // Check generic GPX title normalized, concrete title preserved, stationary pause recovered
    const climb1After = getActivityById(climbAct1.id)!;
    const climb2After = getActivityById(climbAct2.id)!;
    assert.equal(climb1After.title, 'Correr · 01 oct 2026');
    assert.ok(climb1After.movingTimeSec < climb1After.durationSec);
    assert.equal(climb2After.title, 'Subida Somió Rápida');
    assert.equal(getActivityById('act_trim_paused_test')?.distanceMeters, trimmedDistBefore);

    // Climb discovery creates 1 deduplicated segment for the Somió hill (shared by both climbAct1 & climbAct2)
    assert.ok(json1.segments.created >= 1);
    const somioSegments = listSegments('running').filter(
      (s) => Math.abs(s.startLat - 43.52) < 0.01 && Math.abs(s.startLon - -5.65) < 0.01
    );
    assert.equal(somioSegments.length, 1);
    assert.equal(climb1After.segmentEfforts?.length, 1);
    assert.equal(climb2After.segmentEfforts?.length, 1);
    assert.equal(climb1After.segmentEfforts?.[0].segmentId, somioSegments[0].id);
    assert.equal(climb2After.segmentEfforts?.[0].segmentId, somioSegments[0].id);
    assert.equal(climb2After.segmentEfforts?.[0].prRank, 1);
    assert.equal(climb1After.segmentEfforts?.[0].prRank, 2);

    // Re-running reload a second time is idempotent (no duplicate segments or activities)
    const reloadRes2 = await postReloadActivitiesRoute(
      new NextRequest('http://localhost:3000/api/activities/reload', { method: 'POST' })
    );
    assert.equal(reloadRes2.status, 200);
    const json2 = (await reloadRes2.json()) as typeof json1;
    assert.equal(json2.totalActivities, countBefore);
    assert.equal(json2.segments.created, 0);
    assert.equal(json2.segments.total, json1.segments.total);

    // Account isolation: reloading on pequenaja only affects pequenaja's DB
    const peqReloadRes = await postReloadActivitiesRoute(
      new NextRequest('http://localhost:3000/api/activities/reload', {
        method: 'POST',
        headers: { cookie: `${ACCOUNT_COOKIE_NAME}=pequenaja` },
      })
    );
    assert.equal(peqReloadRes.status, 200);
    const peqJson = (await peqReloadRes.json()) as typeof json1;
    assert.ok(peqJson.totalActivities < json1.totalActivities);

    // Restore watchDir pref
    updateHuaweiPreferences({ watchDir: prevHw.watchDir });
  } finally {
    fs.rmSync(tmpWatchDir, { recursive: true, force: true });
  }
});

test('Telemetry chart pointer mapping syncs accurately and excludePausedTime updates splits, laps, zones, terrain and extras', async () => {
  // 1. Telemetry chart coordinate & index sync (both desktop letterboxing & non-uniform paused points)
  // Desktop wide container (1200x240) with viewBox (780x250) -> scale=0.96, renderedW=748.8, offsetX=225.6
  const leftEdgeSvgX = mapClientXToSvgViewBoxX(225.6 + 44 * 0.96, { left: 0, width: 1200, height: 240 }, 780, 250);
  const rightEdgeSvgX = mapClientXToSvgViewBoxX(225.6 + 764 * 0.96, { left: 0, width: 1200, height: 240 }, 780, 250);
  assert.ok(Math.abs(leftEdgeSvgX - 44) < 0.01);
  assert.ok(Math.abs(rightEdgeSvgX - 764) < 0.01);

  // Build points where first half has 20 points over 1 km (t=0..200) and a 300s pause at km 1.0, then 10 points up to km 2.0 (t=500..700)
  const syncPts = [
    ...Array.from({ length: 20 }, (_, i) => ({
      t: i * 10,
      dist: Math.round((i / 19) * 1000),
      lat: 43.36 + i * 0.0004,
      lon: -5.85,
      ele: 100 + i * 2,
    })),
    ...Array.from({ length: 15 }, (_, i) => ({
      t: 210 + i * 20,
      dist: 1000,
      lat: 43.36 + 19 * 0.0004,
      lon: -5.85,
      ele: 138,
    })),
    ...Array.from({ length: 10 }, (_, i) => ({
      t: 520 + i * 20,
      dist: 1000 + Math.round(((i + 1) / 10) * 1000),
      lat: 43.36 + (20 + i) * 0.0004,
      lon: -5.85,
      ele: 138 + i * 3,
    })),
  ];

  // In distance mode, clicking exactly at 50% of chart width (1.0 km) must resolve to the 1.0 km points, NOT index 50% (which would be fine here, wait: 75% width = 1.5 km must resolve to ~1500m, NOT index 75% which is still at 1000m!)
  const padL = 46;
  const innerW = 900;
  const idxAt75PctDist = resolveTelemetryPointIndexFromSvgX(padL + innerW * 0.75, padL, innerW, syncPts, 'dist');
  assert.ok(Math.abs((syncPts[idxAt75PctDist].dist ?? 0) - 1500) <= 120);

  // In time mode, clicking at 50% of time (350s) must resolve to ~t=350s inside the pause
  const idxAt50PctTime = resolveTelemetryPointIndexFromSvgX(padL + innerW * 0.5, padL, innerW, syncPts, 'time');
  assert.ok(Math.abs(syncPts[idxAt50PctTime].t - 350) <= 25);

  // Non-zero starting dist/t (after start trim): 0% maps to start, 100% maps to end
  const trimmedPts = syncPts.slice(10).map((p) => ({ ...p }));
  assert.equal(resolveTelemetryPointIndexFromSvgX(padL, padL, innerW, trimmedPts, 'dist'), 0);
  assert.equal(resolveTelemetryPointIndexFromSvgX(padL + innerW, padL, innerW, trimmedPts, 'dist'), trimmedPts.length - 1);

  // 2. excludePausedTime updates splits, laps, zones, terrain and extras consistently
  const runPausePoints = [
    // Km 1: 1000m in 300s (all moving, ascending slightly)
    ...Array.from({ length: 61 }, (_, i) => ({
      t: i * 5,
      lat: 43.4 + i * 0.0001495,
      lon: -5.8,
      ele: 100 + i * 0.4,
      hr: 155,
      cad: 174,
      dist: Math.round((i / 60) * 1000),
    })),
    // Km 2: 500m moving (150s), then 180s stopped at source (same lat/lon, lower HR 95 ppm), then 500m moving (150s) => 480s total, 300s moving
    ...Array.from({ length: 30 }, (_, i) => ({
      t: 300 + (i + 1) * 5,
      lat: 43.4 + 60 * 0.0001495 + (i + 1) * 0.0001495,
      lon: -5.8,
      ele: 124 + (i + 1) * 0.5,
      hr: 162,
      cad: 174,
      dist: 1000 + Math.round(((i + 1) / 30) * 500),
    })),
    ...Array.from({ length: 36 }, (_, i) => ({
      t: 450 + (i + 1) * 5,
      lat: 43.4 + 90 * 0.0001495,
      lon: -5.8,
      ele: 139,
      hr: 98,
      cad: 0,
      dist: 1500,
    })),
    ...Array.from({ length: 30 }, (_, i) => ({
      t: 630 + (i + 1) * 5,
      lat: 43.4 + 90 * 0.0001495 + (i + 1) * 0.0001495,
      lon: -5.8,
      ele: 139 - (i + 1) * 0.3,
      hr: 164,
      cad: 176,
      dist: 1500 + Math.round(((i + 1) / 30) * 500),
    })),
  ];

  const pauseAct = createActivity({
    id: 'act_pause_tables_test',
    externalId: null,
    source: 'huawei',
    sport: 'running',
    subSport: 'Correr',
    title: 'Rodaje con Pausa en Fuente',
    description: null,
    startedAt: '2026-10-05T08:00:00Z',
    durationSec: 780,
    movingTimeSec: 600,
    distanceMeters: 2000,
    elevationGain: 45,
    elevationLoss: 15,
    avgSpeedMs: 2.56,
    maxSpeedMs: 3.6,
    avgHr: 145,
    maxHr: 168,
    avgWatts: null,
    normalizedPower: null,
    maxWatts: null,
    avgCadence: 174,
    calories: 150,
    tss: 25,
    rpe: 5,
    gearId: null,
    worldName: null,
    polyline: encodePolyline(runPausePoints.map((p) => [p.lat, p.lon])),
    startLat: runPausePoints[0].lat,
    startLon: runPausePoints[0].lon,
    points: runPausePoints,
    strengthLogs: [],
    totalVolumeKg: null,
    // Deliberately save laps WITHOUT separate movingTimeSec (like Huawei/TCX/FIT exports without auto-pause)
    laps: [
      {
        lapNumber: 1,
        name: 'Vuelta 1',
        startDistM: 0,
        endDistM: 1000,
        distanceMeters: 1000,
        durationSec: 300,
        movingTimeSec: 300,
        avgSpeedMs: 3.33,
        elevationGain: 24,
        elevationLoss: 0,
        trigger: 'auto',
      },
      {
        lapNumber: 2,
        name: 'Vuelta 2',
        startDistM: 1000,
        endDistM: 2000,
        distanceMeters: 1000,
        durationSec: 480,
        movingTimeSec: 480,
        avgSpeedMs: 2.08,
        elevationGain: 15,
        elevationLoss: 9,
        trigger: 'auto',
      },
    ],
    excludePausedTime: false,
    createdAt: new Date().toISOString(),
  });

  // Before excluding paused time: Km 2 & Lap 2 show elapsed speed (~2.08 m/s) and Lap 2 detected movingTimeSec (~300s)
  assert.ok(pauseAct.kmSplits && pauseAct.kmSplits.length >= 2);
  const km2Before = pauseAct.kmSplits[1];
  assert.ok(km2Before.durationSec >= 470);
  assert.ok(km2Before.movingTimeSec <= 320);
  assert.ok((km2Before.avgSpeedMs ?? 0) < 2.3);

  assert.ok(pauseAct.laps && pauseAct.laps.length === 2);
  const lap2Before = pauseAct.laps[1];
  assert.ok(lap2Before.movingTimeSec <= 320, `Lap 2 should detect paused time (${lap2Before.movingTimeSec})`);
  assert.ok((lap2Before.avgSpeedMs ?? 0) < 2.3);

  const terrainBeforeSec = (pauseAct.terrainBreakdown ?? []).reduce((s, t) => s + t.durationSec, 0);
  const hrBeforeSec = (pauseAct.hrZones ?? []).reduce((s, z) => s + z.seconds, 0);
  const z1BeforeSec = pauseAct.hrZones?.[0]?.seconds ?? 0;

  // Toggle excludePausedTime = true via PATCH /api/activities/[id]
  const toggleRes = await patchActivityRoute(
    new NextRequest(`http://localhost:3000/api/activities/${pauseAct.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ excludePausedTime: true }),
    }),
    { params: Promise.resolve({ id: pauseAct.id }) }
  );
  assert.equal(toggleRes.status, 200);
  const toggleJson = (await toggleRes.json()) as { activity: typeof pauseAct };
  const after = toggleJson.activity;
  assert.equal(after.excludePausedTime, true);

  // Km 2 split & Lap 2 speed + GAP + terrain + HR zones must all update!
  const km2After = after.kmSplits![1];
  const lap2After = after.laps![1];
  assert.ok((km2After.avgSpeedMs ?? 0) > (km2Before.avgSpeedMs ?? 0) + 0.8);
  assert.ok((km2After.gapSpeedMs ?? 0) > (km2Before.gapSpeedMs ?? 0) + 0.5);
  assert.ok((lap2After.avgSpeedMs ?? 0) > (lap2Before.avgSpeedMs ?? 0) + 0.8);

  const terrainAfterSec = (after.terrainBreakdown ?? []).reduce((s, t) => s + t.durationSec, 0);
  const hrAfterSec = (after.hrZones ?? []).reduce((s, z) => s + z.seconds, 0);
  const z1AfterSec = after.hrZones?.[0]?.seconds ?? 0;
  assert.ok(terrainAfterSec < terrainBeforeSec - 120);
  assert.ok(hrAfterSec < hrBeforeSec - 120);
  assert.ok(z1AfterSec < z1BeforeSec);
  assert.ok((after.extras?.gapSpeedMs ?? 0) > (pauseAct.extras?.gapSpeedMs ?? 0) + 0.4);
});

test('Running and walking activities and segments default to dark map layer', () => {
  assert.equal(defaultMapLayerForSport('running'), 'dark');
  assert.equal(defaultMapLayerForSport('walking'), 'dark');
  assert.equal(defaultMapLayerForSport('trail'), 'topo');
  assert.equal(defaultMapLayerForSport('mountain'), 'topo');
  assert.equal(defaultMapLayerForSport('cycling'), 'osm');
  assert.equal(defaultMapLayerForSport('mywhoosh', true), 'virtual');
  assert.equal(defaultMapLayerForSport('running', true), 'virtual');

  const activityDetailSrc = fs.readFileSync(
    path.join(process.cwd(), 'src', 'app', 'actividades', '[id]', 'page.tsx'),
    'utf8'
  );
  const segmentsPageSrc = fs.readFileSync(
    path.join(process.cwd(), 'src', 'app', 'segmentos', 'page.tsx'),
    'utf8'
  );
  const activityMapSrc = fs.readFileSync(
    path.join(process.cwd(), 'src', 'components', 'ActivityMap.tsx'),
    'utf8'
  );

  assert.ok(activityDetailSrc.includes('defaultMapLayerForSport(activity.sport, Boolean(worldInfo))'));
  assert.ok(segmentsPageSrc.includes('defaultMapLayerForSport(selectedSegment.sport, Boolean(selectedSegment.worldName))'));
  assert.ok(activityMapSrc.includes('prevDefaultLayerRef'));
});

test('5-day strength split routines preserve exact names, exercises, sets, reps without preset weights and support daily manual weight logging', async () => {
  const routines = listRoutines();
  const expected = [
    {
      name: 'Día 1 – Empuje A',
      items: [
        ['Press de banca con barra', 4, '6-8'],
        ['Press inclinado con mancuernas', 3, '8-10'],
        ['Aperturas con mancuernas', 3, '12-15'],
        ['Press militar sentado', 4, '8-10'],
        ['Elevaciones laterales', 3, '12-15'],
        ['Extensión de tríceps en polea', 3, '12'],
        ['Flexiones agarre cerrado', 3, 'Al fallo técnico'],
      ],
    },
    {
      name: 'Día 2 – Tirón A',
      items: [
        ['Dominadas (pronación)', 4, 'Al fallo técnico'],
        ['Remo con barra', 4, '8'],
        ['Remo unilateral con mancuerna', 3, '10 por lado'],
        ['Jalón en polea (al pecho)', 3, '12'],
        ['Pájaros con mancuernas', 3, '15'],
        ['Curl con barra (recta)', 3, '8-10'],
        ['Curl martillo con mancuernas', 3, '10-12'],
      ],
    },
    {
      name: 'Día 3 – Pierna A (Cuádriceps) + Core',
      items: [
        ['Sentadilla con barra', 4, '8'],
        ['Sentadilla búlgara con mancuernas', 3, '10 por pierna'],
        ['Zancadas caminando con mancuernas', 3, '10-12 por pierna'],
        ['Elevaciones de gemelos (de pie)', 5, '15-20'],
        ['Elevación de piernas colgado', 3, '15'],
        ['Russian twist con disco', 3, '20 (total)'],
      ],
    },
    {
      name: 'Día 5 – Empuje B + Core',
      items: [
        ['Press de banca con barra', 4, '6-8'],
        ['Press inclinado con mancuernas', 3, '8-10'],
        ['Aperturas con mancuernas', 3, '12-15'],
        ['Press francés con barra Z', 3, '10-12'],
        ['Extensión de tríceps en polea', 3, '10-12'],
        ['Plancha con peso en la espalda', 3, '45-60 seg'],
        ['Crunch con disco', 3, '15-20'],
      ],
    },
    {
      name: 'Día 6 – Tirón B + Cadena Posterior',
      items: [
        ['Peso muerto rumano', 4, '6-8'],
        ['Hip Thrust con barra', 3, '8-10'],
        ['Buenos días con barra', 3, '10-12'],
        ['Dominadas (pronación)', 3, '6-10'],
        ['Remo con barra', 3, '8-10'],
        ['Pájaros con mancuernas', 3, '12-15'],
        ['Curl inclinado con mancuernas', 3, '10-12'],
        ['Elevaciones de gemelos (de pie)', 4, '15-20'],
        ['Plancha lateral', 3, '30-45 seg por lado'],
      ],
    },
  ] as const;

  const firstFiveNames = routines.slice(0, 5).map((r) => r.name);
  assert.deepEqual(
    firstFiveNames,
    expected.map((e) => e.name)
  );

  for (const spec of expected) {
    const rt = routines.find((r) => r.name === spec.name);
    assert.ok(rt, `Routine "${spec.name}" must exist`);
    assert.equal(rt.items.length, spec.items.length);
    rt.items.forEach((item, idx) => {
      const [exName, sets, reps] = spec.items[idx];
      assert.equal(item.exerciseName, exName);
      assert.equal(item.sets, sets);
      assert.equal(item.reps, reps);
      assert.equal(item.suggestedWeightKg, undefined, `Routine item "${exName}" must not prefill a fixed weight`);
    });
  }

  // Cable equipment is present in the catalog
  assert.ok(listHomeEquipment().some((eq) => eq.id === 'cable'));

  // Idempotent existing-DB backfill: removing migration + one routine restores it once, and subsequent deletion persists
  const db = getDb();
  db.prepare('DELETE FROM schema_migrations WHERE id = ?').run('preset_5day_routines_v1');
  assert.equal(deleteRoutine('routine_push_b_day5'), true);
  assert.equal(listRoutines().some((r) => r.id === 'routine_push_b_day5'), false);
  ensurePreset5DayRoutines(db, 'raul');
  assert.equal(listRoutines().some((r) => r.id === 'routine_push_b_day5'), true);
  assert.equal(deleteRoutine('routine_push_b_day5'), true);
  ensurePreset5DayRoutines(db, 'raul');
  assert.equal(listRoutines().some((r) => r.id === 'routine_push_b_day5'), false);
  // Restore Día 5 for API completion test
  db.prepare('DELETE FROM schema_migrations WHERE id = ?').run('preset_5day_routines_v1');
  ensurePreset5DayRoutines(db, 'raul');

  // Complete Día 5 with manual weights per set + timed plank hold
  const completeRes = await postCompleteRoutineRoute(
    new NextRequest('http://localhost:3000/api/routines/complete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        routineId: 'routine_push_b_day5',
        title: 'Día 5 – Empuje B + Core',
        durationSec: 2700,
        rpe: 8,
        strengthLogs: [
          {
            exerciseId: 'ex_bb_bench_press',
            exerciseName: 'Press de banca con barra',
            equipmentUsed: ['barbell', 'bench'],
            sets: [
              { reps: 8, weightKg: 30, completed: true },
              { reps: 8, weightKg: 32.5, completed: true },
              { reps: 7, weightKg: 32.5, completed: true },
              { reps: 6, weightKg: 35, completed: true },
            ],
          },
          {
            exerciseId: 'ex_weighted_plank',
            exerciseName: 'Plancha con peso en la espalda',
            equipmentUsed: ['mat', 'barbell'],
            sets: [
              { reps: 1, durationSec: 50, weightKg: 15, completed: true },
              { reps: 1, durationSec: 45, weightKg: 15, completed: true },
            ],
          },
        ],
      }),
    })
  );
  assert.equal(completeRes.status, 201);
  const completeJson = (await completeRes.json()) as { activity: { totalVolumeKg: number } };
  // 8*30 + 8*32.5 + 7*32.5 + 6*35 + 15 + 15 = 240 + 260 + 227.5 + 210 + 30 = 967.5 -> rounded 968
  assert.equal(completeJson.activity.totalVolumeKg, 968);

  const getRoutinesRes = await getRoutinesRoute(new NextRequest('http://localhost:3000/api/routines'));
  assert.equal(getRoutinesRes.status, 200);
  const routinesPayload = (await getRoutinesRes.json()) as {
    routines: Array<{ id: string; timesCompleted: number }>;
    lastExerciseLogs: Record<string, { sets: Array<{ weightKg: number }> }>;
  };
  const day5After = routinesPayload.routines.find((r) => r.id === 'routine_push_b_day5');
  assert.equal(day5After?.timesCompleted, 1);
  assert.deepEqual(
    routinesPayload.lastExerciseLogs.ex_bb_bench_press?.sets.map((s) => s.weightKg),
    [30, 32.5, 32.5, 35]
  );
});

test('Exercise illustrations exist for all exercises and exercise/routine/workout image attachments persist across APIs', async () => {
  // 1. Every default exercise has a unified .jpg illustration whose static asset exists in public/exercises/
  const publicDir = path.join(process.cwd(), 'public');
  assert.ok(DEFAULT_EXERCISES.length >= 83);
  for (const ex of DEFAULT_EXERCISES) {
    assert.equal(ex.imageUrl, `/exercises/${ex.id}.jpg`, `Expected unified .jpg imageUrl for ${ex.id}`);
    const assetPath = path.join(publicDir, ex.imageUrl.replace(/^\//, ''));
    assert.ok(fs.existsSync(assetPath), `Missing exercise asset on disk: ${assetPath}`);
  }
  const svgLeftovers = fs.readdirSync(path.join(publicDir, 'exercises')).filter((f) => f.endsWith('.svg'));
  assert.deepEqual(svgLeftovers, [], 'All exercise illustrations should be unified .jpg files with no .svg leftovers');

  // 2. listAllExercises & listRoutines surface imageUrl on built-in exercises and routine items
  const allExercises = listAllExercises();
  assert.ok(allExercises.every((ex) => Boolean(ex.imageUrl)));
  const routines = listRoutines();
  assert.ok(routines.length > 0);
  for (const rt of routines) {
    for (const item of rt.items) {
      assert.ok(item.imageUrl, `Missing item imageUrl for ${item.exerciseId} in ${rt.id}`);
    }
  }

  // 3. Generate a real 16x16 PNG buffer via sharp and upload via FormData to POST /api/uploads
  const pngBuf = await sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 22, g: 27, b: 38 } },
  })
    .png()
    .toBuffer();

  const form = new FormData();
  form.append('file', new File([new Uint8Array(pngBuf)], 'bench-photo.png', { type: 'image/png' }));
  const uploadRes = await postUploadRoute(
    new NextRequest('http://localhost:3000/api/uploads', {
      method: 'POST',
      body: form,
    })
  );
  assert.equal(uploadRes.status, 201);
  const uploadJson = (await uploadRes.json()) as { url: string; filename: string; mime: string };
  assert.ok(uploadJson.url.startsWith('/api/uploads/'));
  assert.equal(uploadJson.mime, 'image/png');

  // Verify serving uploaded file back via GET /api/uploads/[filename]
  const serveRes = await getUploadedFileRoute(
    new NextRequest(`http://localhost:3000${uploadJson.url}`),
    { params: Promise.resolve({ filename: uploadJson.filename }) }
  );
  assert.equal(serveRes.status, 200);
  assert.equal(serveRes.headers.get('content-type'), 'image/png');
  const servedBytes = Buffer.from(await serveRes.arrayBuffer());
  assert.deepEqual(servedBytes, pngBuf);

  // Reject spoofed/non-image upload payloads even with image/png mime claim
  const badForm = new FormData();
  badForm.append('file', new File(['<script>alert(1)</script>'], 'xss.png', { type: 'image/png' }));
  const badUploadRes = await postUploadRoute(
    new NextRequest('http://localhost:3000/api/uploads', {
      method: 'POST',
      body: badForm,
    })
  );
  assert.equal(badUploadRes.status, 400);

  // 4. Built-in exercise override via PATCH /api/exercises/[id] + reset to default guide
  const patchBuiltInRes = await patchExerciseRoute(
    new NextRequest('http://localhost:3000/api/exercises/ex_bb_bench_press', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ imageUrl: uploadJson.url }),
    }),
    { params: Promise.resolve({ id: 'ex_bb_bench_press' }) }
  );
  assert.equal(patchBuiltInRes.status, 200);
  const patchedBuiltIn = (await patchBuiltInRes.json()) as { exercise: { imageUrl: string } };
  assert.equal(patchedBuiltIn.exercise.imageUrl, uploadJson.url);

  const resetBuiltInRes = await patchExerciseRoute(
    new NextRequest('http://localhost:3000/api/exercises/ex_bb_bench_press', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ imageUrl: null }),
    }),
    { params: Promise.resolve({ id: 'ex_bb_bench_press' }) }
  );
  assert.equal(resetBuiltInRes.status, 200);
  const resetBuiltIn = (await resetBuiltInRes.json()) as { exercise: { imageUrl: string } };
  assert.equal(resetBuiltIn.exercise.imageUrl, '/exercises/ex_bb_bench_press.jpg');

  // 5. Custom exercise create with imageUrl & update
  const customExRes = await postExercisesRoute(
    new NextRequest('http://localhost:3000/api/exercises', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Prensa inclinada custom',
        muscleGroup: 'piernas',
        pattern: 'rodilla',
        requiredEquipment: [],
        defaultSets: 4,
        defaultReps: '10',
        restSeconds: 90,
        instructions: 'Bajada controlada.',
        imageUrl: uploadJson.url,
      }),
    })
  );
  assert.equal(customExRes.status, 201);
  const customExPayload = (await customExRes.json()) as { exercise: { id: string; imageUrl: string } };
  assert.equal(customExPayload.exercise.imageUrl, uploadJson.url);

  const getExListRes = await getExercisesRoute(new NextRequest('http://localhost:3000/api/exercises'));
  assert.equal(getExListRes.status, 200);
  const getExListJson = (await getExListRes.json()) as { exercises: Array<{ id: string; imageUrl?: string | null }> };
  assert.equal(
    getExListJson.exercises.find((e) => e.id === customExPayload.exercise.id)?.imageUrl,
    uploadJson.url
  );

  // 6. Routine coverImageUrl + per-item imageUrl on POST /api/routines and PATCH /api/routines/[id]
  const createRtRes = await postRoutinesRoute(
    new NextRequest('http://localhost:3000/api/routines', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Rutina con portada',
        goal: 'fuerza_general',
        level: 'intermedio',
        estimatedMinutes: 35,
        equipmentIds: ['barbell'],
        coverImageUrl: uploadJson.url,
        items: [
          {
            exerciseId: customExPayload.exercise.id,
            exerciseName: 'Prensa inclinada custom',
            muscleGroup: 'piernas',
            requiredEquipment: [],
            sets: 3,
            reps: '10',
            restSeconds: 90,
            imageUrl: uploadJson.url,
          },
        ],
      }),
    })
  );
  assert.equal(createRtRes.status, 201);
  const createdRt = (await createRtRes.json()) as {
    routine: { id: string; coverImageUrl: string | null; items: Array<{ imageUrl?: string | null }> };
  };
  assert.equal(createdRt.routine.coverImageUrl, uploadJson.url);
  assert.equal(createdRt.routine.items[0].imageUrl, uploadJson.url);

  const patchRtRes = await patchRoutineRoute(
    new NextRequest(`http://localhost:3000/api/routines/${createdRt.routine.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        coverImageUrl: 'javascript:alert(1)', // must be sanitized out
      }),
    }),
    { params: Promise.resolve({ id: createdRt.routine.id }) }
  );
  assert.equal(patchRtRes.status, 200);
  const patchedRt = (await patchRtRes.json()) as { routine: { coverImageUrl: string | null } };
  assert.equal(patchedRt.routine.coverImageUrl, null);

  // 7. Workout completion & manual activity create/patch with images
  const completeImgRes = await postCompleteRoutineRoute(
    new NextRequest('http://localhost:3000/api/routines/complete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        routineId: createdRt.routine.id,
        title: 'Entreno con foto',
        durationSec: 1800,
        rpe: 8,
        images: [uploadJson.url, 'javascript:alert(1)'],
        strengthLogs: [],
      }),
    })
  );
  assert.equal(completeImgRes.status, 201);
  const completedImg = (await completeImgRes.json()) as { activity: { id: string; images?: string[] } };
  assert.deepEqual(completedImg.activity.images, [uploadJson.url]);

  const manualActRes = await postActivitiesRoute(
    new NextRequest('http://localhost:3000/api/activities', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        sport: 'running',
        title: 'Rodaje con foto',
        durationSec: 1800,
        distanceMeters: 5000,
        images: [uploadJson.url],
      }),
    })
  );
  assert.equal(manualActRes.status, 201);
  const manualAct = (await manualActRes.json()) as { activity: { id: string; images?: string[] } };
  assert.deepEqual(manualAct.activity.images, [uploadJson.url]);

  const getActRes = await getActivityByIdRoute(
    new NextRequest(`http://localhost:3000/api/activities/${manualAct.activity.id}`),
    { params: Promise.resolve({ id: manualAct.activity.id }) }
  );
  assert.equal(getActRes.status, 200);
  const getActJson = (await getActRes.json()) as { activity: { images?: string[] } };
  assert.deepEqual(getActJson.activity.images, [uploadJson.url]);

  const patchActRes = await patchActivityRoute(
    new NextRequest(`http://localhost:3000/api/activities/${manualAct.activity.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ images: [] }),
    }),
    { params: Promise.resolve({ id: manualAct.activity.id }) }
  );
  assert.equal(patchActRes.status, 200);
  const patchedActJson = (await patchActRes.json()) as { activity: { images?: string[] } };
  assert.deepEqual(patchedActJson.activity.images, []);
});

test('Per-dumbbell (×2) exercises, preset routines, custom exercises, and volume multiplication work end-to-end', async () => {
  // 1. Every dumbbell exercise in DEFAULT_EXERCISES is explicitly classified as either 2-dumbbell (perDumbbell: true) or 1-dumbbell
  const dumbbellExercises = DEFAULT_EXERCISES.filter((ex) => ex.requiredEquipment.includes('dumbbells'));
  assert.equal(dumbbellExercises.length, 20);
  for (const ex of dumbbellExercises) {
    if (PER_DUMBBELL_EXERCISE_IDS.has(ex.id)) {
      assert.equal(ex.perDumbbell, true, `Expected perDumbbell=true for ${ex.id}`);
    } else if (SINGLE_DUMBBELL_EXERCISE_IDS.has(ex.id)) {
      assert.equal(ex.perDumbbell, false, `Expected perDumbbell=false for single-dumbbell ${ex.id}`);
    } else {
      assert.fail(`Unclassified dumbbell exercise: ${ex.id}`);
    }
  }

  // Volume helper sanity checks
  assert.equal(calculateStrengthSetVolumeKg({ reps: 10, weightKg: 12 }, true), 240);
  assert.equal(calculateStrengthSetVolumeKg({ reps: 10, weightKg: 12 }, false), 120);
  assert.equal(calculateStrengthSetVolumeKg({ reps: 1, durationSec: 40, weightKg: 15 }, true), 30);

  // 2. Preset 5-day routines automatically surface perDumbbell on bilateral dumbbell exercises
  const routines = listRoutines();
  const day1 = routines.find((r) => r.id === 'routine_push_a_day1');
  assert.ok(day1);
  assert.equal(day1.items.find((i) => i.exerciseId === 'ex_db_incline_press')?.perDumbbell, true);
  assert.equal(day1.items.find((i) => i.exerciseId === 'ex_db_chest_fly')?.perDumbbell, true);
  assert.equal(day1.items.find((i) => i.exerciseId === 'ex_db_seated_shoulder_press')?.perDumbbell, true);
  assert.equal(day1.items.find((i) => i.exerciseId === 'ex_db_lateral_raise')?.perDumbbell, true);
  assert.equal(day1.items.find((i) => i.exerciseId === 'ex_bb_bench_press')?.perDumbbell, false);

  const day2 = routines.find((r) => r.id === 'routine_pull_a_day2');
  assert.ok(day2);
  assert.equal(day2.items.find((i) => i.exerciseId === 'ex_db_rear_delt_fly')?.perDumbbell, true);
  assert.equal(day2.items.find((i) => i.exerciseId === 'ex_db_hammer_curl_strict')?.perDumbbell, true);
  assert.equal(day2.items.find((i) => i.exerciseId === 'ex_db_one_arm_row')?.perDumbbell, false);

  const day6 = routines.find((r) => r.id === 'routine_pull_b_day6');
  assert.ok(day6);
  assert.equal(day6.items.find((i) => i.exerciseId === 'ex_db_incline_curl')?.perDumbbell, true);

  // 3. Custom exercises persist perDumbbell across SQLite & API
  const customPerDbRes = await postExercisesRoute(
    new NextRequest('http://localhost:3000/api/exercises', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Curl concentrado bilateral',
        muscleGroup: 'brazos',
        pattern: 'traccion',
        requiredEquipment: ['dumbbells'],
        defaultSets: 3,
        defaultReps: '12',
        restSeconds: 60,
        perDumbbell: true,
      }),
    })
  );
  assert.equal(customPerDbRes.status, 201);
  const customPerDb = (await customPerDbRes.json()) as { exercise: { id: string; perDumbbell?: boolean } };
  assert.equal(customPerDb.exercise.perDumbbell, true);

  const customSingleDbRes = await postExercisesRoute(
    new NextRequest('http://localhost:3000/api/exercises', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Pullover con 1 mancuerna',
        muscleGroup: 'espalda',
        pattern: 'traccion',
        requiredEquipment: ['dumbbells', 'bench'],
        defaultSets: 3,
        defaultReps: '12',
        restSeconds: 75,
        perDumbbell: false,
      }),
    })
  );
  assert.equal(customSingleDbRes.status, 201);
  const customSingleDb = (await customSingleDbRes.json()) as { exercise: { id: string; perDumbbell?: boolean } };
  assert.equal(customSingleDb.exercise.perDumbbell, false);

  const listExJson = (await (
    await getExercisesRoute(new NextRequest('http://localhost:3000/api/exercises'))
  ).json()) as { exercises: Array<{ id: string; perDumbbell?: boolean }> };
  assert.equal(listExJson.exercises.find((e) => e.id === customPerDb.exercise.id)?.perDumbbell, true);
  assert.equal(listExJson.exercises.find((e) => e.id === customSingleDb.exercise.id)?.perDumbbell, false);

  // 4. Completing a routine multiplies bilateral dumbbell sets by ×2 while leaving 1-dumbbell & barbell sets at ×1
  const completeDbRes = await postCompleteRoutineRoute(
    new NextRequest('http://localhost:3000/api/routines/complete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        routineId: 'routine_push_a_day1',
        title: 'Día 1 – Empuje A (Test Mancuernas)',
        durationSec: 2400,
        rpe: 8,
        strengthLogs: [
          {
            // Bilateral 2-dumbbell exercise: 3 * 10 * 12 kg c/u * 2 = 720 kg
            exerciseId: 'ex_db_bench_press',
            exerciseName: 'Press de pecho en banco con mancuernas',
            equipmentUsed: ['dumbbells', 'bench'],
            sets: [
              { reps: 10, weightKg: 12, completed: true },
              { reps: 10, weightKg: 12, completed: true },
              { reps: 10, weightKg: 12, completed: true },
            ],
          },
          {
            // Single-dumbbell exercise: 3 * 10 * 16 kg * 1 = 480 kg
            exerciseId: 'ex_db_one_arm_row',
            exerciseName: 'Remo a una mano con mancuerna',
            equipmentUsed: ['dumbbells', 'bench'],
            sets: [
              { reps: 10, weightKg: 16, completed: true },
              { reps: 10, weightKg: 16, completed: true },
              { reps: 10, weightKg: 16, completed: true },
            ],
          },
          {
            // Barbell exercise: 2 * 5 * 60 kg * 1 = 600 kg
            exerciseId: 'ex_bb_bench_press',
            exerciseName: 'Press de banca con barra',
            equipmentUsed: ['barbell', 'bench'],
            sets: [
              { reps: 5, weightKg: 60, completed: true },
              { reps: 5, weightKg: 60, completed: true },
            ],
          },
        ],
      }),
    })
  );
  assert.equal(completeDbRes.status, 201);
  const completedDb = (await completeDbRes.json()) as {
    activity: {
      totalVolumeKg: number;
      strengthLogs: Array<{ exerciseId: string; perDumbbell?: boolean }>;
    };
  };
  assert.equal(completedDb.activity.totalVolumeKg, 1800);
  assert.equal(
    completedDb.activity.strengthLogs.find((l) => l.exerciseId === 'ex_db_bench_press')?.perDumbbell,
    true
  );

  // 5. GET /api/routines surfaces perDumbbell in lastExerciseLogs
  const afterRoutinesJson = (await (
    await getRoutinesRoute(new NextRequest('http://localhost:3000/api/routines'))
  ).json()) as {
    lastExerciseLogs: Record<string, { perDumbbell?: boolean; sets: Array<{ weightKg: number }> }>;
  };
  assert.equal(afterRoutinesJson.lastExerciseLogs.ex_db_bench_press?.perDumbbell, true);
  assert.deepEqual(
    afterRoutinesJson.lastExerciseLogs.ex_db_bench_press?.sets.map((s) => s.weightKg),
    [12, 12, 12]
  );
  assert.equal(afterRoutinesJson.lastExerciseLogs.ex_db_one_arm_row?.perDumbbell, undefined);
});

test('Unchecked exercises and uncompleted sets are excluded when finishing a workout', async () => {
  const res = await postCompleteRoutineRoute(
    new NextRequest('http://localhost:3000/api/routines/complete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        routineId: 'routine_push_a_day1',
        title: 'Entreno parcial',
        durationSec: 1500,
        rpe: 7,
        strengthLogs: [
          {
            exerciseId: 'ex_db_lateral_raise',
            exerciseName: 'Elevaciones laterales',
            equipmentUsed: ['dumbbells'],
            sets: [
              { reps: 12, weightKg: 8, completed: true },
              { reps: 12, weightKg: 8, completed: true },
              { reps: 12, weightKg: 8, completed: false },
            ],
          },
          {
            exerciseId: 'ex_close_grip_pushup',
            exerciseName: 'Flexiones agarre cerrado',
            equipmentUsed: [],
            sets: [
              { reps: 12, weightKg: 0, completed: false },
              { reps: 12, weightKg: 0, completed: false },
            ],
          },
        ],
      }),
    })
  );
  assert.equal(res.status, 201);
  const payload = (await res.json()) as {
    activity: {
      id: string;
      description: string | null;
      totalVolumeKg: number;
      strengthLogs: Array<{ exerciseId: string; sets: Array<{ completed: boolean; weightKg: number }> }>;
    };
  };

  // Solo debe guardarse ex_db_lateral_raise (con sus 2 series marcadas), NO ex_close_grip_pushup
  assert.equal(payload.activity.strengthLogs.length, 1);
  assert.equal(payload.activity.strengthLogs[0].exerciseId, 'ex_db_lateral_raise');
  assert.equal(payload.activity.strengthLogs[0].sets.length, 2);
  assert.ok(payload.activity.strengthLogs[0].sets.every((s) => s.completed));
  // 2 * 12 * 8 * 2 (perDumbbell) = 384 kg
  assert.equal(payload.activity.totalVolumeKg, 384);
  assert.ok(payload.activity.description?.includes('1 ejercicio'));

  // Y el ejercicio no hecho no debe aparecer en lastExerciseLogs
  const rtJson = (await (
    await getRoutinesRoute(new NextRequest('http://localhost:3000/api/routines'))
  ).json()) as {
    lastExerciseLogs: Record<string, { sets: Array<{ weightKg: number }> }>;
  };
  assert.equal(rtJson.lastExerciseLogs.ex_close_grip_pushup, undefined);
  assert.equal(rtJson.lastExerciseLogs.ex_db_lateral_raise?.sets.length, 2);
});

test('Editing a finished strength workout updates exercises, weights, reps, totalVolumeKg, and preserves logs on unrelated PATCH', async () => {
  const createRes = await postCompleteRoutineRoute(
    new NextRequest('http://localhost:3000/api/routines/complete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        routineId: 'routine_push_a_day1',
        title: 'Entreno editable',
        durationSec: 2100,
        rpe: 7,
        strengthLogs: [
          {
            exerciseId: 'ex_db_incline_press',
            exerciseName: 'Press inclinado con mancuernas',
            equipmentUsed: ['dumbbells', 'bench'],
            sets: [
              { reps: 10, weightKg: 10, completed: true },
              { reps: 10, weightKg: 10, completed: true },
            ],
          },
        ],
      }),
    })
  );
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()) as { activity: { id: string; totalVolumeKg: number } };
  assert.equal(created.activity.totalVolumeKg, 400);

  // Editar ejercicio, series, pesos (decimales) y añadir un segundo ejercicio con barra
  const editRes = await patchActivityRoute(
    new NextRequest(`http://localhost:3000/api/activities/${created.activity.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Entreno editado',
        strengthLogs: [
          {
            exerciseId: 'ex_db_bench_press',
            exerciseName: 'Press de pecho en banco con mancuernas',
            equipmentUsed: ['dumbbells', 'bench'],
            perDumbbell: true,
            sets: [
              { reps: 10, weightKg: 12.5, completed: true },
              { reps: 10, weightKg: 12.5, completed: true },
              { reps: 10, weightKg: 12.5, completed: true },
            ],
          },
          {
            exerciseId: 'ex_bb_row',
            exerciseName: 'Remo con barra',
            equipmentUsed: ['barbell'],
            perDumbbell: false,
            sets: [
              { reps: 8, weightKg: 50, completed: true },
              { reps: 8, weightKg: 50, completed: true },
            ],
          },
        ],
      }),
    }),
    { params: Promise.resolve({ id: created.activity.id }) }
  );
  assert.equal(editRes.status, 200);
  const edited = (await editRes.json()) as {
    activity: {
      title: string;
      description: string | null;
      totalVolumeKg: number;
      strengthLogs: Array<{
        exerciseId: string;
        perDumbbell?: boolean;
        sets: Array<{ reps: number; weightKg: number }>;
      }>;
    };
  };

  // 3 * 10 * 12.5 * 2 = 750 + 2 * 8 * 50 = 800 -> 1550 kg
  assert.equal(edited.activity.title, 'Entreno editado');
  assert.equal(edited.activity.totalVolumeKg, 1550);
  assert.equal(edited.activity.strengthLogs.length, 2);
  assert.equal(edited.activity.strengthLogs[0].exerciseId, 'ex_db_bench_press');
  assert.equal(edited.activity.strengthLogs[0].perDumbbell, true);
  assert.deepEqual(
    edited.activity.strengthLogs[0].sets.map((s) => s.weightKg),
    [12.5, 12.5, 12.5]
  );
  assert.equal(edited.activity.strengthLogs[1].exerciseId, 'ex_bb_row');
  assert.ok(edited.activity.description?.includes('2 ejercicios'));
  assert.ok(edited.activity.description?.includes('1550 kg'));

  // Un PATCH no relacionado (doneTogether) no debe borrar ni alterar los strengthLogs
  const patchTogetherRes = await patchActivityRoute(
    new NextRequest(`http://localhost:3000/api/activities/${created.activity.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ doneTogether: true }),
    }),
    { params: Promise.resolve({ id: created.activity.id }) }
  );
  assert.equal(patchTogetherRes.status, 200);
  const afterTogether = (await patchTogetherRes.json()) as {
    activity: { totalVolumeKg: number; strengthLogs: Array<{ exerciseId: string }>; doneTogether?: boolean };
  };
  assert.equal(afterTogether.activity.doneTogether, true);
  assert.equal(afterTogether.activity.totalVolumeKg, 1550);
  assert.equal(afterTogether.activity.strengthLogs.length, 2);
});


test('Selector de franjas de tiempo: ventanas locales (día/semana/mes), estadísticas agregadas y filtro from/to en la API', async () => {
  // --- 1) Modo Días: ventana = semana local (lunes a domingo) con el día seleccionado dentro ---
  const dayRange = resolveRange('day', '2026-11-13'); // viernes 13 de noviembre de 2026
  assert.equal(dayRange.buckets.length, 7);
  assert.equal(dayRange.buckets[0].key, '2026-11-09');
  assert.equal(dayRange.buckets[6].key, '2026-11-15');
  assert.equal(dayRange.selectedKey, '2026-11-13');
  assert.ok(dayRange.windowLabel.startsWith('9 – 15 nov'), dayRange.windowLabel);
  assert.ok(dayRange.selectedLabel.includes('2026'), dayRange.selectedLabel);

  // --- 2) Modo Semanas: 8 barriles terminando en la semana seleccionada ---
  const weekRange = resolveRange('week', '2026-11-13');
  assert.equal(weekRange.buckets.length, 8);
  assert.equal(weekRange.buckets[0].key, '2026-09-21');
  assert.equal(weekRange.buckets[7].key, '2026-11-09');
  assert.equal(weekRange.selectedKey, '2026-11-09');
  assert.ok(weekRange.windowLabel.startsWith('21 sept – 15 nov'), weekRange.windowLabel);

  // --- 3) Modo Meses: 12 meses del año del anchor, con año bajo enero ---
  const monthRange = resolveRange('month', '2026-11-13');
  assert.equal(monthRange.buckets.length, 12);
  assert.equal(monthRange.buckets[0].label, 'ene');
  assert.equal(monthRange.buckets[0].caption, '2026');
  assert.equal(monthRange.buckets[10].key, '2026-11-01');
  assert.equal(monthRange.buckets[10].label, 'nov');
  assert.ok(monthRange.selectedLabel.includes('noviembre'), monthRange.selectedLabel);
  assert.equal(monthRange.windowLabel, '2026');

  // La pestaña 'Todo' no filtra por fechas: solo aporta el resumen mensual de contexto
  const allRange = resolveRange('all', '2026-11-13');
  assert.equal(allRange.windowStart, '');
  assert.equal(allRange.windowEnd, '');
  assert.equal(allRange.selectedStart, '');
  assert.equal(allRange.selectedKey, 'all');
  assert.equal(allRange.buckets.length, 12);
  assert.equal(dayRange.windowStart, new Date(2026, 10, 9).toISOString());
  assert.equal(dayRange.windowEnd, new Date(2026, 10, 16).toISOString());

  // --- 4) Navegación entre franjas y bloqueo del futuro ---
  assert.equal(shiftAnchorKey('day', '2026-11-13', -1), '2026-11-12');
  assert.equal(shiftAnchorKey('week', '2026-11-13', -1), '2026-11-02');
  assert.equal(shiftAnchorKey('month', '2026-11-13', -1), '2026-10-01');
  assert.equal(shiftAnchorKey('day', todayKey(), 5), todayKey());
  assert.equal(isNextDisabled('day', todayKey()), true);
  assert.equal(isNextDisabled('day', '2020-01-01'), false);
  assert.equal(isNextDisabled('all', todayKey()), true);

  // --- 5) Rejilla del calendario: semana de lunes a domingo, días vecinos incluidos ---
  const grid = buildMonthGrid(new Date(2026, 10, 1));
  assert.equal(grid[0][0].weekdayInitial, 'L');
  const cells = grid.flat();
  assert.equal(cells.find((c) => c.key === '2026-11-13')?.inMonth, true);
  assert.equal(cells.find((c) => c.key === '2026-11-01')?.weekdayInitial, 'D'); // 1 nov 2026 = domingo
  assert.equal(cells.filter((c) => c.key === '2026-10-26')[0].inMonth, false);

  // --- 6) Actividades reales filtradas por la ventana temporal a través de la API ---
  const localIso = (dayKey: string, hour = 9) => new Date(`${dayKey}T${String(hour).padStart(2, '0')}:00:00`).toISOString();
  const createOn = async (dayKey: string, durationMin: number, distanceKm: number, avgHr: number) => {
    const res = await postActivitiesRoute(
      new NextRequest('http://localhost:3000/api/activities', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: `Franja ${dayKey}`,
          sport: 'running',
          startedAt: localIso(dayKey),
          durationMin,
          distanceKm,
          avgHr,
        }),
      })
    );
    assert.equal(res.status, 201);
    return ((await res.json()) as { activity: { id: string } }).activity.id;
  };

  const idFriday = await createOn('2026-11-13', 45, 6.2, 150);
  const idSaturday = await createOn('2026-11-14', 30, 4, 120);
  const idOutsideWeek = await createOn('2026-11-16', 60, 9, 140);

  const windowRes = await getActivitiesRoute(
    new NextRequest(
      `http://localhost:3000/api/activities?from=${encodeURIComponent(dayRange.windowStart)}&to=${encodeURIComponent(dayRange.windowEnd)}`
    )
  );
  const windowJson = (await windowRes.json()) as {
    activities: Array<{ id: string; startedAt: string }>;
    range: { from: string | null; to: string | null };
  };
  const windowIds = windowJson.activities.map((a) => a.id);
  assert.ok(windowIds.includes(idFriday) && windowIds.includes(idSaturday), JSON.stringify(windowIds));
  assert.equal(windowIds.includes(idOutsideWeek), false);
  assert.equal(windowJson.range.from, dayRange.windowStart);
  assert.equal(windowJson.range.to, dayRange.windowEnd);
  for (const act of windowJson.activities) {
    const ts = Date.parse(act.startedAt);
    assert.ok(ts >= Date.parse(dayRange.windowStart) && ts < Date.parse(dayRange.windowEnd), act.startedAt);
  }

  // Params inválidos: se ignoran y la consulta devuelve el historial completo
  const badRes = await getActivitiesRoute(
    new NextRequest('http://localhost:3000/api/activities?from=nope&to=tambien-nope')
  );
  const badJson = (await badRes.json()) as { activities: unknown[]; range: { from: string | null } };
  assert.equal(badJson.range.from, null);
  assert.ok(badJson.activities.length >= windowJson.activities.length);

  // --- 7) Selección del día (subconjunto de la ventana) y agregados por barril ---
  const dayOnly = filterActivitiesByIsoRange(windowJson.activities as never, dayRange.selectedStart, dayRange.selectedEnd);
  assert.ok(dayOnly.some((a) => a.id === idFriday), 'el viernes debe estar en la selección del día');
  assert.equal(dayOnly.some((a) => a.id === idSaturday), false);
  assert.equal(dayOnly.some((a) => a.id === idOutsideWeek), false);
  for (const act of dayOnly) {
    assert.equal(localDayKey(new Date(Date.parse(act.startedAt))), '2026-11-13');
  }

  const seeded = [
    { ...(await getActivityById(idFriday))!, startedAt: localIso('2026-11-13') },
    { ...(await getActivityById(idSaturday))!, startedAt: localIso('2026-11-14') },
  ];
  const bucketStats = statsForBuckets(seeded, dayRange.buckets);
  assert.equal(bucketStats.find((b) => b.bucket.key === '2026-11-13')?.sessions, 1);
  assert.equal(bucketStats.find((b) => b.bucket.key === '2026-11-14')?.sessions, 1);
  assert.equal(bucketStats.find((b) => b.bucket.key === '2026-11-09')?.sessions, 0);

  const totals = summarizeActivities(seeded);
  assert.equal(totals.sessions, 2);
  assert.equal(totals.durationSec, 45 * 60 + 30 * 60);
  assert.equal(totals.distanceMeters, 6200 + 4000);
  assert.equal(totals.avgHr, 138); // media ponderada por duración: (150*2700 + 120*1800) / 4500
  assert.equal(totals.bySport.running, 2);

  const groups = groupActivitiesByDay(seeded);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].key, '2026-11-14'); // más reciente primero
  assert.equal(groups[0].items.length, 1);

  // --- 8) Formateo de métricas para el gráfico ---
  assert.equal(formatMetricValue('time', 2700), '45:00');
  assert.equal(formatMetricValue('time', 4500), '1:15:00');
  assert.equal(formatMetricValue('distance', 10.2), '10.20 km');
  assert.equal(formatMetricValue('sessions', 1), '1 sesión');
  assert.equal(formatMetricValue('sessions', 3), '3 sesiones');
  assert.equal(localDayKey(new Date('2026-11-13T12:00:00')), '2026-11-13');

  // Una franja sin actividades queda vacía (el calendario y las barras lo muestran así)
  const emptyWindow = (await (
    await getActivitiesRoute(
      new NextRequest(
        `http://localhost:3000/api/activities?from=${encodeURIComponent('2035-03-03T00:00:00.000Z')}&to=${encodeURIComponent('2035-03-04T00:00:00.000Z')}`
      )
    )
  ).json()) as { activities: unknown[] };
  assert.equal(emptyWindow.activities.length, 0);

  // Limpieza de las actividades creadas solo para esta prueba
  getDb()
    .prepare('DELETE FROM activities WHERE id IN (?, ?, ?)')
    .run(idFriday, idSaturday, idOutsideWeek);
});

test('Constructor y editor de rutinas: alta compartida de ejercicios y PATCH con ejercicios añadidos', async () => {
  const dumbbellEx = DEFAULT_EXERCISES.find((ex) => ex.id === 'ex_db_bench_press');
  const bodyweightEx = DEFAULT_EXERCISES.find((ex) => ex.id === 'ex_pushup');
  assert.ok(dumbbellEx && bodyweightEx);

  // --- buildRoutineItemFromExercise hereda los valores por defecto del catálogo ---
  const dbRow = buildRoutineItemFromExercise(dumbbellEx);
  assert.equal(dbRow.exerciseId, dumbbellEx.id);
  assert.equal(dbRow.exerciseName, dumbbellEx.name);
  assert.equal(dbRow.muscleGroup, dumbbellEx.muscleGroup);
  assert.deepEqual(dbRow.requiredEquipment, dumbbellEx.requiredEquipment);
  assert.equal(dbRow.sets, dumbbellEx.defaultSets);
  assert.equal(dbRow.reps, dumbbellEx.defaultReps);
  assert.equal(dbRow.restSeconds, dumbbellEx.restSeconds);
  assert.equal(dbRow.notes, dumbbellEx.instructions);
  assert.equal(dbRow.suggestedWeightKg, 10); // solo se sugiere peso en mancuernas
  assert.equal(dbRow.perDumbbell, dumbbellEx.perDumbbell ?? PER_DUMBBELL_EXERCISE_IDS.has(dumbbellEx.id));
  assert.equal(buildRoutineItemFromExercise(bodyweightEx).suggestedWeightKg, undefined);

  // --- Alta de una rutina de un solo ejercicio (la que luego se edita) ---
  const createRes = await postRoutinesRoute(
    new NextRequest('http://localhost:3000/api/routines', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Rutina editable desde el modal',
        estimatedMinutes: 40,
        equipmentIds: [],
        items: [buildRoutineItemFromExercise(bodyweightEx)],
      }),
    })
  );
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()) as { routine: { id: string; items: unknown[] } };
  assert.equal(created.routine.items.length, 1);

  // --- El editor añade un ejercicio nuevo: items, material y duración ---
  const editedItems = [{ ...dbRow, sets: 5, imageUrl: 'javascript:alert(1)' }, buildRoutineItemFromExercise(bodyweightEx)];
  const patchRes = await patchRoutineRoute(
    new NextRequest(`http://localhost:3000/api/routines/${created.routine.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        items: editedItems,
        estimatedMinutes: Math.max(15, editedItems.length * 6),
        equipmentIds: Array.from(new Set(editedItems.flatMap((it) => it.requiredEquipment))),
      }),
    }),
    { params: Promise.resolve({ id: created.routine.id }) }
  );
  assert.equal(patchRes.status, 200);
  const patched = (await patchRes.json()) as {
    routine: { items: Array<{ exerciseId: string; sets: number; imageUrl?: string | null }>; estimatedMinutes: number; equipmentIds: string[] };
  };
  assert.equal(patched.routine.items.length, 2);
  assert.equal(patched.routine.items[0].exerciseId, dumbbellEx.id);
  assert.equal(patched.routine.items[0].sets, 5);
  assert.equal(patched.routine.items[0].imageUrl, null); // la API sanea la imagen
  // 2 ejercicios × 6 min = 12, pero el constructor aplica un mínimo de 15 minutos.
  assert.equal(patched.routine.estimatedMinutes, 15);
  assert.ok(patched.routine.equipmentIds.includes('dumbbells'));

  // --- Quitar el ejercicio añadido revierte el material de la rutina ---
  const trimRes = await patchRoutineRoute(
    new NextRequest(`http://localhost:3000/api/routines/${created.routine.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items: [buildRoutineItemFromExercise(bodyweightEx)], equipmentIds: [] }),
    }),
    { params: Promise.resolve({ id: created.routine.id }) }
  );
  assert.equal(trimRes.status, 200);
  const trimmed = (await trimRes.json()) as { routine: { items: unknown[]; equipmentIds: string[] } };
  assert.equal(trimmed.routine.items.length, 1);
  assert.deepEqual(trimmed.routine.equipmentIds, []);

  // Limpieza
  deleteRoutine(created.routine.id);
});

test('El catálogo de casa incluye los ejercicios nuevos de core y cadera con su ilustración', () => {
  const newIds = [
    'ex_side_lunge_abductor_lift',
    'ex_russian_twist_bw',
    'ex_leg_raises',
    'ex_flutter_kicks',
    'ex_hip_raises',
    'ex_seated_in_out',
  ];
  const byId = new Map(DEFAULT_EXERCISES.map((ex) => [ex.id, ex]));
  const knownEquipment = new Set(DEFAULT_HOME_EQUIPMENT.map((eq) => eq.id));

  for (const id of newIds) {
    const ex = byId.get(id);
    assert.ok(ex, `Falta el ejercicio ${id} en el catálogo`);
    assert.equal(ex.imageUrl, `/exercises/${id}.jpg`);
    assert.ok(
      fs.existsSync(path.join(process.cwd(), 'public', 'exercises', `${id}.jpg`)),
      `Falta la ilustración pública de ${id}`
    );
    assert.ok(ex.defaultSets >= 2, `${id} debería programar al menos 2 series`);
    assert.ok(ex.restSeconds > 0 && ex.instructions.length > 30, `${id} sin descanso o instrucción útil`);
    for (const eq of ex.requiredEquipment) {
      assert.ok(knownEquipment.has(eq), `${id} pide material desconocido: ${eq}`);
    }
  }

  // La zancada lateral + abductor es trabajo de pierna unilateral; el resto es core puro de esterilla.
  assert.equal(byId.get('ex_side_lunge_abductor_lift')!.muscleGroup, 'piernas');
  assert.equal(byId.get('ex_side_lunge_abductor_lift')!.pattern, 'unilateral');
  assert.deepEqual(byId.get('ex_side_lunge_abductor_lift')!.requiredEquipment, []);
  assert.ok(byId.get('ex_side_lunge_abductor_lift')!.sportBenefit.includes('mountain'));

  for (const id of newIds.filter((i) => i !== 'ex_side_lunge_abductor_lift')) {
    const ex = byId.get(id)!;
    assert.equal(ex.muscleGroup, 'core', `${ex.name} debe ser core`);
    assert.equal(ex.pattern, 'core', `${ex.name} debe usar el patrón core`);
    assert.deepEqual(ex.requiredEquipment, ['mat'], `${ex.name} solo necesita esterilla`);
    assert.ok(ex.sportBenefit.includes('general'));
  }

  // El russian twist pedido es la versión SIN peso; el existente con disco sigue intacto.
  assert.ok(!byId.get('ex_russian_twist_bw')!.name.toLowerCase().includes('disco'));
  assert.ok(byId.get('ex_plate_russian_twist')!.name.toLowerCase().includes('disco'));
});

test('Repetir entreno: precarga repeticiones y peso de la última sesión de esa misma rutina', async () => {
  const dbItem: RoutineExerciseItem = {
    exerciseId: 'ex_db_bench_press',
    exerciseName: 'Press en banco con mancuernas',
    muscleGroup: 'pecho',
    requiredEquipment: ['dumbbells'],
    sets: 4,
    reps: '10-12',
    restSeconds: 90,
    suggestedWeightKg: 20,
  };
  const bwItem: RoutineExerciseItem = {
    exerciseId: 'ex_pushup',
    exerciseName: 'Flexiones de pecho',
    muscleGroup: 'pecho',
    requiredEquipment: [],
    sets: 2,
    reps: '15',
    restSeconds: 60,
  };

  // --- 1) planSetRows: lo que se hizo la última vez manda; lo demás, valor de la rutina ---
  const rows = planSetRows(dbItem, {
    sets: [
      { reps: 10, weightKg: 20 },
      { reps: 12, weightKg: 20 },
      { reps: 8, weightKg: 22.5 },
    ],
  });
  assert.equal(rows.sets.length, 4, 'la rutina pide 4 series aunque anoche se hicieran 3');
  assert.deepEqual(rows.reps, ['10', '12', '8', '10'], 'la 4ª serie vuelve al objetivo de la rutina');
  assert.deepEqual(rows.weights, ['20', '20', '22.5', '20']);
  assert.equal(rows.prefilledSets, 3);
  assert.ok(rows.sets.every((s) => s.completed === false), 'nada empieza marcado como hecho');

  // Sin sesión anterior todo es el valor por defecto de la rutina
  const noPrev = planSetRows(dbItem, null);
  assert.deepEqual(noPrev.weights, ['20', '20', '20', '20']);
  assert.deepEqual(noPrev.reps, ['10', '10', '10', '10']);
  assert.equal(noPrev.prefilledSets, 0);

  // Peso corporal (0 kg) deja el input vacío en lugar de escribir un 0
  const bodyweight = planSetRows(bwItem, {
    sets: [
      { reps: 15, weightKg: 0 },
      { reps: 12, weightKg: 0 },
    ],
  });
  assert.deepEqual(bodyweight.weights, ['', '']);
  assert.deepEqual(bodyweight.reps, ['15', '12']);

  // Series por tiempo: se recupera la duración anotada
  const timedItem: RoutineExerciseItem = { ...bwItem, reps: '45 seg' };
  const timed = planSetRows(timedItem, { sets: [{ reps: 1, weightKg: 0, durationSec: 60 }] });
  assert.equal(timed.sets[0].durationSec, 60);
  assert.equal(timed.sets[1].durationSec, 45, 'la segunda serie sin dato previo usa el objetivo');
  assert.deepEqual(timed.reps, ['60', '45']);

  // Si aquella vez se hicieron más series que las que pide la rutina, no se inventan filas
  const extra = planSetRows(dbItem, {
    sets: Array.from({ length: 6 }, (_, i) => ({ reps: 10, weightKg: 20 + i })),
  });
  assert.equal(extra.sets.length, 4);
  assert.deepEqual(extra.weights, ['20', '21', '22', '23']);

  assert.equal(
    countPrefilledExercises([dbItem, bwItem], { ex_db_bench_press: { sets: [{ reps: 10, weightKg: 20 }] } }),
    1
  );
  assert.equal(countPrefilledExercises([dbItem, bwItem], {}), 0);

  // --- 2) API: la última sesión de la rutina manda y no se mezcla con otras rutinas ---
  const mkItems = (extraNote?: string): RoutineExerciseItem[] => [
    { ...dbItem, ...(extraNote ? { notes: extraNote } : {}) },
    bwItem,
  ];
  const { routine: rtA } = (await (
    await postRoutinesRoute(
      new NextRequest('http://localhost:3000/api/routines', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Rutina A repetir', items: mkItems() }),
      })
    )
  ).json()) as { routine: { id: string; name: string } };
  const { routine: rtB } = (await (
    await postRoutinesRoute(
      new NextRequest('http://localhost:3000/api/routines', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Rutina B repetir', items: mkItems() }),
      })
    )
  ).json()) as { routine: { id: string; name: string } };

  const completeWith = (routineId: string, benchWeight: number, doPushups: boolean) =>
    postCompleteRoutineRoute(
      new NextRequest('http://localhost:3000/api/routines/complete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          routineId,
          title: 'Sesión de prueba de precarga',
          durationSec: 2400,
          rpe: 7,
          strengthLogs: [
            {
              exerciseId: 'ex_db_bench_press',
              exerciseName: dbItem.exerciseName,
              equipmentUsed: ['dumbbells'],
              sets: [
                { reps: 10, weightKg: benchWeight, completed: true },
                { reps: 8, weightKg: benchWeight + 2.5, completed: true },
              ],
            },
            ...(doPushups
              ? [
                  {
                    exerciseId: 'ex_pushup',
                    exerciseName: bwItem.exerciseName,
                    equipmentUsed: [],
                    sets: [{ reps: 20, weightKg: 0, completed: true }],
                  },
                ]
              : [
                  {
                    exerciseId: 'ex_pushup',
                    exerciseName: bwItem.exerciseName,
                    equipmentUsed: [],
                    sets: [{ reps: 15, weightKg: 0, completed: false }],
                  },
                ]),
          ],
        }),
      })
    );

  // Sesión antigua de la rutina A: las flexiones NO se marcaron como hechas
  const actA1 = (await (await completeWith(rtA.id, 20, false)).json()) as {
    activity: { id: string; routineId?: string | null };
  };
  assert.equal(actA1.activity.routineId, rtA.id, 'la sesión queda vinculada a su rutina');

  const lastA = (await (
    await getRoutineLastSessionRoute(
      new NextRequest(`http://localhost:3000/api/routines/last-session?routineId=${rtA.id}`)
    )
  ).json()) as {
    prefill: {
      activityId: string;
      logs: Record<string, { perDumbbell?: boolean; sets: Array<{ reps: number; weightKg: number }> }>;
    } | null;
  };
  assert.ok(lastA.prefill);
  assert.equal(lastA.prefill!.activityId, actA1.activity.id);
  assert.deepEqual(
    lastA.prefill!.logs.ex_db_bench_press?.sets.map((x) => x.weightKg),
    [20, 22.5]
  );
  assert.equal(lastA.prefill!.logs.ex_db_bench_press?.perDumbbell, true, 'el ×2 se arrastra a la precarga');
  assert.equal(lastA.prefill!.logs.ex_pushup, undefined, 'lo no hecho aquella vez no se precarga');

  // Una sesión de otra rutina no contamina la precarga de A
  await completeWith(rtB.id, 30, true);
  const lastA2 = (await (
    await getRoutineLastSessionRoute(
      new NextRequest(`http://localhost:3000/api/routines/last-session?routineId=${rtA.id}`)
    )
  ).json()) as { prefill: { logs: Record<string, { sets: Array<{ weightKg: number }> }> } };
  assert.deepEqual(
    lastA2.prefill.logs.ex_db_bench_press.sets.map((x) => x.weightKg),
    [20, 22.5],
    'deben ser los valores de A, no los de B'
  );

  // La sesión más reciente de la misma rutina es la que gana
  const actA2 = (await (await completeWith(rtA.id, 25, true)).json()) as { activity: { id: string } };
  getDb()
    .prepare('UPDATE activities SET started_at = ? WHERE id = ?')
    .run(new Date(Date.now() + 3600_000).toISOString(), actA2.activity.id);
  const lastA3 = (await (
    await getRoutineLastSessionRoute(
      new NextRequest(`http://localhost:3000/api/routines/last-session?routineId=${rtA.id}`)
    )
  ).json()) as { prefill: { activityId: string; logs: Record<string, { sets: Array<{ weightKg: number }> }> } };
  assert.equal(lastA3.prefill.activityId, actA2.activity.id);
  assert.deepEqual(lastA3.prefill.logs.ex_db_bench_press.sets.map((x) => x.weightKg), [25, 27.5]);
  assert.deepEqual(Object.keys(lastA3.prefill.logs).sort(), ['ex_db_bench_press', 'ex_pushup']);

  // --- 3) Respaldo por título para sesiones sin vincular (histórico) ---
  const legacyTitle = 'Plan heredado sin rutina';
  const legacy = (await (
    await postCompleteRoutineRoute(
      new NextRequest('http://localhost:3000/api/routines/complete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          title: legacyTitle,
          durationSec: 1800,
          rpe: 6,
          strengthLogs: [
            {
              exerciseId: 'ex_pushup',
              exerciseName: bwItem.exerciseName,
              equipmentUsed: [],
              sets: [{ reps: 18, weightKg: 0, completed: true }],
            },
          ],
        }),
      })
    )
  ).json()) as { activity: { id: string } };
  getDb().prepare('UPDATE activities SET routine_id = NULL WHERE id = ?').run(legacy.activity.id);

  const byTitle = (await (
    await getRoutineLastSessionRoute(
      new NextRequest(
        `http://localhost:3000/api/routines/last-session?title=${encodeURIComponent(legacyTitle)}`
      )
    )
  ).json()) as { prefill: { activityId: string } };
  assert.equal(byTitle.prefill.activityId, legacy.activity.id, 'el respaldo por título encuentra la sesión antigua');

  // Una rutina sin sesiones no devuelve precarga
  const { routine: rtC } = (await (
    await postRoutinesRoute(
      new NextRequest('http://localhost:3000/api/routines', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Rutina virgin', items: mkItems('sin historial') }),
      })
    )
  ).json()) as { routine: { id: string; name: string } };
  const empty = (await (
    await getRoutineLastSessionRoute(
      new NextRequest(
        `http://localhost:3000/api/routines/last-session?routineId=${rtC.id}&title=${encodeURIComponent(rtC.name)}`
      )
    )
  ).json()) as { prefill: unknown };
  assert.equal(empty.prefill, null);

  // Falta de parámetros -> 400
  const bad = await getRoutineLastSessionRoute(new NextRequest('http://localhost:3000/api/routines/last-session'));
  assert.equal(bad.status, 400);

  // Limpieza
  for (const id of [actA1.activity.id, actA2.activity.id, legacy.activity.id]) deleteActivity(id);
  const bActs = getDb()
    .prepare('SELECT id FROM activities WHERE title = ?')
    .all('Sesión de prueba de precarga') as Array<{ id: string }>;
  for (const row of bActs) deleteActivity(row.id);
  deleteRoutine(rtA.id);
  deleteRoutine(rtB.id);
  deleteRoutine(rtC.id);
});

test('El cronómetro de la sesión mide tiempo real y no ticks de intervalo', () => {
  const T0 = 1_780_000_000_000;
  const at = (sec: number) => T0 + sec * 1000;
  const mkStorage = () => {
    const map = new Map<string, string>();
    return {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
      map,
    };
  };

  // 1) Una hora con la pantalla apagada: el navegador apenas dispara timers,
  //    pero la duración se deriva del reloj del sistema, no de cuántas veces
  //    se haya ejecutado el intervalo (el bug que acortaba las sesiones).
  const clock = createSessionClock(at(0));
  assert.equal(elapsedSessionSec(clock, at(0)), 0);
  assert.equal(elapsedSessionSec(clock, at(3600)), 3600);

  // 1b) El caso denunciado: una hora larga de entreno con el móvil en el bolsillo.
  //     Con el antiguo contador, el navegador estrangulado sólo había sumado 4 ticks
  //     y la sesión se guardaba como 4 min (5 min por el suelo de Math.max(300, ...)).
  let throttledTicks = 0;
  for (let i = 0; i < 4; i++) throttledTicks += 1;
  assert.equal(throttledTicks, 4, 'así de pocas veces llega a ticar el intervalo en segundo plano');
  assert.equal(elapsedSessionSec(clock, at(3900)), 3900);
  assert.equal(resolveSessionDurationSec({ reportedSec: elapsedSessionSec(clock, at(3900)) }), 3900);

  // 2) La pausa manual sí se descuenta
  const paused = pauseSessionClock(clock, at(600));
  assert.equal(isSessionClockPaused(paused), true);
  assert.equal(elapsedSessionSec(paused, at(1200)), 600, 'los 10 min en pausa no cuentan');
  const resumed = resumeSessionClock(paused, at(1200));
  assert.equal(isSessionClockPaused(resumed), false);
  assert.equal(elapsedSessionSec(resumed, at(1500)), 900);
  assert.equal(elapsedSessionSec(pauseSessionClock(resumed, at(1500)), at(1500)), 900, 'pausar dos veces no resta de más');

  // 3) La sesión sobrevive a un cierre/recarga de la pestaña
  const storage = mkStorage();
  const key = sessionClockStorageKey('routine_push_a_day1');
  const running = { ...clock, savedAtMs: at(1200) }; // 20 min hechos y guardados
  writeSessionClock(storage, key, running, at(1200));
  const backSoon = readSessionClock(storage, key, at(1500)); // vuelve a los 5 min
  assert.ok(backSoon);
  assert.equal(elapsedSessionSec(backSoon!, at(1500)), 1500, 'un refresco rápido no pierde tiempo');
  assert.equal(backSoon!.awayDeductedMs, 0);

  // 4) Media hora con la app cerrada: sólo cuenta la tolerancia
  const backLong = readSessionClock(storage, key, at(3000));
  assert.ok(backLong);
  assert.equal(backLong!.awayDeductedMs, (1800 - OFFAPP_GRACE_SEC) * 1000);
  assert.equal(elapsedSessionSec(backLong!, at(3000)), 1200 + OFFAPP_GRACE_SEC);
  const undo = keepAwayTime(backLong!, at(3000));
  assert.equal(elapsedSessionSec(undo, at(3000)), 3000, '«Contar igualmente» recupera el tiempo descontado');
  assert.equal(keepAwayTime(undo, at(3000)).awayDeductedMs, 0);

  // 5) Si se cerró en pausa, se sigue en pausa
  const pausedKey = sessionClockStorageKey('routine_pausada');
  writeSessionClock(storage, pausedKey, pauseSessionClock(clock, at(600)), at(600));
  const backPaused = readSessionClock(storage, pausedKey, at(3000));
  assert.ok(backPaused && isSessionClockPaused(backPaused));
  assert.equal(elapsedSessionSec(backPaused!, at(3000)), 600);
  assert.equal(adoptResumedClock(backPaused!, at(3000)).awayDeductedMs, 0);

  // 6) Datos corruptos, futuros o demasiado viejos no se recuperan
  assert.equal(parseSessionClock('esto-no-es-json', at(0)), null);
  assert.equal(parseSessionClock(null, at(0)), null);
  assert.equal(parseSessionClock(JSON.stringify({ startedAtMs: at(100) }), at(0)), null, 'un ancla del futuro se ignora');
  const staleKey = sessionClockStorageKey('routine_vieja');
  storage.setItem(
    staleKey,
    serializeSessionClock({ ...clock, savedAtMs: at(0) - 7 * 3600 * 1000, startedAtMs: at(0) - 7 * 3600 * 1000 }, at(0) - 7 * 3600 * 1000)
  );
  assert.equal(readSessionClock(storage, staleKey, at(0)), null, 'una sesión de hace un día no se retoma');
  assert.equal(readSessionClock(null, key, at(1500)), null, 'sin localStorage no hay error');
  clearSessionClock(storage, key);
  assert.equal(readSessionClock(storage, key, at(1500)), null);

  // 7) La duración final: lo medido manda, sin mínimos ni rellenos inventados
  assert.equal(resolveSessionDurationSec({ reportedSec: 3900 }), 3900, '65 min reales se guardan como 65 min');
  assert.equal(resolveSessionDurationSec({ reportedSec: 25 }), 60, 'el suelo es 1 min, no 5');
  assert.equal(resolveSessionDurationSec({}), 60, 'sin medición no se rellena con 30 min');
  assert.equal(resolveSessionDurationSec({ reportedSec: NaN }), 60);
  assert.equal(resolveSessionDurationSec({ reportedSec: 0, timedSetSec: 2700 }), 2700, 'red de seguridad: series temporizadas');
  assert.equal(resolveSessionDurationSec({ reportedSec: 40000 }), MAX_TRACKED_SESSION_SEC, 'techo de 8 h');
  assert.equal(
    sumTimedSetSec([
      { sets: [{ completed: true, durationSec: 45 }, { completed: false, durationSec: 45 }] },
      { sets: [{ completed: true, durationSec: 60 }, { completed: true }] },
    ]),
    105
  );
  assert.equal(sumTimedSetSec(undefined), 0);

  // 8) Regresión: el reproductor ya no cuenta ticks ni fabrica duraciones al guardar
  const playerSrc = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'WorkoutPlayer.tsx'), 'utf8');
  assert.doesNotMatch(playerSrc, /setElapsedSec\(\s*\(prev\)\s*=>\s*prev \+ 1\s*\)/);
  assert.doesNotMatch(playerSrc, /durationSec:\s*Math\.max\(300,/);
  assert.match(playerSrc, /readSessionClock|elapsedSessionSec/, 'el reproductor usa el ancla de tiempo real');
});

test('La sesión de fuerza guarda la duración medida y su hora de inicio real', async () => {
  const T0 = Date.now();
  const startedAtMs = T0 - 3900 * 1000; // sesión de 65 min empezada hace una hora y pico
  const res = await postCompleteRoutineRoute(
    new NextRequest('http://localhost:3000/api/routines/complete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Sesión larga contada a mano',
        durationSec: 3900,
        startedAtMs,
        rpe: 6,
        strengthLogs: [
          {
            exerciseId: 'ex_plank',
            exerciseName: 'Plancha',
            equipmentUsed: [],
            sets: [
              { reps: 1, weightKg: 0, completed: true, durationSec: 60 },
              { reps: 1, weightKg: 0, completed: true, durationSec: 60 },
            ],
          },
        ],
      }),
    })
  );
  assert.equal(res.status, 201);
  const { activity } = (await res.json()) as {
    activity: { durationSec: number; movingTimeSec: number; startedAt: string; calories: number; tss: number };
  };
  assert.equal(activity.durationSec, 3900, 'se respeta el tiempo real medido');
  assert.equal(activity.movingTimeSec, 3900);
  assert.equal(Math.abs(Date.parse(activity.startedAt) - startedAtMs) < 2000, true, 'la sesión empieza al abrir el reproductor');
  assert.equal(activity.calories, Math.round(65 * 6.8));

  // Sin medición (duración ausente) ya no se rellena con 30 minutos: manda el trabajo temporizado
  const noClock = await postCompleteRoutineRoute(
    new NextRequest('http://localhost:3000/api/routines/complete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Sesión sin cronómetro',
        rpe: 6,
        strengthLogs: [
          {
            exerciseId: 'ex_plank',
            exerciseName: 'Plancha',
            equipmentUsed: [],
            sets: [{ reps: 1, weightKg: 0, completed: true, durationSec: 90 }],
          },
        ],
      }),
    })
  );
  const noClockBody = (await noClock.json()) as { activity: { durationSec: number } };
  assert.equal(noClockBody.activity.durationSec, 90);

  // Un ancla absurda (futura o de hace un día) no se cuela en el historial
  const bogus = await postCompleteRoutineRoute(
    new NextRequest('http://localhost:3000/api/routines/complete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Sesión con ancla inválida',
        durationSec: 120,
        startedAtMs: Date.now() + 3600 * 1000,
        rpe: 6,
        strengthLogs: [],
      }),
    })
  );
  const bogusBody = (await bogus.json()) as { activity: { startedAt: string; durationSec: number } };
  assert.ok(Date.parse(bogusBody.activity.startedAt) <= Date.now() + 2000);
  assert.equal(bogusBody.activity.durationSec, 120);
});

test('La duración de una sesión guardada se puede corregir (y arrastra TSS, calorías y tiempo en movimiento)', async () => {
  const created = await postCompleteRoutineRoute(
    new NextRequest('http://localhost:3000/api/routines/complete', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Sesión contada de menos',
        durationSec: 1500,
        rpe: 7,
        strengthLogs: [
          {
            exerciseId: 'ex_db_bench_press',
            exerciseName: 'Press en banco con mancuernas',
            equipmentUsed: ['dumbbells'],
            sets: [
              { reps: 10, weightKg: 20, completed: true },
              { reps: 10, weightKg: 20, completed: true },
            ],
          },
        ],
      }),
    })
  );
  const { activity } = (await created.json()) as {
    activity: { id: string; durationSec: number; movingTimeSec: number; calories: number; tss: number };
  };
  assert.equal(activity.durationSec, 1500);
  const tssBefore = activity.tss;
  assert.ok(tssBefore > 0);

  const patchDur = (payload: Record<string, unknown>) =>
    patchActivityRoute(
      new NextRequest(`http://localhost:3000/api/activities/${activity.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      }),
      { params: Promise.resolve({ id: activity.id }) }
    );

  // El usuario corrige 25 min -> 65 min desde el editor de la sesión
  const fixedRes = await patchDur({ durationSec: 3900 });
  assert.equal(fixedRes.status, 200);
  const fixed = (await fixedRes.json()) as { activity: typeof activity };
  assert.equal(fixed.activity.durationSec, 3900);
  assert.equal(fixed.activity.movingTimeSec, 3900, 'en las sesiones de Bilifit el tiempo en movimiento va a la par');
  assert.equal(fixed.activity.calories, Math.round(65 * 6.8));
  assert.ok(fixed.activity.tss > tssBefore, 'la carga física (TSS) se recalcula con los minutos reales');

  // Un PATCH sin duración no la toca; los valores imposibles se recortan o se ignoran
  const renamed = (await (await patchDur({ title: 'Sesión corregida' })).json()) as { activity: typeof activity };
  assert.equal(renamed.activity.durationSec, 3900);
  const junk = (await (await patchDur({ durationSec: 'no-numero' })).json()) as { activity: typeof activity };
  assert.equal(junk.activity.durationSec, 3900);
  const huge = (await (await patchDur({ durationSec: 999_999 })).json()) as { activity: typeof activity };
  assert.equal(huge.activity.durationSec, 7 * 24 * 3600);

  deleteActivity(activity.id);
});

test('Las fichas de ejercicio mantienen su fondo sólido al resaltarse (opacidad coherente)', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'src', 'components', 'RoutineItemEditor.tsx'), 'utf8');
  // El highlight de "añadido" debe superponerse al color de tarjeta, no reemplazarlo
  assert.doesNotMatch(src, /justAdded \? undefined : 'var\(--bg-card-elevated\)'/);
  assert.match(src, /background: justAdded\s*\?\s*'linear-gradient/);
  assert.doesNotMatch(src, /justAdded \? 'border-emerald-500\/60 bg-emerald-500\/10'/);
});

/** Trayectoria sintética: 2 km subiendo 100 m, en línea hacia el norte. */
function elevationTrackPoints(withEle = false): Array<import('../src/types').ActivityPoint> {
  return Array.from({ length: 21 }, (_, i) => ({
    t: i * 60,
    lat: 43.36 + i * 0.0009,
    lon: -5.85,
    dist: i * 100,
    hr: 132 + (i % 10),
    speed: 1.67,
    ...(withEle ? { ele: 235 + i * 5 } : {}),
  }));
}

/** `buildMapElevation` con aserción de no-nulo para las pruebas. */
function mapElevation(input: Parameters<typeof buildMapElevation>[0]) {
  const out = buildMapElevation(input);
  assert.ok(out, 'buildMapElevation debería devolver perfil');
  return out;
}

/** DEM sintético: 235 m en lat 43.36, +5 m cada 100 m de latitud. */
function fakeDemEle(lat: number): number {
  return 235 + (lat - 43.36) * 100000 * 0.05;
}

function makeDemFetchImpl(options: { noise?: number; fail?: boolean; status?: number } = {}) {
  const state = { calls: 0, urls: [] as string[] };
  const impl = async (input: RequestInfo | URL) => {
    state.calls++;
    const url = String(input);
    state.urls.push(url);
    if (options.fail) return new Response('servicio caído', { status: options.status ?? 503 });
    const q = new URL(url).searchParams;
    const lats = (q.get('latitude') ?? '').split(',').filter(Boolean).map(Number);
    const ele = lats.map((lat, i) => {
      const base = fakeDemEle(lat);
      const noise = options.noise ? (i % 2 === 0 ? options.noise : -options.noise) : 0;
      return Math.round((base + noise) * 10) / 10;
    });
    return new Response(JSON.stringify({ elevation: ele }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { impl: impl as unknown as typeof fetch, state };
}

test('Altitud desde el GPS: muestreo, interpolación y suavizado del modelo del terreno', async () => {
  const points = elevationTrackPoints(false);
  const distances = cumulativeDistances(points);
  assert.ok(Math.abs(distances[20] - 2000) < 60, `distancia total ~2 km, ${distances[20]}`);

  // --- Cuándo hace falta estimarla ---
  const need = assessElevationNeed({ sport: 'running', points, elevationGain: 0, elevationLoss: 0 });
  assert.equal(need.needed, true);
  assert.equal(need.reason, 'necesaria');
  assert.equal(need.coverage, 0);

  assert.equal(
    assessElevationNeed({ sport: 'running', points: elevationTrackPoints(true), elevationGain: 100, elevationLoss: 100 }).reason,
    'altimetro',
    'un reloj con barómetro no se toca'
  );
  assert.equal(assessElevationNeed({ sport: 'mywhoosh', points, elevationGain: 0, elevationLoss: 0 }).reason, 'interior');
  assert.equal(assessElevationNeed({ sport: 'strength', points, elevationGain: 0, elevationLoss: 0 }).reason, 'interior');
  assert.equal(assessElevationNeed({ sport: 'trail', points: [points[0]], elevationGain: 0, elevationLoss: 0 }).reason, 'sin_gps');
  const tiny = Array.from({ length: 4 }, (_, i) => ({ t: i * 30, lat: 43.36 + i * 0.00002, lon: -5.85 }));
  assert.equal(
    assessElevationNeed({ sport: 'running', points: tiny, elevationGain: 0, elevationLoss: 0 }).reason,
    'corta',
    'una salida de 20 m no merece petición al servicio de elevaciones'
  );
  assert.ok(MIN_SAMPLE_SPACING_M === 100);

  // --- Muestreo espaciado por distancia ---
  const samples = pickElevationSamples(points, { maxSamples: 80, minSpacingM: 100 });
  assert.ok(samples.length >= 10, `ocho muestras como mínimo, ${samples.length}`);
  assert.ok(samples.length <= 80);
  assert.equal(samples[0].index, 0);
  assert.ok(samples.every((x, i, arr) => i === 0 || x.distanceM > arr[i - 1].distanceM), 'ordenadas por distancia');
  assert.ok(
    samples.every((x, i, arr) => i === 0 || x.distanceM - arr[i - 1].distanceM >= 1),
    'sin muestras repetidas'
  );

  // --- Interpolación + perfil ---
  const built = mapElevation({ points, samples, sampleEle: samples.map((x) => fakeDemEle(x.lat)) });
  assert.equal(built.points.length, points.length);
  assert.ok(built.points.every((p) => typeof p.ele === 'number' && Number.isFinite(p.ele)), 'todos los puntos con altitud');
  assert.ok(Math.abs(built.minEle - 235) <= 2, `cota mínima ${built.minEle}`);
  assert.ok(Math.abs(built.maxEle - 325) <= 2, `cota máxima ${built.maxEle}`);
  assert.ok(built.gain >= 84 && built.gain <= 96, `~90 m de subida real, obtenido ${built.gain}`);
  assert.ok(built.loss <= 8, `subida continua casi sin pérdida, ${built.loss}`);
  assert.equal(built.biasM, 0);

  // Una salida llana sigue recibiendo su perfil (cotas) aunque el desnivel sea 0
  const flatBuilt = mapElevation({ points, samples, sampleEle: samples.map(() => 300) });
  assert.equal(flatBuilt.gain, 0);
  assert.equal(flatBuilt.maxEle, 300);

  // --- El suavizado amortigua el ruido/escalón del DEM ---
  const zigzag = mapElevation({ points, samples, sampleEle: samples.map((x) => fakeDemEle(x.lat)), smoothWindowM: 0 });
  const jagged = samples.map((x, i) => fakeDemEle(x.lat) + (i % 2 === 0 ? 12 : -12));
  const rawZig = mapElevation({ points, samples, sampleEle: jagged, smoothWindowM: 0, hysteresisM: DEM_HYSTERESIS_M });
  const smoothZig = mapElevation({ points, samples, sampleEle: jagged, smoothWindowM: 600 });
  assert.ok(rawZig.gain > smoothZig.gain, `sin suavizar inflatea (${rawZig.gain}) frente a suavizado (${smoothZig.gain})`);
  assert.ok(smoothZig.gain > 0 && smoothZig.gain <= rawZig.gain, `el perfil suavizado sigue contando la subida: ${smoothZig.gain}`);
  assert.ok(zigzag.gain >= 84, `sin ruido el resultado es la subida real: ${zigzag.gain}`);

  // medias móviles sobre distancia: perfil constante -> constante
  const d = cumulativeDistances(points);
  const smoothed = smoothElevationSeries(points.map((_, i) => (i % 2 === 0 ? 10 : 30)), d, 400);
  assert.ok(Math.max(...smoothed) - Math.min(...smoothed) < 8, 'la media móvil aplana el diente de sierra');

  // interpolación lineal entre anclas
  const interp = interpolateElevation(points, [
    { index: 0, distanceM: 0, ele: 100 },
    { index: 20, distanceM: distances[20], ele: 200 },
  ]);
  assert.equal(interp[0], 100);
  assert.ok(Math.abs(interp[10] - 150) < 12, `mitad de recorrido ~150 m, ${interp[10]}`);

  // --- Sesgo: encaja el mapa con la altitud parcial del reloj ---
  const partial = elevationTrackPoints(false).map((p, i) =>
    i < 4 ? { ...p, ele: fakeDemEle(p.lat as number) + 40 } : p
  ) as typeof points;
  const biased = mapElevation({ points: partial, samples, sampleEle: samples.map((x) => fakeDemEle(x.lat)) });
  assert.ok(Math.abs(biased.biasM - 40) <= 3, `sesgo ~40 m, ${biased.biasM}`);
  const mid = biased.points[12];
  assert.ok(Math.abs((mid.ele as number) - (fakeDemEle(mid.lat as number) + 40)) <= 8, `hueco relleno con el sesgo: ${mid.ele}`);
  assert.equal(biased.points[0].ele, partial[0].ele, 'lo que midió el reloj se respeta');

  // --- Clave de caché y cliente del proveedor ---
  assert.equal(elevationCacheKey(43.36001234, -5.85), '43.3600,-5.8500');

  const ok = makeDemFetchImpl();
  const values = await fetchElevations(
    [
      [43.36, -5.85],
      [43.3609, -5.85],
    ],
    { fetchImpl: ok.impl, url: 'https://dem.test/v1/elevation' }
  );
  assert.equal(values.length, 2);
  assert.ok(Math.abs((values[1] as number) - fakeDemEle(43.3609)) < 0.2);
  assert.ok(ok.state.urls[0].includes('latitude=43.3600,43.3609'), ok.state.urls[0]);
  assert.ok(ok.state.urls[0].includes('longitude=-5.8500,-5.8500'));

  // lotes de 100 en 100
  const chunked = makeDemFetchImpl();
  const many = await fetchElevations(Array.from({ length: 250 }, (_, i) => [43.36 + i * 0.0001, -5.85] as [number, number]), {
    fetchImpl: chunked.impl,
    url: 'https://dem.test/v1/elevation',
  });
  assert.equal(many.length, 250);
  assert.equal(chunked.state.calls, 3, '250 coordenadas = 3 peticiones');

  // fallo del servicio: reintenta y propaga el error
  const down = makeDemFetchImpl({ fail: true });
  await assert.rejects(() =>
    fetchElevations(
      [
        [43.36, -5.85],
        [43.37, -5.85],
      ],
      { fetchImpl: down.impl, url: 'https://dem.test/v1/elevation', retries: 1, chunkDelayMs: 0 }
    )
  );
  assert.equal(down.state.calls, 2, 'un intento y un reintento');
});

test('El backfill de altitud rellena una salida sin barómetro, cachea y no pisa datos reales', async () => {
  const id = 'act_elev_gps_1';
  deleteActivity(id);
  createActivity({
    id,
    externalId: 'huawei_no_altimetro_test',
    source: 'huawei',
    sport: 'running',
    subSport: 'Correr',
    title: 'Salida sin altímetro',
    description: null,
    startedAt: new Date().toISOString(),
    durationSec: 1200,
    movingTimeSec: 1200,
    distanceMeters: 2000,
    elevationGain: 0,
    elevationLoss: 0,
    avgSpeedMs: 1.67,
    maxSpeedMs: 2,
    avgHr: 140,
    maxHr: 150,
    avgWatts: null,
    normalizedPower: null,
    maxWatts: null,
    avgCadence: null,
    calories: 120,
    tss: 0,
    rpe: null,
    gearId: null,
    worldName: null,
    polyline: null,
    startLat: 43.36,
    startLon: -5.85,
    points: elevationTrackPoints(false),
    strengthLogs: [],
    totalVolumeKg: null,
    createdAt: new Date().toISOString(),
  } as never);

  // Es candidata del backfill masivo (sin desnivel y con GPS)
  assert.ok(listElevationCandidateIds(500).includes(id));

  const dem = makeDemFetchImpl();
  const first = await reloadActivityElevation(id, { fetchImpl: dem.impl, url: 'https://dem.test/v1/elevation' });
  assert.equal(first.result.status, 'updated', JSON.stringify(first.result));
  assert.ok((first.result.gain ?? 0) >= 85, `desnivel positivo estimado ~100 m, ${first.result.gain}`);
  assert.ok((first.result.fetched ?? 0) > 0);

  const after = getActivityById(id);
  assert.ok(after);
  assert.ok(after.points.length > 0 && after.points.every((p) => typeof p.ele === 'number'));
  assert.ok(after.elevationGain >= 85, `desnivel guardado ${after.elevationGain}`);
  assert.equal(after.extras?.elevationSource, 'map', 'queda marcado que viene del mapa');
  assert.ok(typeof after.extras?.maxEle === 'number' && after.extras.maxEle > 300, 'cota máxima en extras');
  assert.ok(
    (after.kmSplits ?? []).some((sp) => (sp.elevationGain ?? 0) > 20),
    'el desnivel por km se recalcula a partir del perfil'
  );
  // La pendiente por punto también (grade), y el TSS del running usa el desnivel
  assert.ok(after.points.some((p) => typeof p.grade === 'number' && (p.grade as number) > 0));
  assert.ok(after.tss > 0, 'el TSS se recalcula con el desnivel ya presente');

  // Con el perfil ya puesto no se rehace, y el motivo dice "ya estimado", no "tu reloj medía"
  const cached = await reloadActivityElevation(id, { fetchImpl: dem.impl, url: 'https://dem.test/v1/elevation' });
  assert.equal(cached.result.status, 'skipped');
  assert.equal(cached.result.reason, 'ya_estimada');
  // ...pero `refresh` sí lo recalcula desde el mapa (quitando la altitud que pusimos nosotros)
  const refreshed = await reloadActivityElevation(id, {
    fetchImpl: dem.impl,
    url: 'https://dem.test/v1/elevation',
    refresh: true,
  });
  assert.equal(refreshed.result.status, 'updated');
  assert.equal(refreshed.result.fetched, refreshed.result.samples, 'refresh se salta la caché');
  assert.equal(refreshed.activity?.elevationGain, after.elevationGain, 'el mismo DEM da el mismo desnivel');

  // Otra salida por el mismo sitio sale de la caché local: cero peticiones nuevas
  const sameRouteId = 'act_elev_gps_1b';
  deleteActivity(sameRouteId);
  createActivity({
    ...(getActivityById(id) as object),
    id: sameRouteId,
    externalId: 'huawei_no_altimetro_test_2',
    title: 'Mismo recorrido, otro día',
    elevationGain: 0,
    elevationLoss: 0,
    points: elevationTrackPoints(false),
    extras: null,
  } as never);
  const callsBefore = dem.state.calls;
  const reused = await reloadActivityElevation(sameRouteId, { fetchImpl: dem.impl, url: 'https://dem.test/v1/elevation' });
  assert.equal(reused.result.status, 'updated');
  assert.equal(dem.state.calls, callsBefore, 'las altitudes repetidas salen de elevation_cache');
  assert.equal(reused.result.fetched, 0);
  assert.ok((reused.result.fromCache ?? 0) > 0);
  assert.equal(getActivityById(id)?.elevationGain, after.elevationGain, 'la primera salida conserva su perfil');

  // Un reloj que sí medía altitud no se toca, aunque se pida a la fuerza
  const withBaroId = 'act_elev_gps_2';
  deleteActivity(withBaroId);
  createActivity({
    ...(getActivityById(id) as object),
    id: withBaroId,
    externalId: 'huawei_con_barometro_test',
    title: 'Salida con altímetro',
    elevationGain: 240,
    elevationLoss: 240,
    points: elevationTrackPoints(true),
    // sin marca de "estimado por mapa": este sí que es dato del reloj
    extras: null,
  } as never);
  const untouched = await reloadActivityElevation(withBaroId, {
    fetchImpl: makeDemFetchImpl().impl,
    url: 'https://dem.test/v1/elevation',
  });
  assert.equal(untouched.result.status, 'skipped');
  assert.equal(untouched.result.reason, 'altimetro');
  assert.equal(getActivityById(withBaroId)?.elevationGain, 240, 'el dato del reloj manda');

  // Proveedor apagado: no hay llamada ni error, sólo aviso
  process.env.BILIFIT_DEM_URL = 'none';
  const off = await backfillMissingElevation({ maxActivities: 10 });
  assert.equal(off.status, 'skipped');
  assert.equal(off.reason, 'proveedor_desactivado');
  assert.equal(off.candidates, 0);
  const offOne = await reloadActivityElevation(id, { url: undefined });
  assert.equal(offOne.result.status, 'skipped');
  assert.equal(offOne.result.reason, 'proveedor_desactivado');
  delete process.env.BILIFIT_DEM_URL;

  // El backfill masivo informa del estado sin romper nada si el servicio no responde
  const brokenId = 'act_elev_gps_3';
  deleteActivity(brokenId);
  createActivity({
    ...(getActivityById(id) as object),
    id: brokenId,
    externalId: 'huawei_no_altimetro_test_3',
    title: 'Salida con el servicio caído',
    elevationGain: 0,
    elevationLoss: 0,
    // Coordenadas distintas a las de arriba: si fueran las mismas, la altitud saldría
    // entera de la caché local y la actividad se actualizaría sin tocar la red.
    points: elevationTrackPoints(false).map((p) => ({ ...p, lat: (p.lat as number) + 0.5 })),
    extras: null,
  } as never);
  const broken = await backfillMissingElevation({
    maxActivities: 500,
    url: 'https://dem.test/v1/elevation',
    fetchImpl: makeDemFetchImpl({ fail: true }).impl,
  });
  assert.ok(broken.candidates >= 1, `debería haber candidatas: ${JSON.stringify(broken)}`);
  assert.ok(broken.failed >= 1, `el servicio caído se reporta como fallo: ${JSON.stringify(broken)}`);
  assert.equal(broken.status, 'error');
  assert.ok(
    (getActivityById(brokenId)?.points ?? []).every((p) => p.ele === undefined),
    'un fallo del servicio deja la actividad intacta'
  );
  assert.equal(getActivityById(id)?.elevationGain, after.elevationGain, 'un fallo del servicio no borra el perfil');

  // Cortacircuitos: con el servicio caído se rinde tras unos pocos fallos, no tras 40
  const cutoffIds = Array.from({ length: 6 }, (_, i) => `act_elev_cutoff_${i}`);
  cutoffIds.forEach((cutoffId, i) => {
    deleteActivity(cutoffId);
    createActivity({
      ...(getActivityById(id) as object),
      id: cutoffId,
      externalId: `huawei_no_altimetro_cutoff_${i}`,
      title: `Salida con el servicio caído ${i + 1}`,
      elevationGain: 0,
      elevationLoss: 0,
      points: elevationTrackPoints(false).map((p) => ({ ...p, lat: (p.lat as number) + 0.7 + i * 0.01 })),
      extras: null,
    } as never);
  });
  const cutoff = await backfillMissingElevation({
    maxActivities: 500,
    url: 'https://dem.test/v1/elevation',
    fetchImpl: makeDemFetchImpl({ fail: true }).impl,
  });
  assert.ok(cutoff.candidates >= 6, `hay ${cutoff.candidates} candidatas`);
  assert.ok(
    cutoff.failed <= ELEVATION_MAX_CONSECUTIVE_FAILURES,
    `se para en vez de intentar las ${cutoff.candidates}: ${JSON.stringify(cutoff)}`
  );
  assert.ok(cutoff.skipped > 0, 'las no intentadas se cuentan como omitidas');
  assert.ok(cutoff.error && /próxima recarga/.test(cutoff.error), 'avisa de que queda trabajo pendiente');
  cutoffIds.forEach((cutoffId) => deleteActivity(cutoffId));

  deleteActivity(id);
  deleteActivity(sameRouteId);
  deleteActivity(brokenId);
  deleteActivity(withBaroId);
});

test('Altitud por mapa: con altitud del reloj no se toca nada, ni por el backfill', async () => {
  const id = 'act_elev_protected';
  deleteActivity(id);

  // Barómetro presente en TODOS los puntos y desnivel registrado a 0: es una salida
  // llana, no una salida incompleta. Antes colaba por el atajo de `flat`; ahora la
  // regla es dura y no se gasta ni una llamada.
  createActivity({
    id,
    externalId: 'huawei_con_altimetro_ganacia_0',
    source: 'huawei',
    sport: 'running',
    subSport: 'Correr',
    title: 'Rodaje llano con altímetro',
    description: null,
    startedAt: new Date(Date.now() - 4 * 864e5).toISOString(),
    durationSec: 1200,
    movingTimeSec: 1200,
    distanceMeters: 2000,
    elevationGain: 0,
    elevationLoss: 0,
    avgSpeedMs: 1.67,
    maxSpeedMs: 2,
    avgHr: 140,
    maxHr: 150,
    avgWatts: null,
    normalizedPower: null,
    maxWatts: null,
    avgCadence: null,
    calories: 120,
    tss: 0,
    rpe: null,
    gearId: null,
    worldName: null,
    polyline: null,
    startLat: 43.36,
    startLon: -5.85,
    points: elevationTrackPoints(true),
    strengthLogs: [],
    totalVolumeKg: null,
    extras: null,
    createdAt: new Date().toISOString(),
  } as never);

  assert.deepEqual(deviceElevationStats(elevationTrackPoints(true)), { gps: 21, withEle: 21, usableEle: 21 });
  const need = assessElevationNeed({
    sport: 'running',
    points: elevationTrackPoints(true),
    elevationGain: 0,
    elevationLoss: 0,
  });
  assert.equal(need.needed, false, 'altitud real del reloj => no se reconstruye');
  assert.equal(need.reason, 'altimetro');

  // Ni aparece en la lista de candidatas del backfill
  assert.ok(!listElevationCandidateIds(500).includes(id), 'la consulta SQL ya la descarta');

  const dem = makeDemFetchImpl();
  const callsBefore = dem.state.calls;
  const res = await reloadActivityElevation(id, { fetchImpl: dem.impl, url: 'https://dem.test/v1/elevation' });
  assert.equal(res.result.status, 'skipped');
  assert.equal(res.result.reason, 'altimetro');
  assert.equal(dem.state.calls, callsBefore, 'no se consulta el DEM en absoluto');
  const stillIntact = getActivityById(id);
  assert.equal(stillIntact?.elevationGain, 0, 'el desnivel del reloj sigue siendo 0');
  assert.deepEqual(
    (stillIntact?.points ?? []).map((pt) => pt.ele),
    elevationTrackPoints(true).map((pt) => pt.ele),
    'las cotas del reloj, intactas'
  );
  assert.equal(stillIntact?.extras?.elevationSource ?? null, null, 'no se marca como perfil del mapa');

  // Caso hermano: sin una sola altitud en los puntos, pero con el desnivel ya puesto en
  // el resumen del archivo (barómetro que no llegó a la traza, o cálculo del servicio).
  // Tampoco se reescribe: ese número no es nuestro.
  const summaryId = 'act_elev_summary_only';
  deleteActivity(summaryId);
  createActivity({
    ...(getActivityById(id) as object),
    id: summaryId,
    externalId: 'huawei_resumen_con_desnivel',
    title: 'Sólo desnivel en el resumen',
    elevationGain: 240,
    elevationLoss: 180,
    points: elevationTrackPoints(false),
    extras: null,
  } as never);
  assert.equal(
    assessElevationNeed({ sport: 'running', points: elevationTrackPoints(false), elevationGain: 240, elevationLoss: 180 }).reason,
    'desnivel',
    'desnivel en el resumen => no se estiman las cotas por encima'
  );
  const summaryRes = await reloadActivityElevation(summaryId, { fetchImpl: dem.impl, url: 'https://dem.test/v1/elevation' });
  assert.equal(summaryRes.result.status, 'skipped');
  assert.equal(summaryRes.result.reason, 'desnivel');
  assert.equal(dem.state.calls, callsBefore, 'tampoco se pregunta al DEM');
  assert.equal(getActivityById(summaryId)?.elevationGain, 240, 'el desnivel del archivo se queda como estaba');
  assert.ok(!listElevationCandidateIds(500).includes(summaryId), 'y no entra en el backfill');

  deleteActivity(summaryId);
  deleteActivity(id);
});

test('Altitud a 0 y pasos: se arregla lo que no es un dato, y se estima lo que falta', async () => {
  const id = 'act_elev_zeros_and_steps';
  deleteActivity(id);
  const zeroElePoints = elevationTrackPoints(true).map((p) => ({ ...p, ele: 0, cad: 170 }));
  createActivity({
    id,
    externalId: 'huawei_altitude_zeros',
    source: 'huawei',
    sport: 'trail',
    subSport: 'Montaña',
    title: 'Salida con altitudes a cero',
    description: null,
    startedAt: new Date(Date.now() - 5 * 864e5).toISOString(),
    durationSec: 1200,
    movingTimeSec: 1200,
    distanceMeters: 2000,
    elevationGain: 0,
    elevationLoss: 0,
    avgSpeedMs: 1.67,
    maxSpeedMs: 2,
    avgHr: 140,
    maxHr: 150,
    avgWatts: null,
    normalizedPower: null,
    maxWatts: null,
    avgCadence: 170,
    calories: 120,
    tss: 0,
    rpe: null,
    gearId: null,
    worldName: null,
    polyline: null,
    startLat: 43.36,
    startLon: -5.85,
    points: zeroElePoints,
    strengthLogs: [],
    totalVolumeKg: null,
    extras: null,
    createdAt: new Date().toISOString(),
  } as never);

  // `ele: 0` en todo el track no es una medición, así que aquí sí se estima
  assert.deepEqual(deviceElevationStats(zeroElePoints), { gps: 21, withEle: 21, usableEle: 0 });
  const res = await reloadActivityElevation(id, {
    fetchImpl: makeDemFetchImpl().impl,
    url: 'https://dem.test/v1/elevation',
  });
  assert.equal(res.result.status, 'updated', `los ceros no se protegen: ${JSON.stringify(res.result)}`);
  assert.ok((res.result.gain ?? 0) > 40, `desnivel reconstruido, ${res.result.gain}`);
  const fixed = getActivityById(id);
  assert.ok((fixed?.points ?? []).every((pt) => typeof pt.ele === 'number' && pt.ele > 0), 'cada punto con su cota');

  // Pasos: integrar la cadencia cuando el archivo no trae el total
  const steps = estimateStepsFromTrack(zeroElePoints as never, 2000, null);
  assert.ok(steps, 'con cadencia en todos los puntos hay estimación');
  assert.equal(steps?.from, 'cadencia');
  // El fixture va a un punto por minuto: 20 intervalos de 60 s a 170 spm
  assert.ok(Math.abs((steps?.steps ?? 0) - (170 / 60) * 1200) <= 2, `20 min a 170 spm son ~3400 pasos, ${steps?.steps}`);

  // Sin cadencia, zancada; y si tampoco hay zancada, no se inventa
  const noCad = zeroElePoints.map(({ cad: _cad, ...rest }) => rest);
  const byStride = estimateStepsFromTrack(noCad as never, 1400, 1.15);
  assert.equal(byStride?.from, 'zancada');
  assert.equal(byStride?.steps, Math.round(1400 / 1.15));
  assert.equal(estimateStepsFromTrack(noCad as never, 1400, null), null, 'sin cadencia ni zancada, mejor ningún número');

  // computeSessionExtras lo escribe marcado como estimado
  const extras = computeSessionExtras(
    {
      sport: 'running',
      durationSec: 1200,
      movingTimeSec: 1200,
      distanceMeters: 2000,
      elevationGain: 0,
      avgSpeedMs: 1.67,
      avgHr: 140,
      avgWatts: null,
      normalizedPower: null,
      excludePausedTime: false,
      extras: {},
    } as never,
    zeroElePoints as never
  );
  assert.ok((extras.steps ?? 0) > 0, 'los pasos aparecen aunque el reloj no los mandara');
  assert.equal(extras.stepsEstimated, true);

  const rideExtras = computeSessionExtras(
    {
      sport: 'cycling',
      durationSec: 1200,
      movingTimeSec: 1200,
      distanceMeters: 2000,
      elevationGain: 0,
      avgSpeedMs: 1.67,
      avgHr: 140,
      avgWatts: null,
      normalizedPower: null,
      excludePausedTime: false,
      extras: {},
    } as never,
    zeroElePoints as never
  );
  assert.equal(rideExtras.steps ?? null, null, 'en bici no se cuentan pasos');

  // Y el dato que sí viene del archivo manda, con filtro de plausibilidad
  assert.equal(pickFitStepCount({ num_cycles: 8000 }, 'running', 5000), 8000, '1600 pasos/km es plausible');
  assert.equal(pickFitStepCount({ num_cycles: 4000 }, 'running', 5000), null, '800/km son zancadas a la mitad: mejor nada');
  assert.equal(pickFitStepCount({ total_strokes: 9000, stroke_type: 'swim' }, 'running', 5000), null, 'swim strokes no son pasos');
  assert.equal(pickFitStepCount({ num_steps: 9000 }, 'cycling', 5000), null, 'en bici no se cuentan pasos');

  deleteActivity(id);
});

test('Material: se reparte por deporte y franja sin pisar el resto del historial', async () => {
  const gearId = 'gear_test_zapatos_marzo';
  const otherGearId = 'gear_test_zapatos_otras';
  try { deleteActivity('act_gear_marzo_1'); } catch {}
  try { deleteActivity('act_gear_marzo_2'); } catch {}
  try { deleteActivity('act_gener_enero'); } catch {}
  try { deleteActivity('act_gear_trail'); } catch {}
  try { deleteActivity('act_gear_fuerza'); } catch {}
  try { deleteGear(gearId); } catch {}
  try { deleteGear(otherGearId); } catch {}

  const mk = (id: string, startedAt: string, sport: string, distanceMeters: number, gear: string | null = null) =>
    createActivity({
      id,
      externalId: null,
      source: 'manual',
      sport,
      subSport: null,
      title: `Sesión ${id}`,
      description: null,
      startedAt,
      durationSec: 3600,
      movingTimeSec: 3500,
      distanceMeters,
      elevationGain: 0,
      elevationLoss: 0,
      avgSpeedMs: 3,
      maxSpeedMs: 4,
      avgHr: 140,
      maxHr: 160,
      avgWatts: null,
      normalizedPower: null,
      maxWatts: null,
      avgCadence: null,
      calories: 300,
      tss: 40,
      rpe: null,
      gearId: gear,
      worldName: null,
      polyline: null,
      points: [],
      strengthLogs: [],
      totalVolumeKg: null,
      extras: null,
      createdAt: new Date().toISOString(),
    } as never);

  mk('act_gear_marzo_1', '2026-03-05T08:00:00.000Z', 'running', 10000);
  mk('act_gear_marzo_2', '2026-03-20T08:00:00.000Z', 'walking', 5000);
  mk('act_gener_enero', '2026-01-15T08:00:00.000Z', 'running', 12000);
  mk('act_gear_trail', '2026-03-12T08:00:00.000Z', 'trail', 18000);
  mk('act_gear_fuerza', '2026-03-08T08:00:00.000Z', 'strength', 0);

  createGear({
    id: gearId,
    name: 'Zapatillas de marzo',
    category: 'running_shoes',
    defaultForSport: 'running',
    initialKm: 100,
    maxKm: 500,
    active: true,
    notes: null,
  } as never);
  createGear({
    id: otherGearId,
    name: 'Zapatillas otras',
    category: 'running_shoes',
    defaultForSport: null,
    initialKm: 0,
    maxKm: 800,
    active: true,
    notes: null,
  } as never);

  // Ojo: createActivity asigna el material por defecto del deporte, así que se compara
  // contra lo que hubiera antes, no contra null.
  const gearBefore = getActivityById('act_gear_marzo_1')?.gearId ?? null;

  // Vista previa: cuenta, no escribe
  const preview = assignGearToActivities(gearId, {
    sports: ['running', 'walking'],
    from: '2026-03-01T00:00:00.000Z',
    to: '2026-03-31T23:59:59.999Z',
    dryRun: true,
  });
  assert.equal(preview.updated, 2, 'las dos de marzo (correr y andar)');
  assert.equal(preview.distanceMeters, 15000);
  assert.equal(preview.dryRun, true);
  assert.equal(getActivityById('act_gear_marzo_1')?.gearId ?? null, gearBefore, 'el dryRun no escribe');

  // Aplicar: sólo los deportes marcados y sólo la franja
  const applied = assignGearToActivities(gearId, {
    sports: ['running', 'walking'],
    from: '2026-03-01T00:00:00.000Z',
    to: '2026-03-31T23:59:59.999Z',
  });
  assert.equal(applied.updated, 2);
  assert.equal(getActivityById('act_gear_marzo_1')?.gearId, gearId);
  assert.equal(getActivityById('act_gear_marzo_2')?.gearId, gearId);
  assert.notEqual(getActivityById('act_gener_enero')?.gearId ?? null, gearId, 'fuera de la franja, intacta');
  assert.notEqual(getActivityById('act_gear_trail')?.gearId ?? null, gearId, 'otro deporte, intacto (sus zapatillas son otras)');
  assert.equal(getActivityById('act_gear_fuerza')?.gearId ?? null, null, 'fuerza no recibe material de carrera');

  // Kilometraje acumulado: se recalcula solo, por el JOIN de listGear
  const after = listGear().find((g) => g.id === gearId);
  assert.ok(after, 'el material sigue ahí');
  assert.equal(Math.round((after?.trackedKm ?? 0) * 10) / 10, 15, '15 km heredados de las dos sesiones');
  assert.equal(Math.round((100 + (after?.trackedKm ?? 0)) * 10) / 10, 115, 'más los 100 km iniciales');

  // Reaplicar sobre lo mismo no cuenta cambios
  const again = assignGearToActivities(gearId, {
    sports: ['running', 'walking'],
    from: '2026-03-01T00:00:00.000Z',
    to: '2026-03-31T23:59:59.999Z',
  });
  assert.equal(again.updated, 0, 'ya lo llevan esas dos');
  assert.equal(again.unchanged, 2);

  const marchScope: { sports: import('../src/types').SportType[]; from: string; to: string } = {
    sports: ['running', 'walking'],
    from: '2026-03-01T00:00:00.000Z',
    to: '2026-03-31T23:59:59.999Z',
  };

  // Quitar sólo de la franja, dejando intacto el resto
  const undone = assignGearToActivities(gearId, { ...marchScope, mode: 'unassign' });
  assert.equal(undone.updated, 2);
  assert.equal(undone.unchanged, 0, 'al quitar, ninguna estaba ya sin material en ese rango');
  assert.equal(getActivityById('act_gear_marzo_1')?.gearId ?? null, null, 'sus dos sesiones de marzo vuelven a no tener material');
  assert.notEqual(getActivityById('act_gener_enero')?.gearId ?? null, null, 'la de enero conserva el suyo');

  // `onlyWithoutGear` deja las que ya llevan otro material puesto a mano
  assignGearToActivities(otherGearId, { ...marchScope, sports: ['walking'] });
  assert.equal(getActivityById('act_gear_marzo_2')?.gearId, otherGearId, 'la de andar se quedó con las otras');
  const onlyEmpty = assignGearToActivities(gearId, { ...marchScope, onlyWithoutGear: true });
  assert.equal(onlyEmpty.updated, 1, 'sólo la que estaba sin material');
  assert.equal(getActivityById('act_gear_marzo_1')?.gearId, gearId);
  assert.equal(getActivityById('act_gear_marzo_2')?.gearId, otherGearId, 'y la otra, respetada');

  assert.throws(() => assignGearToActivities('gear_que_no_existe', { sports: ['running'] }), /no existe/);

  deleteActivity('act_gear_marzo_1');
  deleteActivity('act_gear_marzo_2');
  deleteActivity('act_gener_enero');
  deleteActivity('act_gear_trail');
  deleteActivity('act_gear_fuerza');
  deleteGear(gearId);
  deleteGear(otherGearId);
});

test('Material por rango: la API cuenta antes de aplicar y rechaza opciones raras', async () => {
  const gearId = 'gear_test_api_rango';
  const rideId = 'act_gear_api_ride';
  try { deleteActivity(rideId); } catch {}
  createActivity({
    id: rideId,
    externalId: null,
    source: 'manual',
    sport: 'cycling',
    subSport: null,
    title: 'Ruta de abril',
    description: null,
    startedAt: '2026-04-11T07:00:00.000Z',
    durationSec: 7200,
    movingTimeSec: 6800,
    distanceMeters: 60000,
    elevationGain: 400,
    elevationLoss: 400,
    avgSpeedMs: 8.3,
    maxSpeedMs: 12,
    avgHr: 132,
    maxHr: 158,
    avgWatts: 180,
    normalizedPower: 195,
    maxWatts: 400,
    avgCadence: 88,
    calories: 900,
    tss: 70,
    rpe: null,
    gearId: null,
    worldName: null,
    polyline: null,
    points: [],
    strengthLogs: [],
    totalVolumeKg: null,
    extras: null,
    createdAt: new Date().toISOString(),
  } as never);

  // El material se crea DESPUÉS de la actividad: si no, `createActivity` lo asigna solo
  // como por defecto del deporte y el test ya no contaría cambios reales.
  createGear({
    id: gearId,
    name: 'Bici de primavera',
    brand: null,
    category: 'road_bike',
    defaultForSport: 'cycling',
    initialKm: 10,
    maxKm: 12,
    active: true,
    notes: null,
  } as never);

  const { POST } = await import('../src/app/api/gear/[id]/assign/route');
  const call = (body: Record<string, unknown>) =>
    POST(
      {
        method: 'POST',
        headers: new Headers({ 'content-type': 'application/json', cookie: 'bilifit-account=raul' }),
        cookies: { get: () => ({ value: 'raul' }) },
        json: async () => body,
      } as never,
      { params: Promise.resolve({ id: gearId }) }
    );

  const gearBeforeApi = getActivityById(rideId)?.gearId ?? null;
  const dry = await call({ dryRun: true, from: '2026-04-01', to: '2026-04-30' });
  assert.equal(dry.status, 200);
  const dryJson = await dry.json();
  assert.equal(dryJson.result.updated, 1);
  assert.equal(dryJson.affectedKm, 60);
  // 10 km iniciales + 60 del rango, y el tope del material son 12 -> aviso de vida útil
  assert.equal(dryJson.projectedTotalKm, 70);
  assert.equal(dryJson.overMax, true);
  assert.equal(getActivityById(rideId)?.gearId ?? null, gearBeforeApi, 'la vista previa no escribe');

  const applied = await call({ from: '2026-04-01', to: '2026-04-30' });
  assert.equal(applied.status, 200);
  const appliedJson = await applied.json();
  assert.equal(appliedJson.result.updated, 1);
  assert.equal(appliedJson.item.trackedKm, 60, 'trackedKm viene recalculado en la respuesta');
  assert.equal(getActivityById(rideId)?.gearId, gearId);

  // Franja que no coincide con nada
  const none = await call({ from: '2026-05-01', to: '2026-05-31' });
  assert.equal((await none.json()).result.updated, 0);

  // Deportes vacíos => 400, que si no se repartiría también a las de fuerza
  const bad = await call({ sports: [] });
  assert.equal(bad.status, 400);

  // Material inexistente => 404
  const missing = await (await import('../src/app/api/gear/[id]/assign/route')).POST(
    {
      method: 'POST',
      headers: new Headers({ 'content-type': 'application/json', cookie: 'bilifit-account=raul' }),
      cookies: { get: () => ({ value: 'raul' }) },
      json: async () => ({}),
    } as never,
    { params: Promise.resolve({ id: 'gear_que_no_existe' }) }
  );
  assert.equal(missing.status, 404);

  deleteActivity(rideId);
  deleteGear(gearId);
});

test('Altitud automática al importar: proveedor por defecto, protección y fallo recuperable', async () => {
  const { resolveElevationProviderUrl } = await import('../src/lib/elevation-backfill');
  const previousEnv = process.env.BILIFIT_DEM_URL;
  const originalFetch = globalThis.fetch;
  const dem = makeDemFetchImpl();
  try {
    delete process.env.BILIFIT_DEM_URL;
    assert.equal(resolveElevationProviderUrl(), 'https://api.open-meteo.com/v1/elevation');
    process.env.BILIFIT_DEM_URL = '';
    assert.equal(resolveElevationProviderUrl(), 'https://api.open-meteo.com/v1/elevation');
    process.env.BILIFIT_DEM_URL = 'none';
    assert.equal(resolveElevationProviderUrl(), null);
    delete process.env.BILIFIT_DEM_URL;
    globalThis.fetch = dem.impl;
    const { POST } = await import('../src/app/api/import/route');
    const importGpx = async (offset: number, altitude: boolean) => {
      const points = elevationTrackPoints(false).map((p, i) =>
        `<trkpt lat="${(p.lat as number) + offset}" lon="${p.lon}">${altitude ? `<ele>${300 + i}</ele>` : ''}<time>${new Date(Date.UTC(2024, 0, 1 + offset * 10, 8, i)).toISOString()}</time></trkpt>`
      ).join('');
      const file = new File([`<?xml version="1.0"?><gpx version="1.1" creator="test"><trk><name>Prueba altitud</name><trkseg>${points}</trkseg></trk></gpx>`], 'track.gpx', { type: 'application/gpx+xml' });
      const form = new FormData(); form.append('file', file); form.append('sportOverride', 'running');
      const req = new NextRequest('http://localhost/api/import', { method: 'POST', body: form });
      const res = await POST(req);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.imported, 1, JSON.stringify(body));
      return body.activities[0] as import('../src/types').ActivityDetail;
    };
    const missing = await importGpx(1, false);
    assert.equal(missing.extras?.elevationSource, 'map');
    assert.ok(missing.points.some(p => typeof p.ele === 'number'));
    const calls = dem.state.calls;
    assert.ok(calls > 0);
    const measured = await importGpx(2, true);
    assert.notEqual(measured.extras?.elevationSource, 'map');
    assert.equal(measured.points[0].ele, 300);
    assert.equal(dem.state.calls, calls, 'no se consulta el proveedor para datos medidos');
    globalThis.fetch = makeDemFetchImpl({ fail: true }).impl;
    const failed = await importGpx(3, false);
    assert.notEqual(failed.extras?.elevationSource, 'map');
    assert.ok(getActivityById(failed.id), 'se conserva la actividad si falla el proveedor');
  } finally {
    globalThis.fetch = originalFetch;
    if (previousEnv === undefined) delete process.env.BILIFIT_DEM_URL;
    else process.env.BILIFIT_DEM_URL = previousEnv;
  }
});

test('Altitud: si se añade una cota mientras responde el proveedor, no se sobrescribe', async () => {
  const id = 'act_elev_concurrent';
  deleteActivity(id);
  const seed = getActivityById('act_seed_run_1');
  assert.ok(seed);
  const points = elevationTrackPoints(false).map(p => ({ ...p, lat: (p.lat as number) + 0.2 }));
  const activity = createActivity({ ...seed, id, externalId: id, points, elevationGain: 0, elevationLoss: 0, extras: null } as never);
  const dem = makeDemFetchImpl();
  const fetchImpl: typeof fetch = async (...args) => {
    const newPoints = points.map((p, i) => i === 1 ? { ...p, ele: 321 } : p);
    getDb().prepare('UPDATE activities SET points_json = ? WHERE id = ?').run(JSON.stringify(newPoints), id);
    return dem.impl(...args);
  };
  const { result } = await reloadActivityElevation(activity.id, { fetchImpl, url: 'https://dem.test/v1/elevation' });
  assert.equal(result.status, 'skipped');
  assert.equal(result.reason, 'actividad_modificada');
  assert.equal(getActivityById(id)?.points[1].ele, 321);
  deleteActivity(id);
});

test('Panel: los totales de los últimos 7 días no incluyen actividades futuras', async () => {
  const { GET } = await import('../src/app/api/dashboard/route');
  const req = new NextRequest('http://localhost/api/dashboard');
  const before = await (await GET(req)).json();
  const seed = getActivityById('act_seed_run_1');
  assert.ok(seed);
  const currentId = 'act_dashboard_current_test';
  const futureId = 'act_dashboard_future_test';
  try {
    createActivity({ ...seed, id: currentId, externalId: currentId, startedAt: new Date(Date.now() - 3600000).toISOString(), durationSec: 3600, movingTimeSec: 3600, excludePausedTime: false, distanceMeters: 10000, elevationGain: 100 } as never);
    createActivity({ ...seed, id: futureId, externalId: futureId, startedAt: new Date(Date.now() + 86400000).toISOString(), durationSec: 7200, movingTimeSec: 7200, excludePausedTime: false, distanceMeters: 30000, elevationGain: 300 } as never);
    const after = await (await GET(req)).json();
    assert.equal(after.summary.weekSessions, before.summary.weekSessions + 1);
    assert.equal(after.summary.weekDistanceKm, before.summary.weekDistanceKm + 10);
    assert.equal(after.summary.weekElevationM, before.summary.weekElevationM + 100);
    assert.equal(after.summary.weekDurationHours, before.summary.weekDurationHours + 1);
    const last = after.weeklyBuckets.at(-1);
    const prevLast = before.weeklyBuckets.at(-1);
    assert.equal(Math.round((last.runningHours - prevLast.runningHours) * 100) / 100, 1);
  } finally {
    deleteActivity(currentId);
    deleteActivity(futureId);
  }
});

test('Borrar rutina: cancelar no envía DELETE; confirmar comprueba el resultado', async () => {
  const { confirmAndDeleteRoutine } = await import('../src/lib/routine-deletion');
  const routine = { id: 'rutina prueba', name: 'Mi rutina' };
  const calls: Array<{ url: string; method?: string }> = [];
  const request: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), method: init?.method });
    return new Response('{}', { status: 200 });
  };
  let message = '';
  assert.equal(await confirmAndDeleteRoutine(routine, (text) => { message = text; return false; }, request), 'cancelled');
  assert.match(message, /¿Seguro que quieres eliminar la rutina «Mi rutina»\?/);
  assert.equal(calls.length, 0, 'cancelar no envía ninguna petición');
  assert.equal(await confirmAndDeleteRoutine(routine, () => true, request), 'deleted');
  assert.deepEqual(calls, [{ url: '/api/routines/rutina%20prueba', method: 'DELETE' }]);
  await assert.rejects(confirmAndDeleteRoutine(routine, () => true, async () => new Response('{}', { status: 500 })));
  await assert.rejects(confirmAndDeleteRoutine(routine, () => true, async () => { throw new Error('sin conexión'); }));
});

test('Marcas de correr: distancias, pausas, huecos y ausencia de datos', async () => {
  const { fastestRunningDistance, longestContinuousRun, computeRunningRecords } = await import('../src/lib/running-records');
  const points = Array.from({ length: 101 }, (_, i) => ({ t: i * 30, dist: i * 100 }));
  assert.equal(fastestRunningDistance(points, 1000), 300);
  assert.equal(fastestRunningDistance(points, 5000), 1500);
  assert.equal(fastestRunningDistance(points, 10000), 3000);
  assert.equal(fastestRunningDistance(points, 11000), null);
  assert.equal(longestContinuousRun(points), 3000);
  const uneven = [{ t: 0, dist: 0 }, { t: 100, dist: 1000 }, { t: 200, dist: 1100 }];
  assert.equal(fastestRunningDistance(uneven, 1000), 100);
  const paused = [{ t: 0, dist: 0 }, { t: 60, dist: 200 }, { t: 120, dist: 200 }, { t: 180, dist: 400 }, { t: 240, dist: 600 }];
  assert.equal(longestContinuousRun(paused), 120);
  assert.equal(fastestRunningDistance(paused, 400), 120);
  assert.equal(longestContinuousRun([{ t: 0 }, { t: 60 }]), null);
  assert.equal(longestContinuousRun([{ t: 0, dist: 0 }, { t: 300, dist: 1000 }]), null);
  assert.equal(fastestRunningDistance([{ t: 0, dist: 0 }, { t: 300, dist: 1000 }], 1000), null);
  const base = { id: 'run', title: 'Carrera', startedAt: '2026-01-01T00:00:00Z', sport: 'running', distanceMeters: 10000, points } as import('../src/types').ActivityDetail;
  const trail = { ...base, id: 'trail', sport: 'trail', distanceMeters: 50000 } as import('../src/types').ActivityDetail;
  const records = computeRunningRecords([base, trail]);
  assert.equal(records.fastest['10 km']?.value, 3000);
  assert.equal(records.longestDistance?.activityId, 'run');
  assert.equal(records.longestContinuous?.value, 3000);
  assert.equal(computeRunningRecords([]).fastest['1 km'], null);
});

test('API de correr devuelve sólo carreras y sus marcas con enlaces válidos', async () => {
  const { GET } = await import('../src/app/api/running/route');
  const req = new NextRequest('http://localhost/api/running');
  const res = await GET(req);
  assert.equal(res.status, 200);
  const result = await res.json();
  assert.ok(result.activities.every((activity: { sport: string }) => activity.sport === 'running'));
  for (const record of [...Object.values(result.records.fastest), result.records.longestDistance, result.records.longestContinuous]) {
    if (record) assert.ok(result.activities.some((activity: { id: string }) => activity.id === (record as { activityId: string }).activityId));
  }
});

test('Marcas para ciclismo y montaña filtran deportes y conservan rutas y pausas', async () => {
  const { computeSportRecords } = await import('../src/lib/running-records');
  const points = Array.from({ length: 101 }, (_, i) => ({ t: i * 30, dist: i * 100 }));
  const base = { id: 'ciclista', title: 'Ruta', startedAt: '2026-01-01T00:00:00Z', sport: 'cycling', distanceMeters: 10000, points } as import('../src/types').ActivityDetail;
  const ride = { ...base, id: 'virtual', sport: 'mywhoosh', distanceMeters: 20000 } as import('../src/types').ActivityDetail;
  const trail = { ...base, id: 'trail', sport: 'trail', distanceMeters: 15000 } as import('../src/types').ActivityDetail;
  const hike = { ...base, id: 'sendero', sport: 'mountain', distanceMeters: 18000 } as import('../src/types').ActivityDetail;
  const records = computeSportRecords([base, ride, trail, hike], ['cycling', 'mywhoosh'], { minSpeed: 0.35, maxSpeed: 35 });
  assert.equal(records.fastest['1 km']?.value, 300);
  assert.equal(records.fastest['5 km']?.value, 1500);
  assert.equal(records.fastest['10 km']?.value, 3000);
  assert.equal(records.longestDistance?.activityId, 'virtual');
  assert.equal(records.longestContinuous?.value, 3000);
  assert.equal(computeSportRecords([base, ride, trail, hike], ['mountain', 'trail']).longestDistance?.activityId, 'sendero');
  assert.equal(computeSportRecords([base], ['trail']).longestDistance, null);
  const { GET } = await import('../src/app/api/sport-records/route');
  assert.equal((await GET(new NextRequest('http://localhost/api/sport-records?type=unknown'))).status, 400);
  for (const type of ['cycling', 'mountain']) {
    const res = await GET(new NextRequest(`http://localhost/api/sport-records?type=${type}`));
    assert.equal(res.status, 200);
    assert.ok((await res.json()).records.fastest);
  }
});

test('Duración de actividad: horas, minutos y segundos se guardan sin redondeo', async () => {
  const { splitActivityDuration, parseActivityDuration } = await import('../src/lib/activity-duration');
  assert.deepEqual(splitActivityDuration(3691), { hours: '1', minutes: '1', seconds: '31' });
  assert.equal(parseActivityDuration({ hours: '9', minutes: '3', seconds: '7' }), 32587);
  assert.equal(parseActivityDuration({ hours: '0', minutes: '60', seconds: '0' }), null);
  assert.equal(parseActivityDuration({ hours: '0', minutes: '0', seconds: '' }), null);
  const { POST } = await import('../src/app/api/activities/route');
  const { PATCH } = await import('../src/app/api/activities/[id]/route');
  const body = { title: 'Duración exacta', sport: 'running', durationSec: 3691, distanceKm: 10 };
  const request = (data: object) => new NextRequest('http://localhost/api/activities', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
  const res = await POST(request(body));
  assert.equal(res.status, 201);
  const activity = (await res.json()).activity;
  try {
    assert.equal(activity.durationSec, 3691);
    assert.equal(activity.movingTimeSec, 3691);
    const patch = async (data: object) => PATCH(new NextRequest('http://localhost/api/activities/' + activity.id, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) }), { params: Promise.resolve({ id: activity.id }) });
    const changed = await (await patch({ durationSec: 32587 })).json();
    assert.equal(changed.activity.durationSec, 32587, 'más de ocho horas con segundos');
    assert.equal(changed.activity.avgSpeedMs, Math.round(10000 / 32587 * 100) / 100, 'la velocidad media se actualiza');
    const unchanged = await (await patch({ title: 'Otro título' })).json();
    assert.equal(unchanged.activity.durationSec, 32587, 'editar otro campo no modifica la duración');
    assert.equal((await POST(request({ ...body, durationSec: 0 }))).status, 400);
    const short = await (await patch({ durationSec: 31 })).json();
    assert.equal(short.activity.durationSec, 31, 'sin mínimo oculto de un minuto');
  } finally { deleteActivity(activity.id); }
  const legacy = await POST(request({ title: 'Compatibilidad', durationMin: 1.5 }));
  assert.equal(legacy.status, 201);
  const legacyActivity = (await legacy.json()).activity;
  assert.equal(legacyActivity.durationSec, 90);
  deleteActivity(legacyActivity.id);
});

test('Marcas de montaña: mayor desnivel positivo entre senderismo y trail, sin mezclar otros deportes', async () => {
  const { computeSportRecords } = await import('../src/lib/running-records');
  const base = { id: 'mountain', title: 'Montaña', startedAt: '2026-01-01T00:00:00Z', sport: 'mountain', distanceMeters: 10000, elevationGain: 410, points: [] } as unknown as import('../src/types').ActivityDetail;
  const trail = { ...base, id: 'trail', title: 'Trail', sport: 'trail', elevationGain: 1250 } as import('../src/types').ActivityDetail;
  const running = { ...base, id: 'running', sport: 'running', elevationGain: 5000 } as import('../src/types').ActivityDetail;
  const mountain = computeSportRecords([base, trail, running], ['mountain', 'trail']);
  assert.deepEqual(mountain.greatestElevationGain, { activityId: 'trail', title: 'Trail', startedAt: trail.startedAt, value: 1250 });
  assert.equal(computeSportRecords([{ ...base, elevationGain: 0 }], ['mountain']).greatestElevationGain, null);
  assert.equal(computeSportRecords([], ['mountain']).greatestElevationGain, null);
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { default: SportRecords } = await import('../src/components/SportRecords');
  const cyclingHtml = renderToStaticMarkup(React.createElement(SportRecords, { records: mountain, kind: 'cycling' }));
  const mountainHtml = renderToStaticMarkup(React.createElement(SportRecords, { records: mountain, kind: 'mountain' }));
  for (const html of [cyclingHtml, mountainHtml]) {
    assert.match(html, /Distancia más larga/);
    assert.match(html, /Tiempo seguido en movimiento/);
    assert.doesNotMatch(html, /(?:1 km más rápido|5 km más rápidos|10 km más rápidos)/);
  }
  assert.doesNotMatch(cyclingHtml, /Mayor desnivel positivo/);
  assert.match(mountainHtml, /Mayor desnivel positivo/);
  assert.match(mountainHtml, /\+1\.?250 m/);
  assert.match(mountainHtml, /\/actividades\/trail/);
});

test('API de marcas de montaña devuelve la actividad con mayor desnivel de la cuenta', async () => {
  const { GET } = await import('../src/app/api/sport-records/route');
  const seed = getActivityById('act_seed_run_1');
  assert.ok(seed);
  const id = 'act_test_top_mountain_elevation';
  deleteActivity(id);
  try {
    createActivity({ ...seed, id, externalId: id, sport: 'trail', elevationGain: 99999, elevationLoss: 0, points: [] } as never);
    const result = await GET(new NextRequest('http://localhost/api/sport-records?type=mountain'));
    assert.equal(result.status, 200);
    const { records } = await result.json();
    assert.equal(records.greatestElevationGain.activityId, id);
    assert.equal(records.greatestElevationGain.value, 99999);
  } finally { deleteActivity(id); }
});

test('Descansos manuales en segmentos: persistencia, prioridad y vuelta al tiempo parado automático', async () => {
  const { restLapKey } = await import('../src/lib/manual-rest');
  const { getEffectiveDurationSec, getEffectiveDistanceMeters, getEffectiveAvgSpeedMs } = await import('../src/lib/metrics');
  const { PATCH, GET } = await import('../src/app/api/activities/[id]/route');
  const seed = getActivityById('act_seed_run_1');
  assert.ok(seed);
  const id = 'act_manual_rest_test';
  deleteActivity(id);
  const laps = [
    { lapNumber: 1, name: 'Correr', startDistM: 0, endDistM: 1000, distanceMeters: 1000, durationSec: 400, movingTimeSec: 400, elevationGain: 0, elevationLoss: 0 },
    { lapNumber: 2, name: 'Descanso', startDistM: 1000, endDistM: 1100, distanceMeters: 100, durationSec: 200, movingTimeSec: 100, elevationGain: 0, elevationLoss: 0 },
    { lapNumber: 3, name: 'Correr de nuevo', startDistM: 1100, endDistM: 2000, distanceMeters: 900, durationSec: 400, movingTimeSec: 200, elevationGain: 0, elevationLoss: 0 },
  ];
  try {
    createActivity({ ...seed, id, externalId: id, sport: 'running', durationSec: 1000, movingTimeSec: 700, distanceMeters: 2000, points: [], laps, excludePausedTime: true } as never);
    const context = { params: Promise.resolve({ id }) };
    const patch = (body: unknown) => PATCH(new NextRequest('http://localhost/api/activities/' + id, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), context);
    const key = restLapKey(laps[1], 1);
    const saved = await patch({ excludedLapKeys: [key] });
    assert.equal(saved.status, 200);
    const activity = (await saved.json()).activity;
    assert.deepEqual(activity.excludedLapKeys, [key]);
    assert.equal(activity.manualRestDurationSec, 200);
    assert.equal(activity.manualRestDistanceMeters, 100);
    assert.equal(activity.durationSec, 1000, 'la grabación original no se cambia');
    assert.equal(activity.distanceMeters, 2000);
    assert.equal(getEffectiveDurationSec(activity), 800, 'selección manual sustituye al automático de 700 s');
    assert.equal(getEffectiveDistanceMeters(activity), 1900);
    assert.equal(getEffectiveAvgSpeedMs(activity), 2.38);
    const reopened = (await (await GET(new NextRequest('http://localhost/api/activities/' + id), context)).json()).activity;
    assert.deepEqual(reopened.excludedLapKeys, [key], 'persistido en SQLite al volver a abrir');
    const { listActivities } = await import('../src/lib/db');
    const listed = listActivities().find(a => a.id === id)!;
    assert.equal(getEffectiveDistanceMeters(listed), 1900, 'también disponible en listados y agregados');
    const { buildDayStatsMap } = await import('../src/lib/time-range');
    const byDay = Object.values(buildDayStatsMap([listed]));
    assert.equal(byDay[0].distanceMeters, 1900);
    assert.equal(byDay[0].durationSec, 800);
    const otherProfile = await GET(new NextRequest('http://localhost/api/activities/' + id, { headers: { cookie: 'bilifit-account=pequenaja' } }), context);
    assert.equal(otherProfile.status, 404, 'la selección y la actividad pertenecen a su perfil');
    const unrelated = (await (await patch({ title: 'Cambio de título' })).json()).activity;
    assert.deepEqual(unrelated.excludedLapKeys, [key]);
    assert.equal((await patch({ excludedLapKeys: ['no existe'] })).status, 400);
    assert.equal((await patch({ excludedLapKeys: [key, key] })).status, 400);
    assert.equal((await patch({ excludedLapKeys: 'no es una lista' })).status, 400);
    const cleared = (await (await patch({ excludedLapKeys: [] })).json()).activity;
    assert.equal(getEffectiveDurationSec(cleared), 700, 'vuelve a funcionar la detección automática anterior');
    assert.equal(getEffectiveDistanceMeters(cleared), 2000);
    const toggle = (await (await patch({ excludePausedTime: false })).json()).activity;
    assert.equal(getEffectiveDurationSec(toggle), 1000);
    const wrongSport = await patch({ sport: 'cycling', excludedLapKeys: [key] });
    assert.equal(wrongSport.status, 400);
  } finally { deleteActivity(id); }
});

test('Filtrado de descansos conserva los puntos originales y separa los tramos sin puentes', async () => {
  const { retainedRestChunks, restLapKey } = await import('../src/lib/manual-rest');
  const laps = [
    { lapNumber: 1, startDistM: 0, endDistM: 100, distanceMeters: 100, durationSec: 10, movingTimeSec: 10, elevationGain: 0, elevationLoss: 0 },
    { lapNumber: 2, startDistM: 100, endDistM: 200, distanceMeters: 100, durationSec: 10, movingTimeSec: 10, elevationGain: 0, elevationLoss: 0 },
    { lapNumber: 3, startDistM: 200, endDistM: 300, distanceMeters: 100, durationSec: 10, movingTimeSec: 10, elevationGain: 0, elevationLoss: 0 },
  ];
  const points = Array.from({ length: 31 }, (_, t) => ({ t, dist: t * 10, hr: t >= 10 && t < 20 ? 199 : 100 }));
  const original = structuredClone(points);
  const chunks = retainedRestChunks(points, laps, [restLapKey(laps[1], 1)], 30);
  assert.ok(chunks);
  assert.equal(chunks.length, 2);
  assert.ok(chunks.flat().every(p => p.hr === 100));
  assert.equal(chunks[1][0].t, 10);
  assert.equal(chunks[1][0].dist, 100);
  assert.deepEqual(points, original);
  const startAndEnd = retainedRestChunks(points, laps, [restLapKey(laps[0], 0), restLapKey(laps[2], 2)], 30);
  assert.equal(startAndEnd?.length, 1);
  assert.equal(startAndEnd?.[0][0].t, 0);
  assert.equal(startAndEnd?.[0][0].dist, 0);
  const all = retainedRestChunks(points, laps, laps.map(restLapKey), 30);
  assert.equal(all?.flat().length, 0, 'no queda telemetría al excluir todos los segmentos');
  assert.equal(retainedRestChunks(points, laps, [restLapKey(laps[1], 1)], 60), null);
  assert.ok(retainedRestChunks(points, [laps[1], laps[0], laps[2]], [restLapKey(laps[0], 1)], 30), 'segmentos bien definidos no necesitan cubrir toda la actividad ni estar ordenados');
  assert.deepEqual(retainedRestChunks(points, laps, [], 30), [points]);
});


test('Descansos parciales sólo se filtran cuando distancia y tiempo localizan el segmento sin ambigüedad', async () => {
  const { retainedRestChunks, restLapKey } = await import('../src/lib/manual-rest');
  const points = Array.from({ length: 101 }, (_, t) => ({ t, dist: t * 10, hr: t >= 20 && t < 40 ? 200 : 100 }));
  const lap = { lapNumber: 1, startDistM: 200, endDistM: 400, distanceMeters: 200, durationSec: 20, movingTimeSec: 20, elevationGain: 0, elevationLoss: 0 };
  const key = restLapKey(lap, 0);
  const chunks = retainedRestChunks(points, [lap], [key], 100);
  assert.ok(chunks);
  assert.equal(chunks.length, 2);
  assert.equal(chunks[1][0].t, 20);
  assert.equal(chunks[1][0].dist, 200);
  assert.ok(chunks.flat().every(p => p.hr === 100));
  const mismatch = { ...lap, durationSec: 35 };
  assert.equal(retainedRestChunks(points, [mismatch], [restLapKey(mismatch, 0)], 100), null);
  const plateau = points.map(p => ({ ...p, dist: p.t === 21 ? 200 : p.dist }));
  assert.equal(retainedRestChunks(plateau, [lap], [key], 100), null);
  const pause = { ...lap, endDistM: 200, distanceMeters: 0 };
  assert.equal(retainedRestChunks(points, [pause], [restLapKey(pause, 0)], 100), null);
});

test('Los descansos se excluyen de parciales, métricas y marcas sin modificar la grabación', async () => {
  const { restLapKey, retainedRestChunks } = await import('../src/lib/manual-rest');
  const { computeRetainedKmSplits } = await import('../src/lib/rest-splits');
  const { computeRunningRecords } = await import('../src/lib/running-records');
  const { getEffectiveRecordedMetric } = await import('../src/lib/metrics');
  const { PATCH } = await import('../src/app/api/activities/[id]/route');
  const seed = getActivityById('act_seed_run_1');
  assert.ok(seed);
  const id = 'act_rest_analysis_test';
  deleteActivity(id);
  const points = Array.from({ length: 301 }, (_, t) => ({ t, dist: t * 10, hr: t >= 100 && t < 200 ? 200 : 120, cad: t >= 100 && t < 200 ? 250 : 160, speed: 10, ele: t >= 100 && t < 200 ? 900 : 100 }));
  const laps = [0, 1, 2].map(i => ({ lapNumber: i + 1, startDistM: i * 1000, endDistM: (i + 1) * 1000, distanceMeters: 1000, durationSec: 100, movingTimeSec: 100, elevationGain: 0, elevationLoss: 0, calories: 20 }));
  try {
    createActivity({ ...seed, id, externalId: id, sport: 'running', durationSec: 300, movingTimeSec: 300, distanceMeters: 3000, calories: 60, points, laps, excludePausedTime: true } as never);
    const context = { params: Promise.resolve({ id }) };
    const patch = async (keys: string[]) => PATCH(new NextRequest('http://localhost/api/activities/' + id, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ excludedLapKeys: keys }) }), context);
    const response = await patch([restLapKey(laps[1], 1)]);
    assert.equal(response.status, 200);
    const activity = (await response.json()).activity;
    assert.equal(activity.points.length, points.length);
    assert.equal(activity.points[150].hr, 200, 'los puntos originales permanecen guardados');
    const chunks = retainedRestChunks(activity.points, activity.laps, activity.excludedLapKeys, activity.durationSec);
    assert.ok(chunks);
    const splits = computeRetainedKmSplits(chunks);
    assert.deepEqual(splits.map(s => s.distanceMeters), [1000, 1000]);
    assert.deepEqual(splits.map(s => s.durationSec), [100, 100]);
    assert.ok(splits.every(s => s.avgHr === 120));
    assert.equal(activity.manualRestSummary.avgHr, 120);
    assert.equal(activity.manualRestSummary.avgCadence, 160);
    assert.equal(activity.manualRestSummary.maxEle, 100, 'la altitud del descanso tampoco aparece en el resumen');
    assert.equal(activity.manualRestSummary.elevationGain, 0);
    assert.equal(activity.manualRestSummary.calories, 40);
    assert.equal(getEffectiveRecordedMetric(activity, 'calories'), 40);
    const records = computeRunningRecords([activity]);
    assert.equal(records.fastest['1 km']?.value, 100);
    assert.equal(records.longestContinuous?.value, 100);
    assert.equal(records.longestDistance?.value, 2000);
    const stats = summarizeActivities([activity]);
    assert.equal(stats.distanceMeters, 2000);
    assert.equal(stats.durationSec, 200);
    assert.equal(stats.calories, 40);
    assert.equal(stats.avgHr, 120);
    assert.equal(stats.tss, activity.manualRestSummary.tss);
    const { listActivities } = await import('../src/lib/db');
    const listed = listActivities().find(a => a.id === id)!;
    assert.equal(getEffectiveRecordedMetric(listed, 'avgHr'), 120);
    const trimApi = await import('../src/app/api/activities/[id]/trim/route');
    const trimResponse = await trimApi.POST(new NextRequest('http://localhost/api/activities/' + id + '/trim', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'start', unit: 'sec', cutSec: 20 }) }), context);
    assert.equal(trimResponse.status, 400, 'el recorte permanente exige desmarcar antes los descansos');
    const restored = (await (await patch([])).json()).activity;
    assert.equal(restored.points[150].hr, 200);
    assert.equal(getEffectiveRecordedMetric(restored, 'calories'), 60);
    assert.equal(restored.excludePausedTime, true);
  } finally { deleteActivity(id); }
});

test('Parciales concatenan distancia y tiempo entre tramos sin sumar el salto GPS', async () => {
  const { computeRetainedKmSplits } = await import('../src/lib/rest-splits');
  const chunks = [
    [{ t: 0, dist: 0, ele: 0, hr: 100 }, { t: 60, dist: 600, ele: 10, hr: 100 }],
    [{ t: 60, dist: 600, ele: 300, hr: 120 }, { t: 120, dist: 1200, ele: 310, hr: 120 }],
  ];
  const splits = computeRetainedKmSplits(chunks);
  assert.equal(splits.length, 2);
  assert.equal(splits[0].distanceMeters, 1000);
  assert.equal(splits[0].durationSec, 100);
  assert.equal(splits[1].distanceMeters, 200);
  assert.equal(splits[1].durationSec, 20);
  assert.ok(splits[0].elevationGain < 30, 'no se cuenta el salto de altura entre tramos');
});


test('La telemetría conservada no rellena sensores desde el interior del descanso', async () => {
  const { buildRetainedTelemetry } = await import('../src/lib/analytics');
  const { restLapKey } = await import('../src/lib/manual-rest');
  const laps = [0, 1, 2].map(i => ({ lapNumber: i + 1, startDistM: i * 100, endDistM: (i + 1) * 100, distanceMeters: 100, durationSec: 10, movingTimeSec: 10, elevationGain: 0, elevationLoss: 0 }));
  const points = Array.from({ length: 31 }, (_, t) => ({ t, dist: t * 10, hr: t < 10 ? 100 : t < 20 ? 200 : t < 25 ? undefined : 110, speed: t >= 10 && t < 20 ? 1 : 10 }));
  const chunks = buildRetainedTelemetry(points, 'running', laps, [restLapKey(laps[1], 1)], 30);
  assert.ok(chunks);
  assert.ok(chunks[0].every(p => p.hr === 100 && p.speed === 10));
  assert.equal(chunks[1][0].hr, undefined);
  assert.ok(chunks[1].every(p => p.hr !== 200 && p.speed === 10));
});

test('Fecha de actividad: día local, validación y conservación de hora al cambiar de fecha', async () => {
  const { activityLocalDate, replaceActivityLocalDate, normalizeActivityTimestamp } = await import('../src/lib/activity-date');
  const oldTz = process.env.TZ;
  try {
    process.env.TZ = 'Europe/Madrid';
    const original = '2026-01-15T22:30:12.345Z'; // 23:30 local
    assert.equal(activityLocalDate(original), '2026-01-15');
    assert.equal(replaceActivityLocalDate(original, '2026-01-15'), original);
    const summer = replaceActivityLocalDate(original, '2026-07-14');
    assert.equal(summer, '2026-07-14T21:30:12.345Z');
    assert.equal(activityLocalDate(summer!), '2026-07-14');
    assert.equal(replaceActivityLocalDate(original, '2026-02-30'), null);
    assert.equal(replaceActivityLocalDate(original, ''), null);
    assert.equal(normalizeActivityTimestamp('2026-02-30T10:00:00Z'), null);
    assert.equal(normalizeActivityTimestamp('2026-01-01T24:00:00Z'), null);
    assert.equal(normalizeActivityTimestamp('2026-01-01T10:00:00'), null);
    assert.equal(normalizeActivityTimestamp(null), null);
    assert.equal(normalizeActivityTimestamp('2026-07-14T23:30:12+02:00'), '2026-07-14T21:30:12.000Z');
  } finally { if (oldTz === undefined) delete process.env.TZ; else process.env.TZ = oldTz; }
});

test('Crear y editar fecha de actividad persiste por cuenta y sobrevive a una reimportación', async () => {
  const { POST, GET: LIST } = await import('../src/app/api/activities/route');
  const { PATCH, GET } = await import('../src/app/api/activities/[id]/route');
  const { refreshActivityFromSource } = await import('../src/lib/db');
  const makeRequest = (body: unknown, method = 'POST', url = 'http://localhost/api/activities', headers: Record<string, string> = {}) =>
    new NextRequest(url, { method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const localTitle = await POST(makeRequest({ sport: 'running', durationSec: 60, startedAt: '2025-01-14T23:30:00Z', localDate: '2025-01-15' }));
  assert.equal(localTitle.status, 201);
  const titledActivity = (await localTitle.json()).activity;
  assert.match(titledActivity.title, /15 ene 2025/);
  deleteActivity(titledActivity.id);
  const bad = await POST(makeRequest({ sport: 'running', durationSec: 60, startedAt: '2026-02-30' }));
  assert.equal(bad.status, 400);
  const created = await POST(makeRequest({ sport: 'running', title: 'Fecha elegida', durationSec: 1200, distanceKm: 3, startedAt: '2025-01-15T08:45:32+01:00' }));
  assert.equal(created.status, 201);
  const original = (await created.json()).activity;
  const id = original.id;
  const context = { params: Promise.resolve({ id }) };
  try {
    assert.equal(original.startedAt, '2025-01-15T07:45:32.000Z');
    const db = getDb();
    const segmentId = 'seg_fecha_prueba';
    db.prepare('INSERT INTO segments (id, name, sport, distance_meters, start_lat, start_lon, end_lat, end_lon, polyline, points_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(segmentId, 'Prueba fecha', 'running', 100, 43, -5, 43, -5, 'abc', '[]', new Date().toISOString());
    db.prepare('INSERT INTO segment_efforts (id, segment_id, activity_id, duration_sec, avg_speed_ms, started_at) VALUES (?, ?, ?, ?, ?, ?)').run('eff_fecha_prueba', segmentId, id, 60, 2, original.startedAt);
    const url = 'http://localhost/api/activities/' + id;
    const badPatch = await PATCH(makeRequest({ startedAt: '2026-02-30' }, 'PATCH', url), context);
    assert.equal(badPatch.status, 400);
    assert.equal(getActivityById(id)?.startedAt, original.startedAt);
    const otherAccount = await PATCH(makeRequest({ startedAt: '2025-09-10T08:45:32+02:00' }, 'PATCH', url, { cookie: 'bilifit-account=pequenaja' }), context);
    assert.equal(otherAccount.status, 404);
    const edited = await PATCH(makeRequest({ startedAt: '2025-09-10T08:45:32+02:00' }, 'PATCH', url), context);
    assert.equal(edited.status, 200);
    const updated = (await edited.json()).activity;
    assert.equal(updated.startedAt, '2025-09-10T06:45:32.000Z');
    assert.equal(updated.durationSec, original.durationSec);
    assert.equal(updated.distanceMeters, original.distanceMeters);
    assert.deepEqual(updated.points, original.points);
    assert.equal((await (await GET(new NextRequest(url), context)).json()).activity.startedAt, updated.startedAt);
    const effort = db.prepare('SELECT started_at FROM segment_efforts WHERE id = ?').get('eff_fecha_prueba') as { started_at: string };
    assert.equal(effort.started_at, updated.startedAt);
    const filtered = (await (await LIST(new NextRequest('http://localhost/api/activities?from=2025-09-10T00:00:00Z&to=2025-09-11T00:00:00Z'))).json()).activities;
    assert.ok(filtered.some((a: { id: string }) => a.id === id));
    assert.equal(refreshActivityFromSource(id, { ...original, startedAt: '2025-01-15T07:45:32.000Z' })?.startedAt, updated.startedAt);
    db.prepare('DELETE FROM segments WHERE id = ?').run(segmentId);
  } finally { deleteActivity(id); }
});

test('Atrás durante la rutina solicita confirmación y permite seguir sin perder el historial', async () => {
  const { guardWorkoutNavigation } = await import('../src/lib/workout-navigation');
  type Entry = { url: string; state: Record<string, unknown> };
  const entries: Entry[] = [
    { url: 'https://bilifit.test/actividades', state: { __NA: true, route: 'historial' } },
    { url: 'https://bilifit.test/casa', state: { __NA: true, route: 'casa' } },
  ];
  let index = 1;
  const listeners = new Set<() => void>();
  const moves: number[] = [];
  const history = {
    get state() { return entries[index].state; },
    get length() { return entries.length; },
    pushState(state: Record<string, unknown>, _unused: string, url: string) {
      entries.splice(index + 1, entries.length, { url, state }); index++;
    },
    go(delta: number) {
      moves.push(delta);
      const next = index + delta;
      if (next < 0 || next >= entries.length) return;
      index = next; for (const listener of [...listeners]) listener();
    },
    back() { this.go(-1); },
  };
  const win = {
    history,
    location: { get href() { return entries[index].url; } },
    addEventListener(_name: string, listener: () => void) { listeners.add(listener); },
    removeEventListener(_name: string, listener: () => void) { listeners.delete(listener); },
  } as unknown as Pick<Window, 'history' | 'location' | 'addEventListener' | 'removeEventListener'>;
  let confirmations = 0;
  const guard = guardWorkoutNavigation(win, () => { confirmations++; });
  assert.equal(history.state.__NA, true, 'se conservan los datos del router');
  history.back();
  assert.equal(confirmations, 1);
  assert.equal(win.location.href, 'https://bilifit.test/casa');
  // Cancelar no elimina la protección; otro atrás vuelve a pedir confirmación.
  history.back();
  assert.equal(confirmations, 2);
  assert.equal(win.location.href, 'https://bilifit.test/casa');
  guard.release(true);
  assert.equal(moves.at(-1), -2);
  assert.equal(win.location.href, 'https://bilifit.test/actividades');
  guard.release(true);
  assert.equal(listeners.size, 0);
});

test('Al cerrar o guardar una rutina se retira la protección sin salir de Casa', async () => {
  const { guardWorkoutNavigation } = await import('../src/lib/workout-navigation');
  let state: Record<string, unknown> = { __NA: true };
  let backCalls = 0, goCalls = 0;
  const listeners = new Set<() => void>();
  const win = {
    history: {
      get state() { return state; }, length: 2,
      pushState(s: Record<string, unknown>) { state = s; },
      back() { backCalls++; }, go() { goCalls++; },
    },
    location: { href: 'https://bilifit.test/casa' },
    addEventListener(_name: string, cb: () => void) { listeners.add(cb); },
    removeEventListener(_name: string, cb: () => void) { listeners.delete(cb); },
  } as unknown as Pick<Window, 'history' | 'location' | 'addEventListener' | 'removeEventListener'>;
  const guard = guardWorkoutNavigation(win, () => assert.fail('no debe pedir confirmación al limpiar'));
  guard.release();
  guard.release();
  assert.equal(backCalls, 1);
  assert.equal(goCalls, 0);
  assert.equal(listeners.size, 0);
  const firstPageGuard = guardWorkoutNavigation(win, () => {});
  firstPageGuard.release(true);
  assert.equal(backCalls, 2, 'sin página anterior vuelve a la entrada de Casa');
  assert.equal(goCalls, 0);
});

test('El reproductor pide confirmación también al cerrar inmediatamente y mientras guarda no descarta', () => {
  const source = fs.readFileSync(path.join(process.cwd(), 'src/components/WorkoutPlayer.tsx'), 'utf8');
  const close = source.match(/function handleRequestClose\(\) \{([\s\S]*?)\n  \}/)?.[1] ?? '';
  assert.match(close, /setConfirmAction\('discard'\)/);
  assert.doesNotMatch(close, /onClose\(|forgetSessionDraft\(|completedSets|elapsedSec/);
  assert.match(source, /if \(savingRef\.current\) return;/);
  assert.match(source, /¿Seguro que quieres salir sin guardar\?/);
  assert.match(source, /Seguir entrenando/);
  assert.match(source, /navigationGuardRef\.current\?\.release\(backRequestedRef\.current\)/);
});

test('Los ejercicios extra de la sesión mantienen sus series, peso, tiempo y valores previos', async () => {
  const { createSessionExercise } = await import('../src/lib/session-exercise');
  const dumbbell = DEFAULT_EXERCISES.find(ex => ex.id === 'ex_db_bench_press');
  assert.ok(dumbbell);
  const snapshot = structuredClone(dumbbell);
  const added = createSessionExercise(dumbbell, { sets: [{ reps: 8, weightKg: 17.5 }] });
  assert.equal(added.item.exerciseId, dumbbell.id);
  assert.equal(added.item.perDumbbell, true);
  assert.equal(added.log.perDumbbell, true);
  assert.deepEqual(added.rows.reps[0], '8');
  assert.deepEqual(added.rows.weights[0], '17.5');
  assert.equal(added.log.sets.length, dumbbell.defaultSets);
  assert.ok(added.log.sets.every(set => !set.completed));
  added.item.requiredEquipment.push('material-solo-de-prueba');
  assert.deepEqual(dumbbell, snapshot, 'no se modifica el catálogo');
  const timed = createSessionExercise({ ...dumbbell, id: 'extra-temporal', defaultSets: 2, defaultReps: '45 seg', requiredEquipment: [], perDumbbell: false });
  assert.equal(timed.rows.sets[0].durationSec, 45);
  assert.equal(timed.rows.sets[0].reps, 1);
  assert.deepEqual(timed.rows.reps, ['45', '45']);
  const again = createSessionExercise(dumbbell);
  assert.notEqual(again.log.sets, added.log.sets, 'ejercicios repetidos tienen series independientes');
});

test('Añadir ejercicios sólo afecta a la sesión completada, no a la rutina siguiente', async () => {
  const { createSessionExercise } = await import('../src/lib/session-exercise');
  const { listRoutines } = await import('../src/lib/db');
  const base = DEFAULT_EXERCISES.find(ex => ex.id === 'ex_pushup')!;
  const extra = DEFAULT_EXERCISES.find(ex => ex.id === 'ex_db_bench_press')!;
  const other = DEFAULT_EXERCISES.find(ex => ex.id !== base.id && ex.id !== extra.id)!;
  const response = await postRoutinesRoute(new NextRequest('http://localhost/api/routines', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Rutina sesión única', items: [buildRoutineItemFromExercise(base)] }),
  }));
  assert.equal(response.status, 201);
  const routine = (await response.json()).routine;
  let activityId: string | null = null;
  try {
    const originalItems = structuredClone(routine.items);
    const baseLog = createSessionExercise(base).log;
    const extraLog = createSessionExercise(extra).log;
    const notCompleted = createSessionExercise(other).log;
    baseLog.sets[0] = { reps: 12, weightKg: 0, completed: true };
    extraLog.sets[0] = { reps: 10, weightKg: 10, completed: true };
    const done = await postCompleteRoutineRoute(new NextRequest('http://localhost/api/routines/complete', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ routineId: routine.id, title: routine.name, durationSec: 600, strengthLogs: [baseLog, extraLog, notCompleted] }),
    }));
    assert.equal(done.status, 201);
    const saved = (await done.json()).activity;
    activityId = saved.id;
    assert.deepEqual(saved.strengthLogs.map((x: { exerciseId: string }) => x.exerciseId), [base.id, extra.id]);
    assert.equal(saved.totalVolumeKg, 200, 'se incluye el volumen del ejercicio añadido por mancuerna');
    const stored = listRoutines().find(r => r.id === routine.id)!;
    assert.deepEqual(stored.items, originalItems, 'el ejercicio adicional no se ha agregado a la rutina');
    assert.equal(stored.timesCompleted, routine.timesCompleted + 1);
    const reloaded = getActivityById(saved.id)!;
    assert.ok(reloaded.strengthLogs.some(x => x.exerciseId === extra.id));
    const prefill = (await (await getRoutineLastSessionRoute(new NextRequest(`http://localhost/api/routines/last-session?routineId=${routine.id}`))).json()).prefill;
    assert.ok(prefill.logs[extra.id], 'el historial conserva lo realizado');
    assert.deepEqual(stored.items.map(i => i.exerciseId), [base.id], 'la siguiente sesión empieza con la rutina original');
  } finally { if (activityId) deleteActivity(activityId); deleteRoutine(routine.id); }
});

test('El selector de ejercicios indica que se añaden sólo a la sesión', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { ExercisePickerList } = await import('../src/components/ExercisePickerList');
  const exercise = DEFAULT_EXERCISES[0];
  const html = renderToStaticMarkup(React.createElement(ExercisePickerList, { exercises: [exercise], occurrences: { [exercise.id]: 1 }, onAdd: () => {}, context: 'sesión' }));
  assert.match(html, /en sesión ×1/);
  assert.ok(html.includes(`Añadir ${exercise.name} a la sesión`));
  const source = fs.readFileSync(path.join(process.cwd(), 'src/components/WorkoutPlayer.tsx'), 'utf8');
  assert.match(source, /Solo se añaden a esta sesión; la rutina guardada no cambia/);
  assert.match(source, /setSessionItems\(prev => \[\.\.\.prev, item\]\)/);
  assert.match(source, /setLogs\(prev => \[\.\.\.prev, log\]\)/);
  assert.match(source, /Quitar de esta sesión/);
});
