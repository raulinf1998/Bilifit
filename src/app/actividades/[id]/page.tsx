'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity as ActivityIcon,
  ArrowLeft,
  Award,
  Camera,
  Compass,
  Download,
  Flag,
  Flame,
  Gauge,
  Globe,
  HeartPulse,
  Image as ImageIcon,
  Link2,
  Loader2,
  Mountain,
  PauseCircle,
  Plus,
  Save,
  Scissors,
  Sparkles,
  Thermometer,
  Timer,
  Trash2,
  X,
  Zap,
  ZoomIn,
} from 'lucide-react';
import ActivityMap from '@/components/ActivityMap';
import { restLapKey } from '@/lib/manual-rest';
import { computeRetainedKmSplits } from '@/lib/rest-splits';
import { computeBestEfforts, computeHeartRateZones, computePaceZones, computeTerrainBreakdown } from '@/lib/analytics';
import ActivityDurationInput from '@/components/ActivityDurationInput';
import { activityLocalDate, replaceActivityLocalDate } from '@/lib/activity-date';
import { buildDefaultActivityTitleForDate, hasConcreteActivityName } from '@/lib/activity-naming';
import { parseActivityDuration, splitActivityDuration } from '@/lib/activity-duration';
import { PowerZonesChart, TelemetryChart, ZoneBarsChart } from '@/components/Charts';
import ImageLightboxModal from '@/components/ImageLightboxModal';
import { SportBadge } from '@/components/SportBadge';
import { TogetherBadge, TogetherToggleButton } from '@/components/TogetherControl';
import { uploadExerciseOrWorkoutImage } from '@/lib/client-image';
import {
  calculateStrengthSetVolumeKg,
  isSingleDumbbellByDefault,
  resolveIsPerDumbbell,
} from '@/lib/home-workouts';
import {
  previewActivityTrim,
  resolveTrimSpecFromInput,
  type TrimInputSpec,
  type TrimMode,
  type TrimUnit,
} from '@/lib/activity-trim';
import {
  defaultMapLayerForSport,
  defaultSubSportForSport,
  formatDistanceKm,
  formatDuration,
  formatDurationClock,
  formatPaceMinKm,
  formatSpeedKmh,
  getCogganPowerZones,
  computePowerCurve,
  getEffectiveAvgSpeedMs,
  getEffectiveDistanceMeters,
  getEffectiveDurationSec,
  sportColor,
} from '@/lib/metrics';
import { isMyWhooshContext, MYWHOOSH_WORLDS, resolveMyWhooshWorldForActivity } from '@/lib/mywhoosh-maps';
import { decodePolyline, encodePolyline } from '@/lib/polyline';
import type {
  ActivityDetail,
  ActivityLap,
  ActivityPoint,
  AthleteProfile,
  Exercise,
  GearItem,
  SportType,
  StrengthSetLog,
} from '@/types';

type AnalysisTab = 'splits' | 'efforts' | 'zones' | 'terrain';

interface DraftStrengthExercise {
  exerciseId: string;
  exerciseName: string;
  equipmentUsed: string[];
  perDumbbell: boolean;
  sets: Array<{
    repsText: string;
    weightText: string;
    isTimed: boolean;
  }>;
}

function parseDecimalInput(raw: string): number {
  const normalized = raw.replace(',', '.').trim();
  if (!normalized) return 0;
  const n = Number(normalized);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function parsePositiveIntInput(raw: string): number {
  const n = Number(raw.replace(/[^\d]/g, ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
}

function buildDraftStrengthFromLogs(
  logs: StrengthSetLog[] | undefined,
  perDumbbellLookup: Record<string, boolean>
): DraftStrengthExercise[] {
  return (logs ?? [])
    .map((ex) => {
      const cleanSets = (ex.sets ?? []).filter((s) => s.completed !== false);
      return {
        exerciseId: ex.exerciseId,
        exerciseName: ex.exerciseName,
        equipmentUsed: ex.equipmentUsed ?? [],
        perDumbbell: resolveIsPerDumbbell(ex, perDumbbellLookup[ex.exerciseId]),
        sets: cleanSets.map((s) => {
          const isTimed = Boolean(s.durationSec && s.durationSec > 0);
          return {
            repsText: String(isTimed ? s.durationSec : s.reps),
            weightText: s.weightKg > 0 ? String(s.weightKg) : '',
            isTimed,
          };
        }),
      };
    })
    .filter((ex) => ex.sets.length > 0);
}

export default function ActivityDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [activity, setActivity] = useState<ActivityDetail | null>(null);
  const [profile, setProfile] = useState<AthleteProfile | null>(null);
  const [gear, setGear] = useState<GearItem[]>([]);
  const [hoverPoint, setHoverPoint] = useState<ActivityPoint | null>(null);
  const [highlightPolyline, setHighlightPolyline] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Altitud estimada desde el GPS (relojes sin barómetro)
  const [elevationBusy, setElevationBusy] = useState(false);
  const [elevationNotice, setElevationNotice] = useState<{ tone: 'ok' | 'warn'; text: string } | null>(null);

  const [title, setTitle] = useState('');
  const [activityDate, setActivityDate] = useState('');
  const [sport, setSport] = useState<SportType>('running');
  const [worldName, setWorldName] = useState('');
  const [gearId, setGearId] = useState('');
  const [rpe, setRpe] = useState(6);
  const [duration, setDuration] = useState(() => splitActivityDuration(0));
  const [doneTogether, setDoneTogether] = useState(false);
  const [togglingTogether, setTogglingTogether] = useState(false);
  const [togglingPaused, setTogglingPaused] = useState(false);
  const [showRestPanel, setShowRestPanel] = useState(false);
  const [savingRests, setSavingRests] = useState(false);
  const [restError, setRestError] = useState<string | null>(null);
  const [description, setDescription] = useState('');

  // Tabs análisis profundo
  const [activeTab, setActiveTab] = useState<AnalysisTab>('splits');
  const [splitView, setSplitView] = useState<'km' | 'laps'>('km');
  const [selectedLapNum, setSelectedLapNum] = useState<number | null>(null);

  // Recorte / Trim de actividad
  const [showTrimPanel, setShowTrimPanel] = useState(false);
  const [trimMode, setTrimMode] = useState<TrimMode>('end');
  const [trimUnit, setTrimUnit] = useState<TrimUnit>('km');
  const [trimStartKm, setTrimStartKm] = useState(0);
  const [trimEndKm, setTrimEndKm] = useState(0);
  const [trimStartSec, setTrimStartSec] = useState(0);
  const [trimEndSec, setTrimEndSec] = useState(0);
  const [trimBusy, setTrimBusy] = useState(false);
  const [trimError, setTrimError] = useState<string | null>(null);
  const [trimNotice, setTrimNotice] = useState<string | null>(null);

  // Creador de segmentos
  const [showSegmentCreator, setShowSegmentCreator] = useState(false);
  const [segName, setSegName] = useState('');
  const [segCategory, setSegCategory] = useState<'climb' | 'sprint' | 'flat' | 'custom'>('climb');
  const [segStartKm, setSegStartKm] = useState(0);
  const [segEndKm, setSegEndKm] = useState(1);
  const [segStatus, setSegStatus] = useState<string | null>(null);
  const [segBusy, setSegBusy] = useState(false);

  // Imágenes y metadatos de actividad y ejercicios
  const [allExercises, setAllExercises] = useState<Exercise[]>([]);
  const [exerciseImageMap, setExerciseImageMap] = useState<Record<string, string | null | undefined>>({});
  const [exercisePerDumbbellMap, setExercisePerDumbbellMap] = useState<Record<string, boolean>>({});
  const [draftStrength, setDraftStrength] = useState<DraftStrengthExercise[]>([]);
  const [addExerciseId, setAddExerciseId] = useState('');
  const editSectionRef = useRef<HTMLFormElement | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [showPhotoUrlInput, setShowPhotoUrlInput] = useState(false);
  const [photoUrlDraft, setPhotoUrlDraft] = useState('');
  const activityPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const [lightbox, setLightbox] = useState<{
    exerciseId?: string;
    imageUrl: string | null | undefined;
    title: string;
    subtitle?: string;
    canEdit?: boolean;
  } | null>(null);

  const loadAll = useCallback(async () => {
    const [actRes, profRes, gearRes, exRes] = await Promise.all([
      fetch(`/api/activities/${params.id}`).then((r) => (r.ok ? r.json() : null)),
      fetch('/api/profile').then((r) => r.json()),
      fetch('/api/gear').then((r) => r.json()),
      fetch('/api/exercises').then((r) => (r.ok ? r.json() : null)),
    ]);
    let nextPerDbMap: Record<string, boolean> = {};
    if (exRes?.exercises) {
      const exList = exRes.exercises as Exercise[];
      setAllExercises(exList);
      const map: Record<string, string | null | undefined> = {};
      const perDbMap: Record<string, boolean> = {};
      for (const ex of exList) {
        map[ex.id] = ex.imageUrl ?? null;
        perDbMap[ex.id] = Boolean(ex.perDumbbell);
      }
      nextPerDbMap = perDbMap;
      setExerciseImageMap(map);
      setExercisePerDumbbellMap(perDbMap);
      if (exList.length > 0) {
        setAddExerciseId((prev) => prev || exList[0].id);
      }
    }
    if (actRes?.activity) {
      setActivity(actRes.activity);
      setTitle(actRes.activity.title);
      setActivityDate(activityLocalDate(actRes.activity.startedAt));
      setSport(actRes.activity.sport);
      setWorldName(actRes.activity.worldName ?? '');
      setGearId(actRes.activity.gearId ?? '');
      setRpe(actRes.activity.rpe ?? 6);
      setDoneTogether(Boolean(actRes.activity.doneTogether));
      setDescription(actRes.activity.description ?? '');
      setDraftStrength(buildDraftStrengthFromLogs(actRes.activity.strengthLogs, nextPerDbMap));
      const distKm = Number(((actRes.activity.distanceMeters || 1000) / 1000).toFixed(2));
      setSegStartKm(0);
      setSegEndKm(Math.min(distKm, Math.max(0.5, Number((distKm * 0.4).toFixed(2)))));
      const actLaps = (actRes.activity.laps ?? []) as ActivityLap[];
      const hasCustomLaps = actLaps.some(
        (l) =>
          l.trigger === 'segment' ||
          l.trigger === 'manual' ||
          l.trigger === 'split' ||
          (l.name && !/^vuelta\s+\d+$/i.test(l.name.trim()))
      );
      const kmSplitsLen = actRes.activity.kmSplits?.length ?? 0;
      if (hasCustomLaps || actLaps.length > 1 || (kmSplitsLen === 0 && actLaps.length > 0)) {
        setSplitView('laps');
      } else {
        setSplitView('km');
      }
      setSelectedLapNum(null);
    }
    setProfile(profRes?.profile ?? null);
    setGear(gearRes?.gear ?? []);
  }, [params.id]);

  useEffect(() => {
    loadAll();
    const onReload = () => loadAll();
    window.addEventListener('bilifit:activities-reloaded', onReload);
    return () => window.removeEventListener('bilifit:activities-reloaded', onReload);
  }, [loadAll]);

  const draftVolumeKg = useMemo(() => {
    let total = 0;
    for (const ex of draftStrength) {
      for (const s of ex.sets) {
        const weightKg = parseDecimalInput(s.weightText);
        const repsVal = parsePositiveIntInput(s.repsText);
        total += calculateStrengthSetVolumeKg(
          {
            reps: s.isTimed ? 1 : repsVal,
            ...(s.isTimed ? { durationSec: Math.max(1, repsVal) } : {}),
            weightKg,
          },
          ex.perDumbbell
        );
      }
    }
    return Math.round(total);
  }, [draftStrength]);

  function openEditMode(scrollToEditor = false) {
    if (activity) {
      setTitle(activity.title);
      setActivityDate(activityLocalDate(activity.startedAt));
      setSport(activity.sport);
      setWorldName(activity.worldName ?? '');
      setGearId(activity.gearId ?? '');
      setRpe(activity.rpe ?? 6);
      setDoneTogether(Boolean(activity.doneTogether));
      setDescription(activity.description ?? '');
      setDuration(splitActivityDuration(activity.durationSec));
      setDraftStrength(buildDraftStrengthFromLogs(activity.strengthLogs, exercisePerDumbbellMap));
    }
    setSaveError(null);
    setEditing(true);
    if (scrollToEditor) {
      window.setTimeout(() => {
        editSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    }
  }

  function handleDraftChangeExercise(exIdx: number, nextExerciseId: string) {
    const meta = allExercises.find((e) => e.id === nextExerciseId);
    if (!meta) return;
    setDraftStrength((prev) =>
      prev.map((item, i) =>
        i === exIdx
          ? {
              ...item,
              exerciseId: meta.id,
              exerciseName: meta.name,
              equipmentUsed: meta.requiredEquipment,
              perDumbbell: Boolean(meta.perDumbbell),
            }
          : item
      )
    );
  }

  function handleDraftAddExercise() {
    const meta = allExercises.find((e) => e.id === addExerciseId) ?? allExercises[0];
    if (!meta) return;
    const isTimed = /\bseg\b/i.test(meta.defaultReps);
    const numMatch = meta.defaultReps.match(/\d+/);
    const defaultVal = numMatch ? numMatch[0] : '10';
    const setsCount = Math.max(1, meta.defaultSets || 3);
    setDraftStrength((prev) => [
      ...prev,
      {
        exerciseId: meta.id,
        exerciseName: meta.name,
        equipmentUsed: meta.requiredEquipment,
        perDumbbell: Boolean(meta.perDumbbell),
        sets: Array.from({ length: setsCount }, () => ({
          repsText: defaultVal,
          weightText: '',
          isTimed,
        })),
      },
    ]);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const durationSec = parseActivityDuration(duration);
    if (durationSec === null || (durationSec < 1 && durationSec !== activity?.durationSec)) {
      setSaveError('Introduce una duración válida entre 1 segundo y 7 días.');
      return;
    }
    const startedAt = activity ? replaceActivityLocalDate(activity.startedAt, activityDate) : null;
    if (!startedAt) { setSaveError('Introduce una fecha de actividad válida.'); return; }
    setSavingEdit(true);
    setSaveError(null);
    const includeStrength =
      sport === 'strength' || (activity?.strengthLogs?.length ?? 0) > 0 || draftStrength.length > 0;
    const serializedLogs: StrengthSetLog[] | undefined = includeStrength
      ? draftStrength
          .map((ex) => ({
            exerciseId: ex.exerciseId,
            exerciseName: ex.exerciseName,
            equipmentUsed: ex.equipmentUsed,
            perDumbbell: ex.perDumbbell,
            sets: ex.sets.map((s) => {
              const repsNum = parsePositiveIntInput(s.repsText);
              const weightKg = parseDecimalInput(s.weightText);
              return {
                reps: s.isTimed ? 1 : repsNum,
                ...(s.isTimed ? { durationSec: Math.max(1, repsNum) } : {}),
                weightKg,
                completed: true,
              };
            }),
          }))
          .filter((ex) => ex.sets.length > 0)
      : undefined;

    try {
      const res = await fetch(`/api/activities/${params.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: activity && activityDate !== activityLocalDate(activity.startedAt) && title === activity.title && !hasConcreteActivityName(title)
            ? buildDefaultActivityTitleForDate(sport, activityDate) : title,
          sport,
          ...(activity && startedAt !== new Date(activity.startedAt).toISOString() ? { startedAt } : {}),
          ...(activity && sport !== activity.sport ? { subSport: defaultSubSportForSport(sport) } : {}),
          worldName: sport === 'mywhoosh' || worldName ? worldName || null : null,
          gearId: gearId || null,
          rpe,
          doneTogether,
          description,
          // No modificar una duración importada si no se ha cambiado.
          ...(activity && durationSec !== activity.durationSec ? { durationSec } : {}),
          ...(serializedLogs !== undefined ? { strengthLogs: serializedLogs } : {}),
        }),
      });
      if (res.ok) {
        await loadAll();
        setEditing(false);
      } else {
        const data = await res.json().catch(() => null);
        setSaveError(data?.error || 'No se pudieron guardar los cambios');
      }
    } catch {
      setSaveError('Error de conexión al guardar los cambios');
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleToggleTogether() {
    if (!activity) return;
    const nextVal = !Boolean(activity.doneTogether);
    setTogglingTogether(true);
    setActivity((prev) => (prev ? { ...prev, doneTogether: nextVal } : prev));
    setDoneTogether(nextVal);
    try {
      const res = await fetch(`/api/activities/${params.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ doneTogether: nextVal }),
      });
      if (!res.ok) {
        await loadAll();
      }
    } finally {
      setTogglingTogether(false);
    }
  }

  async function handleRecomputeElevation() {
    if (!activity) return;
    setElevationBusy(true);
    setElevationNotice(null);
    try {
      const res = await fetch(`/api/activities/${activity.id}/elevation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Si ya estaba estimado por mapa, el botón es "Volver a estimar": pedimos dato
        // fresco al modelo del terreno en vez de la caché local.
        body: JSON.stringify({ refresh: activity.extras?.elevationSource === 'map' }),
      });
      const data = (await res.json().catch(() => null)) as {
        message?: string;
        error?: string;
        result?: {
          status?: string;
          reason?: string;
          gain?: number;
          loss?: number;
          samples?: number;
          maxEle?: number;
          minEle?: number;
          fromCache?: number;
        };
      } | null;

      if (!res.ok) {
        setElevationNotice({ tone: 'warn', text: data?.error || 'No se pudo estimar la altitud con el GPS' });
        return;
      }
      const r = data?.result;
      if (r?.status === 'skipped') {
        // 'ya_estimada' no es un problema: el perfil ya está puesto, sólo se ha pedido
        // calcularlo dos veces seguidas.
        setElevationNotice({
          tone: r.reason === 'ya_estimada' ? 'ok' : 'warn',
          text: data?.message || 'Esta salida no necesita estimar la altitud',
        });
        return;
      }
      setElevationNotice({
        tone: 'ok',
        text: `Desnivel estimado desde el GPS: +${r?.gain ?? 0} / -${r?.loss ?? 0} m (cota ${r?.minEle ?? '-'}–${r?.maxEle ?? '-'} m) usando ${r?.samples ?? 0} puntos del mapa${r?.fromCache ? `, ${r.fromCache} ya en caché` : ''}.`,
      });
      await loadAll();
    } catch {
      setElevationNotice({ tone: 'warn', text: 'Error de conexión con el servicio de elevaciones' });
    } finally {
      setElevationBusy(false);
    }
  }

  async function handleTogglePausedTime() {
    if (!activity) return;
    const nextVal = !Boolean(activity.excludePausedTime);
    setTogglingPaused(true);
    setActivity((prev) => (prev ? { ...prev, excludePausedTime: nextVal } : prev));
    try {
      const res = await fetch(`/api/activities/${params.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ excludePausedTime: nextVal }),
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.activity) setActivity(data.activity);
      } else {
        await loadAll();
      }
    } finally {
      setTogglingPaused(false);
    }
  }

  async function toggleRestLap(key: string, checked: boolean) {
    if (!activity || savingRests) return;
    const keys = activity.excludedLapKeys ?? [];
    const next = checked ? [...keys, key] : keys.filter((k) => k !== key);
    setSavingRests(true);
    setRestError(null);
    try {
      const res = await fetch(`/api/activities/${params.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ excludedLapKeys: next }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo guardar la selección.');
      setActivity(data.activity);
      setShowTrimPanel(false);
      setHighlightPolyline(null);
      setSelectedLapNum(null);
    } catch (err) {
      setRestError(err instanceof Error ? err.message : 'No se pudo guardar la selección.');
    } finally { setSavingRests(false); }
  }

  function openTrimPanel() {
    if (!activity) return;
    const totalKm = Math.max(0.1, Number(((activity.distanceMeters || 0) / 1000).toFixed(2)));
    const totalSec = Math.max(10, activity.durationSec || 60);
    const useKm = activity.distanceMeters >= 200;
    setTrimUnit(useKm ? 'km' : 'sec');
    setTrimMode('end');
    setTrimStartKm(Number(Math.min(totalKm * 0.1, 0.5).toFixed(2)));
    setTrimEndKm(Number((totalKm * 0.85).toFixed(2)));
    setTrimStartSec(Math.min(Math.round(totalSec * 0.1), 60));
    setTrimEndSec(Math.round(totalSec * 0.85));
    setTrimError(null);
    setTrimNotice(null);
    setShowTrimPanel(true);
  }

  function handleSelectTrimMode(nextMode: TrimMode) {
    if (!activity) return;
    const totalKm = Math.max(0.1, Number(((activity.distanceMeters || 0) / 1000).toFixed(2)));
    const totalSec = Math.max(10, activity.durationSec || 60);
    setTrimMode(nextMode);
    setTrimError(null);
    if (nextMode === 'start') {
      setTrimStartKm(Number((totalKm * 0.15).toFixed(2)));
      setTrimStartSec(Math.round(totalSec * 0.15));
    } else if (nextMode === 'end') {
      setTrimEndKm(Number((totalKm * 0.85).toFixed(2)));
      setTrimEndSec(Math.round(totalSec * 0.85));
    } else if (nextMode === 'middle') {
      setTrimStartKm(Number((totalKm * 0.35).toFixed(2)));
      setTrimEndKm(Number((totalKm * 0.65).toFixed(2)));
      setTrimStartSec(Math.round(totalSec * 0.35));
      setTrimEndSec(Math.round(totalSec * 0.65));
    } else {
      setTrimStartKm(Number((totalKm * 0.1).toFixed(2)));
      setTrimEndKm(Number((totalKm * 0.9).toFixed(2)));
      setTrimStartSec(Math.round(totalSec * 0.1));
      setTrimEndSec(Math.round(totalSec * 0.9));
    }
  }

  const currentTrimInput: TrimInputSpec = useMemo(
    () => ({
      mode: trimMode,
      unit: trimUnit,
      fromKm: trimUnit === 'km' ? trimStartKm : undefined,
      toKm: trimUnit === 'km' ? trimEndKm : undefined,
      fromSec: trimUnit === 'sec' ? trimStartSec : undefined,
      toSec: trimUnit === 'sec' ? trimEndSec : undefined,
    }),
    [trimMode, trimUnit, trimStartKm, trimEndKm, trimStartSec, trimEndSec]
  );

  const trimPreviewResult = useMemo(() => {
    if (!showTrimPanel || !activity) return { preview: null, error: null as string | null };
    try {
      const spec = resolveTrimSpecFromInput(activity.points, currentTrimInput);
      const fallbackRatio =
        activity.durationSec > 0 && activity.movingTimeSec > 0
          ? Math.min(1, activity.movingTimeSec / activity.durationSec)
          : 1;
      const preview = previewActivityTrim(activity.points, activity.sport, spec, fallbackRatio);
      if (!preview.valid) {
        return { preview: null, error: preview.error || 'Ajusta el rango de recorte' };
      }
      return { preview, error: null as string | null };
    } catch (err) {
      return {
        preview: null,
        error: err instanceof Error ? err.message : 'Ajusta el rango de recorte',
      };
    }
  }, [showTrimPanel, activity, currentTrimInput]);

  async function handleConfirmTrim() {
    if (!activity || !trimPreviewResult.preview) return;
    setTrimBusy(true);
    setTrimError(null);
    try {
      const res = await fetch(`/api/activities/${activity.id}/trim`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(currentTrimInput),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setTrimError(data?.error || 'No se pudo recortar la actividad');
        return;
      }
      setShowTrimPanel(false);
      setHighlightPolyline(null);
      setSelectedLapNum(null);
      setTrimNotice(
        `Actividad recortada: se eliminaron ${(trimPreviewResult.preview.removedDistanceMeters / 1000).toFixed(2)} km y ${formatDuration(trimPreviewResult.preview.removedDurationSec)}.`
      );
      await loadAll();
    } catch {
      setTrimError('Error de conexión al recortar la actividad');
    } finally {
      setTrimBusy(false);
    }
  }

  function encodeLapSegmentPolyline(lap: ActivityLap): string | null {
    if (!activity || activity.points.length < 2) return null;
    const gpsPts = activity.points.filter(
      (p): p is ActivityPoint & { lat: number; lon: number } =>
        typeof p.lat === 'number' && typeof p.lon === 'number'
    );
    if (gpsPts.length < 2) return null;
    const startD = lap.startDistM;
    const endD = lap.endDistM;
    let slice = gpsPts.filter((p) => {
      const d = p.dist ?? -1;
      return d >= startD - 15 && d <= endD + 15;
    });
    if (slice.length < 2 && activity.distanceMeters > 0) {
      const i0 = Math.max(0, Math.floor((startD / activity.distanceMeters) * (gpsPts.length - 1)));
      const i1 = Math.min(gpsPts.length - 1, Math.ceil((endD / activity.distanceMeters) * (gpsPts.length - 1)));
      slice = gpsPts.slice(i0, i1 + 1);
    }
    if (slice.length < 2) return null;
    return encodePolyline(slice.map((p) => [p.lat, p.lon] as [number, number]));
  }

  function handleSelectLap(lap: ActivityLap) {
    if (selectedLapNum === lap.lapNumber) {
      setSelectedLapNum(null);
      setHighlightPolyline(null);
      return;
    }
    const poly = encodeLapSegmentPolyline(lap);
    setSelectedLapNum(lap.lapNumber);
    if (poly) setHighlightPolyline(poly);
  }

  async function handleDelete() {
    await fetch(`/api/activities/${params.id}`, { method: 'DELETE' });
    router.push('/actividades');
  }

  async function handleAutoDetectClimbs() {
    if (!activity) return;
    setSegBusy(true);
    setSegStatus(null);
    try {
      const res = await fetch('/api/segments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ activityId: activity.id, autoDetectClimbs: true }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSegStatus(data.error || 'Error detectando subidas');
      } else if (data.created?.length > 0) {
        setSegStatus(
          `Se crearon ${data.created.length} segmentos de subida y se detectaron ${data.matchedEfforts ?? 0} pasadas históricas.`
        );
        await loadAll();
      } else {
        setSegStatus(data.message || 'No se encontraron puertos significativos (>45 m D+ y >3%).');
      }
    } finally {
      setSegBusy(false);
    }
  }

  async function handleCreateCustomSegment(e: React.FormEvent) {
    e.preventDefault();
    if (!activity) return;
    setSegBusy(true);
    setSegStatus(null);
    try {
      const res = await fetch('/api/segments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          activityId: activity.id,
          name: segName,
          category: segCategory,
          startDistM: Math.round(segStartKm * 1000),
          endDistM: Math.round(segEndKm * 1000),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSegStatus(data.error || 'Error creando segmento');
      } else {
        setSegStatus(`Segmento "${data.segment.name}" creado (${data.matchedEfforts} esfuerzos históricos enlazados).`);
        setSegName('');
        setShowSegmentCreator(false);
        await loadAll();
      }
    } finally {
      setSegBusy(false);
    }
  }

  const worldInfo = useMemo(() => {
    if (!activity) return null;
    const coords: Array<[number, number]> = activity.points.some(
      (p) => typeof p.lat === 'number' && typeof p.lon === 'number'
    )
      ? activity.points
          .filter((p): p is ActivityPoint & { lat: number; lon: number } => typeof p.lat === 'number' && typeof p.lon === 'number')
          .map((p) => [p.lat, p.lon])
      : activity.polyline
        ? decodePolyline(activity.polyline)
        : [];
    const deviceName = activity.extras?.deviceName ?? null;
    const virtualCtx = isMyWhooshContext({
      sport: activity.sport,
      subSport: activity.subSport,
      worldName: activity.worldName,
      title: activity.title,
      deviceName,
    });
    if (!virtualCtx && coords.length === 0) return null;
    return resolveMyWhooshWorldForActivity({
      worldName: activity.worldName,
      title: activity.title,
      sport: activity.sport,
      subSport: activity.subSport,
      deviceName,
      coords,
    });
  }, [activity]);

  if (!activity) {
    return (
      <div className="space-y-4">
        <Link href="/actividades" className="inline-flex items-center gap-2 text-sm text-primary">
          <ArrowLeft className="h-4 w-4" /> Volver al historial
        </Link>
        <div className="card-surface p-8 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
          Cargando actividad...
        </div>
      </div>
    );
  }

  const manualRestsActive = activity.sport === 'running' && (activity.excludedLapKeys?.length ?? 0) > 0;
  const restChunks = manualRestsActive ? activity.retainedTelemetryChunks ?? null : null;
  const excludedLaps = (activity.laps ?? []).filter((lap, index) => activity.excludedLapKeys?.includes(restLapKey(lap, index)));
  const visibleLaps = manualRestsActive ? (restChunks ? activity.laps ?? [] : []).filter((lap, index) =>
    !activity.excludedLapKeys?.includes(restLapKey(lap, index)) &&
    !excludedLaps.some(rest => Math.min(lap.endDistM, rest.endDistM) > Math.max(lap.startDistM, rest.startDistM) + 1)
  ) : activity.laps ?? [];
  const visibleSplits = manualRestsActive ? computeRetainedKmSplits(restChunks ?? []) : activity.kmSplits ?? [];
  const filteredChunks = restChunks ?? [];
  const visibleEfforts = manualRestsActive ? [...new Map(filteredChunks.flatMap(c => computeBestEfforts(c, activity.sport)).sort((a, b) => a.durationSec - b.durationSec).map(e => [e.label, e] as const).reverse()).values()] : activity.bestEfforts ?? [];
  const visiblePowerCurve = manualRestsActive ? [...new Map(filteredChunks.flatMap(computePowerCurve).sort((a, b) => b.watts - a.watts).reverse().map(p => [p.label, p] as const)).values()] : activity.powerCurve ?? [];
  const mergeZones = (groups: import('@/types').ZoneBucket[][]) => {
    const byZone = new Map<string, import('@/types').ZoneBucket>();
    for (const group of groups) for (const z of group) { const prev = byZone.get(z.zone); byZone.set(z.zone, { ...z, seconds: z.seconds + (prev?.seconds ?? 0) }); }
    const total = [...byZone.values()].reduce((sum, z) => sum + z.seconds, 0);
    return [...byZone.values()].map(z => ({ ...z, percent: total ? Math.round(z.seconds * 100 / total) : 0 }));
  };
  const visibleHrZones = manualRestsActive ? mergeZones(profile ? filteredChunks.map(c => computeHeartRateZones(c, profile, false)) : []) : activity.hrZones ?? [];
  const visiblePaceZones = manualRestsActive ? mergeZones(filteredChunks.map(c => computePaceZones(c, activity.sport, false))) : activity.paceZones ?? [];
  const terrainMap = new Map<string, import('@/types').TerrainSplit>();
  if (manualRestsActive) for (const item of filteredChunks.flatMap(c => computeTerrainBreakdown(c, false))) {
    const prev = terrainMap.get(item.type); const durationSec = item.durationSec + (prev?.durationSec ?? 0); const distanceMeters = item.distanceMeters + (prev?.distanceMeters ?? 0);
    terrainMap.set(item.type, { ...item, durationSec, distanceMeters, avgSpeedMs: durationSec ? distanceMeters / durationSec : null });
  }
  const visibleTerrain = manualRestsActive ? [...terrainMap.values()] : activity.terrainBreakdown ?? [];
  const ftp = profile?.ftpWatts ?? 245;
  const weightKg = profile?.weightKg ?? 72;
  const isPaceSport =
    activity.sport === 'running' ||
    activity.sport === 'trail' ||
    activity.sport === 'mountain' ||
    activity.sport === 'walking';
  const hasGps =
    activity.points.some((p) => typeof p.lat === 'number' && typeof p.lon === 'number') ||
    Boolean(activity.polyline) ||
    Boolean(worldInfo);
  const powerZones = (manualRestsActive ? activity.manualRestSummary?.avgWatts : activity.avgWatts)
    ? manualRestsActive
      ? getCogganPowerZones(ftp).map((z, index) => ({ ...z, seconds: filteredChunks.reduce((sum, c) => sum + getCogganPowerZones(ftp, c, false)[index].seconds, 0) }))
      : getCogganPowerZones(ftp, activity.points, Boolean(activity.excludePausedTime))
    : null;
  const intensityFactor =
    activity.normalizedPower && ftp > 0 ? (activity.normalizedPower / ftp).toFixed(2) : null;
  const wKg = activity.avgWatts && weightKg > 0 ? (activity.avgWatts / weightKg).toFixed(2) : null;
  const extras = activity.extras ?? {};
  // Altitud: el reloj midió en algún punto? Si sí, esto no se toca — ni el botón
  // aparece. La excepción es el perfil que pusimos nosotros desde el mapa, que sí se
  // puede recalcular.
  const deviceElePoints = activity.points.reduce(
    (acc, p) => acc + (typeof p.ele === 'number' && p.ele !== 0 ? 1 : 0),
    0
  );
  // El botón sólo aparece donde de verdad falta el dato: ni una altitud en los puntos
  // y ningún desnivel en el resumen. O cuando el perfil es nuestro, y lo podemos rehacer.
  const canEstimateElevation =
    hasGps &&
    (extras.elevationSource === 'map' ||
      (deviceElePoints === 0 && activity.elevationGain <= 0 && activity.elevationLoss <= 0));
  const maxKm = Number(((activity.distanceMeters || 1000) / 1000).toFixed(2));
  const getSplitDurationSec = (sp: ActivityLap) =>
    !manualRestsActive && activity.excludePausedTime && sp.movingTimeSec > 0 ? sp.movingTimeSec : sp.durationSec;
  const getSplitSpeedMs = (sp: ActivityLap) => {
    const d = getSplitDurationSec(sp);
    if (sp.distanceMeters > 0 && d > 0) return sp.distanceMeters / d;
    return sp.avgSpeedMs ?? 0;
  };
  const bestSplitSpeed = visibleSplits.length
    ? Math.max(0.5, ...visibleSplits.map(getSplitSpeedMs))
    : 1;
  const effectiveDistanceMeters = getEffectiveDistanceMeters(activity);
  const effectiveDurationSec = getEffectiveDurationSec(activity);
  const effectiveAvgSpeedMs = getEffectiveAvgSpeedMs(activity);
  const pausedSec = Math.max(0, activity.durationSec - activity.movingTimeSec);
  const canTrimActivity =
    !manualRestsActive && (activity.points.length >= 4 || (activity.durationSec >= 15 && activity.distanceMeters >= 100));
  const canSwitchToKm = activity.distanceMeters >= 200;
  const totalDistKm = Math.max(0.1, Number(((activity.distanceMeters || 0) / 1000).toFixed(2)));
  const totalDurSec = Math.max(10, activity.durationSec || 60);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/actividades" className="inline-flex items-center gap-2 text-sm font-medium hover:underline">
          <ArrowLeft className="h-4 w-4" /> Volver a Actividades
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <TogetherToggleButton
            active={Boolean(activity.doneTogether)}
            busy={togglingTogether}
            onClick={handleToggleTogether}
          />
          {activity.durationSec > 0 && !manualRestsActive && (
            <button
              type="button"
              disabled={togglingPaused}
              onClick={handleTogglePausedTime}
              title={
                pausedSec > 0
                  ? `Tiempo parado detectado: ${formatDuration(pausedSec)}`
                  : 'Alternar entre tiempo total (transcurrido) y tiempo en movimiento'
              }
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors disabled:opacity-60 ${
                activity.excludePausedTime
                  ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                  : 'hover:bg-sunken'
              }`}
              style={!activity.excludePausedTime ? { borderColor: 'var(--border-subtle)' } : undefined}
            >
              <PauseCircle className="h-3.5 w-3.5" />
              {activity.excludePausedTime ? 'Tiempo parado excluido' : 'Excluir tiempo parado'}
              {pausedSec >= 5 && (
                <span className="opacity-75 tabular-nums">({formatDuration(pausedSec)})</span>
              )}
            </button>
          )}
          {activity.sport === 'running' && (
            <button type="button" onClick={() => setShowRestPanel((open) => !open)} aria-expanded={showRestPanel}
              className="inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold hover:bg-sunken"
              style={{ borderColor: 'var(--border-subtle)' }}>
              <PauseCircle className="h-3.5 w-3.5" />
              {manualRestsActive ? `Descansos seleccionados (${activity.excludedLapKeys?.length})` : 'Seleccionar descansos'}
            </button>
          )}
          {canTrimActivity && (
            <button
              type="button"
              onClick={() => (showTrimPanel ? setShowTrimPanel(false) : openTrimPanel())}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors ${
                showTrimPanel
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'hover:bg-sunken'
              }`}
              style={!showTrimPanel ? { borderColor: 'var(--border-subtle)' } : undefined}
            >
              <Scissors className="h-3.5 w-3.5" />
              {showTrimPanel ? 'Cerrar recorte' : 'Recortar'}
            </button>
          )}
          {hasGps && (
            <a
              href={`/api/activities/${activity.id}?format=gpx`}
              className="inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold hover:bg-sunken"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <Download className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" /> Descargar GPX
            </a>
          )}
          {canEstimateElevation && (
            <button
              type="button"
              disabled={elevationBusy}
              onClick={handleRecomputeElevation}
              title="Reconstruye la altitud y el desnivel desde las coordenadas GPS (para relojes sin barómetro, como haría Strava)"
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors disabled:opacity-60 ${
                extras.elevationSource === 'map'
                  ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                  : 'hover:bg-sunken'
              }`}
              style={extras.elevationSource !== 'map' ? { borderColor: 'var(--border-subtle)' } : undefined}
            >
              {elevationBusy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Mountain className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              )}
              {elevationBusy ? 'Estimando altitud...' : extras.elevationSource === 'map' ? 'Volver a estimar' : 'Desnivel desde GPS'}
            </button>
          )}
          <button
            type="button"
            onClick={() => (editing ? setEditing(false) : openEditMode())}
            className="rounded-xl border px-3.5 py-2 text-xs font-semibold hover:bg-sunken"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {editing ? 'Cerrar edición' : 'Editar'}
          </button>
          <button
            type="button"
            onClick={handleDelete}
            className="inline-flex items-center gap-1 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs font-semibold text-rose-700 dark:text-rose-400 hover:bg-rose-500/20"
          >
            <Trash2 className="h-3.5 w-3.5" /> Eliminar
          </button>
        </div>
      </div>

      {trimNotice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2">
          <span>{trimNotice}</span>
          <button type="button" onClick={() => setTrimNotice(null)} className="opacity-70 hover:opacity-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {activity.sport === 'running' && showRestPanel && (
        <section className="card-surface p-5 space-y-3" aria-label="Segmentos de descanso">
          <h2 className="text-base font-bold">Seleccionar segmentos de descanso</h2>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            Marca los segmentos del reloj que no quieres contar. Se descuentan su tiempo y distancia; la selección se guarda automáticamente. Mientras haya segmentos marcados, sustituye a la exclusión automática de tiempo parado.
          </p>
          {activity.laps && activity.laps.length > 0 ? (
            <div className="grid gap-2 sm:grid-cols-2">
              {activity.laps.map((lap, index) => {
                const key = restLapKey(lap, index);
                const checked = activity.excludedLapKeys?.includes(key) ?? false;
                return <label key={key} className="flex items-center gap-3 rounded-xl border p-3 text-sm" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-card-elevated)' }}>
                  <input type="checkbox" checked={checked} disabled={savingRests} onChange={(e) => void toggleRestLap(key, e.target.checked)} className="h-4 w-4 accent-primary" />
                  <span className="min-w-0"><span className="block font-semibold">{lap.name ?? `Segmento ${lap.lapNumber}`}</span><span className="text-xs tabular-nums" style={{ color: 'var(--text-muted)' }}>{formatDurationClock(lap.durationSec)} · {formatDistanceKm(lap.distanceMeters)}</span></span>
                </label>;
              })}
            </div>
          ) : <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>Esta actividad no tiene segmentos del reloj para seleccionar.</p>}
          {manualRestsActive && <p className="text-xs font-semibold text-primary">Descontado: {formatDurationClock(activity.manualRestDurationSec ?? 0)} · {formatDistanceKm(activity.manualRestDistanceMeters ?? 0)}. Desmarca todos para volver al botón de tiempo parado.</p>}
          {savingRests && <p role="status" className="text-xs">Guardando…</p>}
          {restError && <p role="alert" className="text-sm text-rose-500">{restError}</p>}
        </section>
      )}

      {elevationNotice && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs font-medium flex items-center justify-between gap-2 ${
            elevationNotice.tone === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
          }`}
          role="status"
        >
          <span>{elevationNotice.text}</span>
          <button
            type="button"
            onClick={() => setElevationNotice(null)}
            className="opacity-70 hover:opacity-100"
            aria-label="Cerrar aviso"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Header & KPIs principales */}
      <div className="card-surface p-6 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <SportBadge sport={activity.sport} subSport={activity.subSport} />
          {activity.doneTogether && <TogetherBadge />}
          {(activity.worldName || worldInfo) && (
            <span className="inline-flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-full bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border border-cyan-500/30">
              <Globe className="h-3 w-3" />
              Mundo Virtual: {worldInfo?.world.name ?? activity.worldName}
            </span>
          )}
          {extras.deviceName && (
            <span className="text-xs px-2.5 py-0.5 rounded-full bg-sunken text-ink2 border border-line">
              {extras.deviceName}
            </span>
          )}
          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {new Date(activity.startedAt).toLocaleString('es-ES')} · Origen:{' '}
            {activity.source === 'huawei'
              ? 'HUAWEI HEALTH'
              : activity.source === 'mywhoosh'
                ? 'MYWHOOSH DIRECTO'
                : activity.source.toUpperCase()}
          </span>
        </div>

        <h1 className="text-2xl sm:text-3xl font-bold">{activity.title}</h1>
        {activity.description && (
          <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            {activity.description}
          </p>
        )}

        {editing && (
          <form ref={editSectionRef} onSubmit={handleSave} className="pt-4 border-t grid grid-cols-1 sm:grid-cols-2 gap-4" style={{ borderColor: 'var(--border-subtle)' }}>
            <div>
              <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Título</label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full rounded-lg border px-3 py-2 text-sm"
                style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }}
              />
            </div>
            <div>
              <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Deporte</label>
              <select
                value={sport}
                onChange={(e) => setSport(e.target.value as SportType)}
                className="w-full rounded-lg border px-3 py-2 text-sm"
                style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }}
              >
                <option value="running">Correr</option>
                <option value="trail">Trail Running</option>
                <option value="mountain">Senderismo</option>
                <option value="walking">Caminar</option>
                <option value="mywhoosh">MyWhoosh / Bici Indoor</option>
                <option value="cycling">Ciclismo Exterior</option>
                <option value="strength">Fuerza en Casa</option>
              </select>
            </div>
            {(sport === 'mywhoosh' || Boolean(worldName)) && (
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Mundo Virtual MyWhoosh</label>
                <select
                  value={worldName}
                  onChange={(e) => setWorldName(e.target.value)}
                  className="w-full rounded-lg border px-3 py-2 text-sm"
                  style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <option value="">Auto-detectar por GPS / título</option>
                  {MYWHOOSH_WORLDS.map((w) => (
                    <option key={w.id} value={w.name}>
                      {w.name} ({w.regionLabel})
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Material asociado</label>
              <select
                value={gearId}
                onChange={(e) => setGearId(e.target.value)}
                className="w-full rounded-lg border px-3 py-2 text-sm"
                style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }}
              >
                <option value="">Sin material</option>
                {gear.map((g) => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="edit-activity-date" className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Fecha de realización</label>
              <input id="edit-activity-date" type="date" required value={activityDate} onChange={(e) => setActivityDate(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }} />
              <p className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>Se conserva la hora local, salvo ajustes por cambios de horario.</p>
            </div>
            <div>
              <ActivityDurationInput value={duration} onChange={setDuration} />
              <div className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>Ahora: {formatDurationClock(activity.durationSec)}</div>
            </div>
            <div>
              <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>RPE ({rpe}/10)</label>
              <input
                type="range"
                min={1}
                max={10}
                value={rpe}
                onChange={(e) => setRpe(Number(e.target.value))}
                className="w-full accent-primary mt-2"
              />
            </div>
            <div className="flex items-end pb-1">
              <TogetherToggleButton
                compact
                active={doneTogether}
                onClick={() => setDoneTogether((v) => !v)}
              />
            </div>
            <div className="sm:col-span-2">
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full rounded-lg border px-3 py-2 text-sm"
                style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }}
              />
            </div>

            {(sport === 'strength' || (activity.strengthLogs?.length ?? 0) > 0 || draftStrength.length > 0) && (
              <div
                className="sm:col-span-2 rounded-2xl border p-4 space-y-4"
                style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold">Ejercicios, Pesos y Repeticiones</h3>
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      Cambia ejercicios, añade o quita series y ajusta pesos o repeticiones.
                    </p>
                  </div>
                  <div className="text-xs font-semibold tabular-nums text-purple-600 dark:text-purple-300">
                    Volumen: {draftVolumeKg} kg
                  </div>
                </div>

                {draftStrength.length === 0 ? (
                  <div
                    className="rounded-xl border border-dashed p-4 text-center text-xs"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                  >
                    No hay ejercicios en este entreno. Añade uno abajo para registrarlo.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {draftStrength.map((ex, exIdx) => {
                      const hasKnownOption = allExercises.some((opt) => opt.id === ex.exerciseId);
                      const isDumbbellExercise =
                        ex.perDumbbell ||
                        ex.equipmentUsed.includes('dumbbells') ||
                        isSingleDumbbellByDefault(ex.exerciseId);
                      return (
                        <div
                          key={`${ex.exerciseId}-${exIdx}`}
                          className="rounded-xl border p-3.5 space-y-3"
                          style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex-1 min-w-[200px]">
                              <select
                                value={ex.exerciseId}
                                onChange={(e) => handleDraftChangeExercise(exIdx, e.target.value)}
                                aria-label={`Ejercicio ${exIdx + 1}`}
                                className="w-full rounded-lg border px-2.5 py-2 text-base sm:text-xs font-semibold"
                                style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }}
                              >
                                {!hasKnownOption && (
                                  <option value={ex.exerciseId}>{ex.exerciseName}</option>
                                )}
                                {allExercises.map((opt) => (
                                  <option key={opt.id} value={opt.id}>
                                    {opt.name}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {isDumbbellExercise && (
                                <label className="inline-flex items-center gap-1.5 text-[11px] font-medium cursor-pointer px-2 py-1 rounded-lg border" style={{ borderColor: 'var(--border-subtle)' }}>
                                  <input
                                    type="checkbox"
                                    checked={ex.perDumbbell}
                                    onChange={(e) =>
                                      setDraftStrength((prev) =>
                                        prev.map((item, i) =>
                                          i === exIdx ? { ...item, perDumbbell: e.target.checked } : item
                                        )
                                      )
                                    }
                                    className="accent-purple-500"
                                  />
                                  <span>Por mancuerna (×2)</span>
                                </label>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  setDraftStrength((prev) => prev.filter((_, i) => i !== exIdx))
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 min-h-[34px]"
                                title="Eliminar ejercicio"
                              >
                                <Trash2 className="h-3.5 w-3.5" /> Quitar
                              </button>
                            </div>
                          </div>

                          <div className="space-y-2">
                            {ex.sets.map((s, setIdx) => (
                              <div
                                key={setIdx}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-2"
                                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-card-elevated)' }}
                              >
                                <span className="text-xs font-bold w-14 shrink-0" style={{ color: 'var(--text-secondary)' }}>
                                  Serie {setIdx + 1}
                                </span>

                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="number"
                                    min={0}
                                    inputMode="numeric"
                                    aria-label={`${ex.exerciseName} serie ${setIdx + 1} ${s.isTimed ? 'segundos' : 'repeticiones'}`}
                                    value={s.repsText}
                                    onChange={(e) =>
                                      setDraftStrength((prev) =>
                                        prev.map((item, i) =>
                                          i === exIdx
                                            ? {
                                                ...item,
                                                sets: item.sets.map((st, j) =>
                                                  j === setIdx ? { ...st, repsText: e.target.value } : st
                                                ),
                                              }
                                            : item
                                        )
                                      )
                                    }
                                    className="w-16 rounded-lg border px-2 py-1.5 text-base sm:text-xs font-semibold text-center tabular-nums"
                                    style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
                                  />
                                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                    {s.isTimed ? 'seg' : 'reps'}
                                  </span>
                                </div>

                                <div className="flex items-center gap-1.5">
                                  <input
                                    type="number"
                                    min={0}
                                    step="any"
                                    inputMode="decimal"
                                    placeholder={ex.perDumbbell ? 'kg c/u' : '0'}
                                    aria-label={`${ex.exerciseName} serie ${setIdx + 1} ${ex.perDumbbell ? 'peso por mancuerna en kg' : 'peso en kg'}`}
                                    value={s.weightText}
                                    onChange={(e) =>
                                      setDraftStrength((prev) =>
                                        prev.map((item, i) =>
                                          i === exIdx
                                            ? {
                                                ...item,
                                                sets: item.sets.map((st, j) =>
                                                  j === setIdx ? { ...st, weightText: e.target.value } : st
                                                ),
                                              }
                                            : item
                                        )
                                      )
                                    }
                                    className="w-20 rounded-lg border px-2 py-1.5 text-base sm:text-xs font-semibold text-center tabular-nums"
                                    style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
                                  />
                                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                    {ex.perDumbbell ? 'kg c/u' : 'kg'}
                                  </span>
                                </div>

                                <button
                                  type="button"
                                  onClick={() =>
                                    setDraftStrength((prev) =>
                                      prev
                                        .map((item, i) =>
                                          i === exIdx
                                            ? { ...item, sets: item.sets.filter((_, j) => j !== setIdx) }
                                            : item
                                        )
                                        .filter((item) => item.sets.length > 0)
                                    )
                                  }
                                  className="h-9 w-9 shrink-0 rounded-lg border flex items-center justify-center text-rose-500 hover:bg-rose-500/15"
                                  style={{ borderColor: 'var(--border-subtle)' }}
                                  title="Eliminar serie"
                                  aria-label={`Eliminar serie ${setIdx + 1}`}
                                >
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            ))}
                          </div>

                          <div className="flex justify-end">
                            <button
                              type="button"
                              onClick={() =>
                                setDraftStrength((prev) =>
                                  prev.map((item, i) => {
                                    if (i !== exIdx) return item;
                                    const last = item.sets[item.sets.length - 1] ?? {
                                      repsText: '10',
                                      weightText: '',
                                      isTimed: false,
                                    };
                                    return { ...item, sets: [...item.sets, { ...last }] };
                                  })
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium hover:bg-sunken min-h-[34px]"
                              style={{ borderColor: 'var(--border-subtle)' }}
                            >
                              <Plus className="h-3.5 w-3.5" /> Añadir serie
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {allExercises.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                    <select
                      value={addExerciseId}
                      onChange={(e) => setAddExerciseId(e.target.value)}
                      className="flex-1 min-w-[200px] rounded-lg border px-2.5 py-2 text-base sm:text-xs"
                      style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
                    >
                      {allExercises.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleDraftAddExercise}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 px-3.5 py-2 text-xs font-semibold text-white min-h-[38px]"
                    >
                      <Plus className="h-3.5 w-3.5" /> Añadir ejercicio
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2">
              {saveError ? <span className="text-xs text-rose-400">{saveError}</span> : <span />}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={savingEdit}
                  onClick={() => setEditing(false)}
                  className="rounded-xl border px-4 py-2 text-sm font-semibold hover:bg-sunken"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 disabled:opacity-60 px-4 py-2 text-sm font-semibold text-white"
                >
                  <Save className="h-4 w-4" /> {savingEdit ? 'Guardando...' : 'Guardar cambios'}
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Grid de métricas ampliado */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 pt-2">
          {activity.distanceMeters > 0 && (
            <div className="card-elevated p-3">
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Distancia</div>
              <div className="text-lg font-bold tabular-nums">{formatDistanceKm(effectiveDistanceMeters)}</div>
            </div>
          )}
          <div className="card-elevated p-3">
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {manualRestsActive ? 'Tiempo sin descansos' : activity.excludePausedTime ? 'Tiempo en mov.' : 'Tiempo total'}
            </div>
            <div className="text-lg font-bold tabular-nums">{formatDurationClock(effectiveDurationSec)}</div>
            {manualRestsActive && <div className="text-[10px] mt-0.5" style={{ color: 'var(--text-muted)' }}>Sin {formatDurationClock(activity.manualRestDurationSec ?? 0)} de descansos seleccionados</div>}
            {!manualRestsActive && pausedSec >= 5 && (
              <div className="text-[10px] tabular-nums mt-0.5" style={{ color: 'var(--text-muted)' }}>
                {activity.excludePausedTime
                  ? `Total: ${formatDurationClock(activity.durationSec)} · Excl. ${formatDurationClock(pausedSec)}`
                  : `Mov: ${formatDurationClock(activity.movingTimeSec)} · Parado: ${formatDurationClock(pausedSec)}`}
              </div>
            )}
          </div>
          {typeof effectiveAvgSpeedMs === 'number' && effectiveAvgSpeedMs > 0 && (
            <div className="card-elevated p-3">
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {isPaceSport ? 'Ritmo medio' : 'Vel. media'}
              </div>
              <div className="text-lg font-bold tabular-nums text-primary">
                {isPaceSport ? formatPaceMinKm(effectiveAvgSpeedMs) : formatSpeedKmh(effectiveAvgSpeedMs)}
              </div>
            </div>
          )}
          {!manualRestsActive && <>
          {typeof extras.gapSpeedMs === 'number' && extras.gapSpeedMs > 0 && isPaceSport && (
            <div className="card-elevated p-3">
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Ritmo GAP (llano)</div>
              <div className="text-lg font-bold tabular-nums text-amber-400">
                {formatPaceMinKm(extras.gapSpeedMs)}
              </div>
            </div>
          )}
          {(activity.elevationGain > 0 || extras.elevationSource === 'map') && (
            <div className="card-elevated p-3">
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Desnivel + / -
                {extras.elevationSource === 'map' && (
                  <span className="ml-1 text-[10px] text-cyan-600 dark:text-cyan-400" title={`Altitud estimada con ${extras.elevationSamples ?? '-'} puntos GPS contra el modelo del terreno`}>
                    · estimado por GPS
                  </span>
                )}
              </div>
              <div className="text-lg font-bold tabular-nums text-emerald-400">
                +{activity.elevationGain} / -{activity.elevationLoss ?? 0} m
              </div>
            </div>
          )}
          {typeof extras.maxEle === 'number' && (
            <div className="card-elevated p-3">
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Cota Máx / Mín</div>
              <div className="text-lg font-bold tabular-nums">
                {extras.maxEle} / {extras.minEle ?? '--'} m
              </div>
            </div>
          )}
          {typeof activity.avgHr === 'number' && activity.avgHr > 0 && (
            <div className="card-elevated p-3">
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>FC Media / Máx</div>
              <div className="text-lg font-bold tabular-nums text-rose-400">
                {activity.avgHr} / {activity.maxHr ?? '--'} ppm
              </div>
            </div>
          )}
          {typeof activity.avgWatts === 'number' && activity.avgWatts > 0 && (
            <div className="card-elevated p-3">
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Potencia / NP</div>
              <div className="text-lg font-bold tabular-nums text-cyan-400">
                {activity.avgWatts} / {activity.normalizedPower ?? activity.avgWatts} W
              </div>
            </div>
          )}
          {wKg && (
            <div className="card-elevated p-3">
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Relación W/kg</div>
              <div className="text-lg font-bold tabular-nums">{wKg} W/kg</div>
            </div>
          )}
          {intensityFactor && (
            <div className="card-elevated p-3">
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>IF · VI</div>
              <div className="text-lg font-bold tabular-nums">
                {intensityFactor}{extras.variabilityIndex ? ` · ${extras.variabilityIndex}` : ''}
              </div>
            </div>
          )}
          {typeof activity.avgCadence === 'number' && activity.avgCadence > 0 && (
            <div className="card-elevated p-3">
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Cadencia media</div>
              <div className="text-lg font-bold tabular-nums text-purple-400">
                {activity.avgCadence} {isPaceSport ? 'spm' : 'rpm'}
              </div>
            </div>
          )}
          {typeof extras.vamMh === 'number' && extras.vamMh > 0 && (
            <div className="card-elevated p-3">
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>VAM subida</div>
              <div className="text-lg font-bold tabular-nums text-emerald-400">{extras.vamMh} m/h</div>
            </div>
          )}
          {typeof extras.avgTemp === 'number' && (
            <div className="card-elevated p-3">
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Temperatura</div>
              <div className="text-lg font-bold tabular-nums text-amber-700 dark:text-amber-300">
                {extras.avgTemp} °C
              </div>
            </div>
          )}
          <div className="card-elevated p-3">
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Carga (TSS)</div>
            <div className="text-lg font-bold tabular-nums text-primary">{activity.tss}</div>
          </div>
          {typeof activity.calories === 'number' && activity.calories > 0 && (
            <div className="card-elevated p-3">
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Energía</div>
              <div className="text-lg font-bold tabular-nums">
                {activity.calories} kcal{extras.workKj ? ` · ${extras.workKj} kJ` : ''}
              </div>
            </div>
          )}
          {isPaceSport && typeof extras.steps === 'number' && extras.steps > 0 && (
            <div
              className="card-elevated p-3"
              title={
                extras.stepsEstimated
                  ? `Estimados a partir de ${
                      extras.stepsSource === 'zancada' ? 'la zancada media' : 'la cadencia grabada'
                    }: el archivo no traía el total de pasos del reloj`
                  : 'Pasos registrados por el reloj'
              }
            >
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Pasos{extras.stepsEstimated ? ' · est.' : ''}
              </div>
              <div className="text-lg font-bold tabular-nums">{extras.steps.toLocaleString('es-ES')}</div>
              <div className="text-[10px] tabular-nums" style={{ color: 'var(--text-muted)' }}>
                {effectiveDurationSec > 0
                  ? `${Math.round(extras.steps / (effectiveDurationSec / 60))} pasos/min`
                  : ''}
                {typeof extras.avgStrideLenM === 'number' && extras.avgStrideLenM > 0
                  ? ` · zancada ${extras.avgStrideLenM.toFixed(2)} m`
                  : ''}
              </div>
            </div>
          )}
          </>}
          {manualRestsActive && activity.manualRestSummary && (() => {
            const summary = activity.manualRestSummary;
            return <>
              {summary.elevationGain !== null && <div className="card-elevated p-3"><div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Desnivel + / − · est.</div><div className="text-lg font-bold tabular-nums text-emerald-400">+{summary.elevationGain} / -{summary.elevationLoss ?? 0} m</div></div>}
              {summary.maxEle !== null && <div className="card-elevated p-3"><div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Cota Máx / Mín</div><div className="text-lg font-bold tabular-nums">{summary.maxEle} / {summary.minEle ?? '--'} m</div></div>}
              {summary.avgHr !== null && <div className="card-elevated p-3"><div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>FC Media / Máx · est.</div><div className="text-lg font-bold tabular-nums text-rose-400">{summary.avgHr} / {summary.maxHr ?? '--'} ppm</div></div>}
              {summary.avgWatts !== null && <div className="card-elevated p-3"><div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Potencia media · est.</div><div className="text-lg font-bold tabular-nums">{summary.avgWatts} W</div></div>}
              {summary.avgCadence !== null && <div className="card-elevated p-3"><div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Cadencia media · est.</div><div className="text-lg font-bold tabular-nums">{summary.avgCadence} spm</div></div>}
              {summary.avgTemp !== null && <div className="card-elevated p-3"><div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Temperatura media · est.</div><div className="text-lg font-bold tabular-nums">{summary.avgTemp} °C</div></div>}
              <div className="card-elevated p-3"><div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Carga (TSS) · est.</div><div className="text-lg font-bold tabular-nums text-primary">{summary.tss}</div></div>
              {summary.calories !== null && <div className="card-elevated p-3"><div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Energía</div><div className="text-lg font-bold tabular-nums">{summary.calories} kcal</div></div>}
              {summary.steps !== null && <div className="card-elevated p-3"><div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Pasos · est.</div><div className="text-lg font-bold tabular-nums">{summary.steps.toLocaleString('es-ES')}</div></div>}
            </>;
          })()}
          {manualRestsActive && <p className="col-span-full text-xs" style={{ color: 'var(--text-muted)' }}>Las métricas sin datos suficientes para recalcularlas no se muestran. Las estimaciones utilizan únicamente los tramos conservados.</p>}
          {typeof activity.totalVolumeKg === 'number' && activity.totalVolumeKg > 0 && (
            <div className="card-elevated p-3">
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Volumen fuerza</div>
              <div className="text-lg font-bold tabular-nums text-purple-400">{activity.totalVolumeKg} kg</div>
            </div>
          )}
        </div>
      </div>

      {/* Panel interactivo de Recorte / Edición de traza */}
      {showTrimPanel && (
        <div className="card-surface p-5 space-y-4 border-amber-500/30">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold flex items-center gap-2">
                <Scissors className="h-4 w-4 text-amber-400" />
                Recortar Actividad (inicio, final o tramo intermedio)
              </h2>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                El mapa muestra en <strong className="text-emerald-400">verde</strong> la parte que se conserva y en{' '}
                <strong className="text-rose-400">rojo discontinuo</strong> los tramos que se eliminarán.
              </p>
            </div>
            {canSwitchToKm && (
              <div className="inline-flex rounded-lg border overflow-hidden text-xs" style={{ borderColor: 'var(--border-subtle)' }}>
                <button
                  type="button"
                  onClick={() => setTrimUnit('km')}
                  className={`px-3 py-1 font-medium ${trimUnit === 'km' ? 'bg-primary text-onprimary' : ''}`}
                >
                  Distancia (km)
                </button>
                <button
                  type="button"
                  onClick={() => setTrimUnit('sec')}
                  className={`px-3 py-1 font-medium ${trimUnit === 'sec' ? 'bg-primary text-onprimary' : ''}`}
                >
                  Tiempo (mm:ss)
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {(
              [
                { id: 'start', label: 'Recortar inicio', hint: 'Quita desde 0 hasta X' },
                { id: 'end', label: 'Recortar final', hint: 'Quita desde X hasta el final' },
                { id: 'middle', label: 'Cortar tramo medio', hint: 'Elimina entre A y B' },
                { id: 'range', label: 'Conservar rango [A–B]', hint: 'Mantiene solo A hasta B' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleSelectTrimMode(opt.id)}
                className={`text-left rounded-xl border p-2.5 transition-colors ${
                  trimMode === opt.id
                    ? 'border-amber-400 bg-amber-500/10'
                    : 'hover:bg-sunken'
                }`}
                style={trimMode !== opt.id ? { borderColor: 'var(--border-subtle)' } : undefined}
              >
                <div className="text-xs font-bold">{opt.label}</div>
                <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>{opt.hint}</div>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {(trimMode === 'start' || trimMode === 'middle' || trimMode === 'range') && (
              <div className="space-y-1.5">
                <label className="flex items-center justify-between text-xs" style={{ color: 'var(--text-secondary)' }}>
                  <span>
                    {trimMode === 'start'
                      ? 'Nuevo inicio (quitar hasta)'
                      : trimMode === 'middle'
                        ? 'Inicio del tramo a eliminar (A)'
                        : 'Inicio del tramo a conservar (A)'}
                  </span>
                  <strong className="tabular-nums text-amber-400">
                    {trimUnit === 'km' ? `${trimStartKm.toFixed(2)} km` : formatDurationClock(trimStartSec)}
                  </strong>
                </label>
                {trimUnit === 'km' ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min={0}
                      max={Math.max(0.05, Number((totalDistKm - 0.05).toFixed(2)))}
                      step={0.05}
                      value={trimStartKm}
                      onChange={(e) => setTrimStartKm(Number(e.target.value))}
                      className="w-full accent-amber-400"
                    />
                    <input
                      type="number"
                      min={0}
                      max={totalDistKm}
                      step={0.05}
                      value={trimStartKm}
                      onChange={(e) => setTrimStartKm(Number(e.target.value) || 0)}
                      className="w-20 rounded-lg border px-2 py-1 text-xs tabular-nums"
                      style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }}
                    />
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min={0}
                      max={Math.max(5, totalDurSec - 5)}
                      step={5}
                      value={trimStartSec}
                      onChange={(e) => setTrimStartSec(Number(e.target.value))}
                      className="w-full accent-amber-400"
                    />
                    <input
                      type="number"
                      min={0}
                      max={totalDurSec}
                      step={5}
                      value={trimStartSec}
                      onChange={(e) => setTrimStartSec(Math.max(0, Number(e.target.value) || 0))}
                      className="w-20 rounded-lg border px-2 py-1 text-xs tabular-nums"
                      style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }}
                    />
                  </div>
                )}
              </div>
            )}

            {(trimMode === 'end' || trimMode === 'middle' || trimMode === 'range') && (
              <div className="space-y-1.5">
                <label className="flex items-center justify-between text-xs" style={{ color: 'var(--text-secondary)' }}>
                  <span>
                    {trimMode === 'end'
                      ? 'Nuevo final (quitar desde)'
                      : trimMode === 'middle'
                        ? 'Fin del tramo a eliminar (B)'
                        : 'Fin del tramo a conservar (B)'}
                  </span>
                  <strong className="tabular-nums text-amber-400">
                    {trimUnit === 'km' ? `${trimEndKm.toFixed(2)} km` : formatDurationClock(trimEndSec)}
                  </strong>
                </label>
                {trimUnit === 'km' ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min={0.05}
                      max={totalDistKm}
                      step={0.05}
                      value={trimEndKm}
                      onChange={(e) => setTrimEndKm(Number(e.target.value))}
                      className="w-full accent-emerald-400"
                    />
                    <input
                      type="number"
                      min={0.05}
                      max={totalDistKm}
                      step={0.05}
                      value={trimEndKm}
                      onChange={(e) => setTrimEndKm(Number(e.target.value) || 0)}
                      className="w-20 rounded-lg border px-2 py-1 text-xs tabular-nums"
                      style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }}
                    />
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <input
                      type="range"
                      min={5}
                      max={totalDurSec}
                      step={5}
                      value={trimEndSec}
                      onChange={(e) => setTrimEndSec(Number(e.target.value))}
                      className="w-full accent-emerald-400"
                    />
                    <input
                      type="number"
                      min={5}
                      max={totalDurSec}
                      step={5}
                      value={trimEndSec}
                      onChange={(e) => setTrimEndSec(Math.max(0, Number(e.target.value) || 0))}
                      className="w-20 rounded-lg border px-2 py-1 text-xs tabular-nums"
                      style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }}
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          {trimPreviewResult.preview && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              <div className="card-elevated p-2.5 text-xs">
                <div style={{ color: 'var(--text-muted)' }}>Nueva distancia</div>
                <div className="font-bold tabular-nums">
                  {formatDistanceKm(trimPreviewResult.preview.newDistanceMeters)}
                </div>
                <div className="text-[10px] text-rose-400 tabular-nums">
                  -{formatDistanceKm(trimPreviewResult.preview.removedDistanceMeters)}
                </div>
              </div>
              <div className="card-elevated p-2.5 text-xs">
                <div style={{ color: 'var(--text-muted)' }}>Nuevo tiempo</div>
                <div className="font-bold tabular-nums">
                  {formatDuration(
                    activity.excludePausedTime
                      ? trimPreviewResult.preview.newMovingTimeSec
                      : trimPreviewResult.preview.newDurationSec
                  )}
                </div>
                <div className="text-[10px] text-rose-400 tabular-nums">
                  -{formatDuration(trimPreviewResult.preview.removedDurationSec)}
                </div>
              </div>
              <div className="card-elevated p-2.5 text-xs">
                <div style={{ color: 'var(--text-muted)' }}>Nuevo desnivel +</div>
                <div className="font-bold text-emerald-400 tabular-nums">
                  +{trimPreviewResult.preview.newElevationGain} m
                </div>
                <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  Antes: +{activity.elevationGain} m
                </div>
              </div>
              <div className="card-elevated p-2.5 text-xs">
                <div style={{ color: 'var(--text-muted)' }}>
                  {isPaceSport ? 'Nuevo ritmo' : 'Nueva vel.'}
                </div>
                <div className="font-bold text-primary tabular-nums">
                  {trimPreviewResult.preview.newAvgSpeedMs
                    ? isPaceSport
                      ? formatPaceMinKm(trimPreviewResult.preview.newAvgSpeedMs)
                      : formatSpeedKmh(trimPreviewResult.preview.newAvgSpeedMs)
                    : '--'}
                </div>
              </div>
              <div className="card-elevated p-2.5 text-xs">
                <div style={{ color: 'var(--text-muted)' }}>Puntos GPS</div>
                <div className="font-bold tabular-nums">
                  {trimPreviewResult.preview.keptCount} / {activity.points.length}
                </div>
              </div>
            </div>
          )}

          {(trimPreviewResult.error || trimError) && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
              {trimError || trimPreviewResult.error}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowTrimPanel(false);
                setTrimError(null);
              }}
              className="rounded-xl border px-4 py-2 text-xs font-semibold hover:bg-sunken"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={trimBusy || !trimPreviewResult.preview}
              onClick={handleConfirmTrim}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-slate-950"
            >
              <Scissors className="h-3.5 w-3.5" />
              {trimBusy ? 'Recortando...' : 'Confirmar recorte permanente'}
            </button>
          </div>
        </div>
      )}

      {/* Mapa GPS o Mapa Virtual MyWhoosh */}
      {hasGps && !manualRestsActive && (
        <div className="card-surface p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold flex items-center gap-2">
              {worldInfo ? <Globe className="h-4 w-4 text-cyan-400" /> : <Compass className="h-4 w-4 text-emerald-400" />}
              {worldInfo ? `Mapa Virtual MyWhoosh · ${worldInfo.world.name}` : 'Mapa Topográfico de la Ruta'}
            </h2>
            {highlightPolyline && (
              <button
                type="button"
                onClick={() => {
                  setHighlightPolyline(null);
                  setSelectedLapNum(null);
                }}
                className="text-xs px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30"
              >
                Limpiar resaltado de segmento
              </button>
            )}
          </div>
          <ActivityMap
            points={activity.points}
            polyline={activity.polyline}
            sport={activity.sport}
            subSport={activity.subSport}
            deviceName={extras.deviceName ?? null}
            worldName={activity.worldName}
            title={activity.title}
            color={sportColor(activity.sport)}
            defaultLayer={defaultMapLayerForSport(activity.sport, Boolean(worldInfo))}
            hoverPoint={hoverPoint}
            highlightPolyline={highlightPolyline}
            trimPreview={
              showTrimPanel && trimPreviewResult.preview
                ? {
                    keepPolyline: trimPreviewResult.preview.keepPolyline,
                    removedPolylines: trimPreviewResult.preview.removedPolylines,
                  }
                : null
            }
            heightClass="h-[440px]"
          />
        </div>
      )}

      {/* Gráfica de Telemetría multi-capa */}
      {!manualRestsActive && activity.points.length > 3 && (
        <div className="card-surface p-5 space-y-3">
          <h2 className="text-base font-bold">Telemetría Interactiva (Altitud · Ritmo/Velocidad · Pulso · Potencia · Cadencia)</h2>
          <TelemetryChart points={activity.points} sport={activity.sport} onHoverPoint={setHoverPoint} />
        </div>
      )}

      {manualRestsActive && restChunks && restChunks.map((chunk, index) => chunk.length > 2 && (
        <div key={index} className="card-surface p-5 space-y-3">
          <h2 className="text-base font-bold">Telemetría sin descansos · tramo {index + 1}</h2>
          <TelemetryChart points={chunk} sport={activity.sport} />
          {chunk.some(p => typeof p.lat === 'number' && typeof p.lon === 'number') && <ActivityMap points={chunk} sport={activity.sport} color={sportColor(activity.sport)} defaultLayer={defaultMapLayerForSport(activity.sport, false)} heightClass="h-80" />}
        </div>
      ))}
      {manualRestsActive && !restChunks && <p role="status" className="card-surface p-4 text-sm">El archivo no contiene límites de tiempo suficientes para identificar estos descansos en la telemetría. Se ocultan los gráficos y cálculos de la grabación original para evitar resultados incorrectos. Desmarca los descansos para volver a verlos.</p>}

      {/* Segmentos detectados y creador */}
      {!manualRestsActive && activity.points.some((p) => typeof p.lat === 'number' && typeof p.lon === 'number') && (
        <div className="card-surface p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold flex items-center gap-2">
                <Flag className="h-4 w-4 text-amber-400" />
                Segmentos en esta Actividad ({activity.segmentEfforts?.length ?? 0})
              </h2>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                Pulsa un segmento para resaltarlo en el mapa o compararlo con todas tus pasadas anteriores.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={segBusy}
                onClick={handleAutoDetectClimbs}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 px-3 py-1.5 text-xs font-semibold hover:bg-emerald-500/25 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" /> Auto-detectar subidas
              </button>
              <button
                type="button"
                onClick={() => setShowSegmentCreator((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary/15 text-primary border border-primary/30 px-3 py-1.5 text-xs font-semibold hover:bg-primary/25"
              >
                <Plus className="h-3.5 w-3.5" /> Crear segmento
              </button>
            </div>
          </div>

          {segStatus && (
            <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3.5 py-2 text-xs text-cyan-700 dark:text-cyan-300">
              {segStatus}
            </div>
          )}

          {showSegmentCreator && (
            <form
              onSubmit={handleCreateCustomSegment}
              className="rounded-xl border p-4 grid grid-cols-1 sm:grid-cols-4 gap-3"
              style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="sm:col-span-2">
                <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Nombre del segmento</label>
                <input
                  required
                  placeholder="Ej: Subida Fuente del Pájaro"
                  value={segName}
                  onChange={(e) => setSegName(e.target.value)}
                  className="w-full rounded-lg border px-3 py-1.5 text-xs"
                  style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
                />
              </div>
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Tipo</label>
                <select
                  value={segCategory}
                  onChange={(e) => setSegCategory(e.target.value as 'climb' | 'sprint' | 'flat' | 'custom')}
                  className="w-full rounded-lg border px-3 py-1.5 text-xs"
                  style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
                >
                  <option value="climb">Subida / Puerto</option>
                  <option value="sprint">Sprint</option>
                  <option value="flat">Llano / Serie</option>
                  <option value="custom">Personalizado</option>
                </select>
              </div>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={segBusy}
                  className="w-full rounded-lg bg-primary hover:bg-primaryhover px-3 py-1.5 text-xs font-semibold text-onprimary"
                >
                  Guardar y buscar pasadas
                </button>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>
                  Inicio: <strong>{segStartKm.toFixed(2)} km</strong>
                </label>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0.2, maxKm - 0.15)}
                  step={0.05}
                  value={segStartKm}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setSegStartKm(v);
                    if (segEndKm <= v + 0.1) setSegEndKm(Math.min(maxKm, Number((v + 0.2).toFixed(2))));
                  }}
                  className="w-full accent-primary"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>
                  Fin: <strong>{segEndKm.toFixed(2)} km</strong> (tramo {Math.max(0, segEndKm - segStartKm).toFixed(2)} km)
                </label>
                <input
                  type="range"
                  min={0.15}
                  max={maxKm}
                  step={0.05}
                  value={segEndKm}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setSegEndKm(Math.max(segStartKm + 0.15, v));
                  }}
                  className="w-full accent-emerald-400"
                />
              </div>
            </form>
          )}

          {activity.segmentEfforts && activity.segmentEfforts.length > 0 ? (
            <div className="space-y-2">
              {activity.segmentEfforts.map((ef) => (
                <div
                  key={ef.id}
                  onMouseEnter={() => ef.segmentPolyline && setHighlightPolyline(ef.segmentPolyline)}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border p-3.5 hover:border-amber-400/50 transition-colors cursor-pointer"
                  style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {ef.prRank === 1 && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/40">
                          <Award className="h-3 w-3" /> PR #1
                        </span>
                      )}
                      {ef.prRank && ef.prRank > 1 && (
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-sunken text-ink2">
                          #{ef.prRank} tiempo histórico{ef.prDeltaSec ? ` (+${ef.prDeltaSec}s)` : ''}
                        </span>
                      )}
                      <Link href={`/segmentos?id=${ef.segmentId}`} className="font-semibold text-sm hover:text-amber-700 dark:hover:text-amber-300 underline-offset-2 hover:underline">
                        {ef.segmentName ?? 'Segmento'}
                      </Link>
                    </div>
                    <div className="text-xs flex flex-wrap gap-3" style={{ color: 'var(--text-muted)' }}>
                      {ef.segmentDistanceMeters && <span>{(ef.segmentDistanceMeters / 1000).toFixed(2)} km</span>}
                      {typeof ef.segmentAvgGradePct === 'number' && <span>{ef.segmentAvgGradePct}% pendiente media</span>}
                      {typeof ef.segmentElevationGain === 'number' && ef.segmentElevationGain > 0 && (
                        <span>+{ef.segmentElevationGain} m D+</span>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
                    <div>
                      <div style={{ color: 'var(--text-muted)' }}>Tiempo</div>
                      <div className="font-bold text-amber-700 dark:text-amber-300">{formatDurationClock(ef.durationSec)}</div>
                    </div>
                    <div>
                      <div style={{ color: 'var(--text-muted)' }}>{isPaceSport ? 'Ritmo' : 'Velocidad'}</div>
                      <div className="font-semibold">
                        {isPaceSport ? formatPaceMinKm(ef.avgSpeedMs) : formatSpeedKmh(ef.avgSpeedMs)}
                      </div>
                    </div>
                    {ef.avgWatts && (
                      <div>
                        <div style={{ color: 'var(--text-muted)' }}>Potencia</div>
                        <div className="font-semibold text-cyan-400">{ef.avgWatts} W</div>
                      </div>
                    )}
                    {ef.avgHr && (
                      <div>
                        <div style={{ color: 'var(--text-muted)' }}>FC</div>
                        <div className="font-semibold text-rose-400">{ef.avgHr} ppm</div>
                      </div>
                    )}
                    {ef.vamMh && (
                      <div>
                        <div style={{ color: 'var(--text-muted)' }}>VAM</div>
                        <div className="font-semibold text-emerald-400">{ef.vamMh} m/h</div>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-xl border p-4 text-xs" style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
              Esta sesión todavía no cruza ningún segmento guardado. Usa <strong>Auto-detectar subidas</strong> o <strong>Crear segmento</strong> para empezar a comparar tus marcas.
            </div>
          )}
        </div>
      )}

      {/* Pestañas de Análisis Completo */}
      {manualRestsActive && <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Los tramos conservados se muestran por separado, sin unir puntos a través de los descansos. Los cálculos de telemetría usan los puntos registrados, por lo que sus límites pueden ser aproximados. Las métricas que no se pueden recalcular no se muestran.</p>}
      {(activity.points.length > 3 || (visibleLaps?.length ?? 0) > 0) && (
        <div className="card-surface p-5 space-y-5">
          <div className="flex flex-wrap gap-2 border-b pb-3" style={{ borderColor: 'var(--border-subtle)' }}>
            {[
              { id: 'splits', label: 'Parciales y Vueltas', icon: Timer },
              { id: 'efforts', label: 'Mejores Esfuerzos & Curva', icon: Award },
              { id: 'zones', label: 'Zonas (FC · Ritmo · Potencia)', icon: HeartPulse },
              { id: 'terrain', label: 'Terreno, Eficiencia y Dinámica', icon: Mountain },
            ].map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id as AnalysisTab)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                    active ? 'bg-primary text-onprimary' : 'hover:bg-sunken'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>

          {/* TAB 1: Parciales por Km & Laps / Segmentos del dispositivo */}
          {activeTab === 'splits' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold">
                  {splitView === 'km'
                    ? 'Parciales por kilómetro'
                    : manualRestsActive ? 'Segmentos conservados del dispositivo' : 'Segmentos y vueltas registradas por el dispositivo (pulsa una fila para resaltarla en el mapa)'}
                </div>
                {visibleLaps && visibleLaps.length > 0 && (
                  <div className="inline-flex rounded-lg border overflow-hidden text-xs" style={{ borderColor: 'var(--border-subtle)' }}>
                    <button
                      type="button"
                      onClick={() => setSplitView('km')}
                      className={`px-3 py-1 ${splitView === 'km' ? 'bg-primary text-onprimary' : ''}`}
                    >
                      Splits 1 km ({visibleSplits?.length ?? 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSplitView('laps')}
                      className={`px-3 py-1 ${splitView === 'laps' ? 'bg-primary text-onprimary' : ''}`}
                    >
                      Segmentos / Laps ({visibleLaps.length})
                    </button>
                  </div>
                )}
              </div>

              {splitView === 'km' && visibleSplits && visibleSplits.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-left border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
                        <th className="py-2 px-2">Km</th>
                        <th className="py-2 px-2">Tiempo</th>
                        <th className="py-2 px-2">{isPaceSport ? 'Ritmo' : 'Velocidad'}</th>
                        {isPaceSport && <th className="py-2 px-2">GAP</th>}
                        <th className="py-2 px-2 w-28">Intensidad</th>
                        <th className="py-2 px-2">Pendiente</th>
                        <th className="py-2 px-2">Desn. +/-</th>
                        <th className="py-2 px-2">FC</th>
                        <th className="py-2 px-2">Potencia</th>
                        <th className="py-2 px-2">Cadencia</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                      {visibleSplits.map((sp) => {
                        const spDur = getSplitDurationSec(sp);
                        const spSpeed = getSplitSpeedMs(sp);
                        const spPausedSec = Math.max(0, (sp.durationSec || 0) - (sp.movingTimeSec || 0));
                        const barPct = Math.min(100, Math.max(18, Math.round((spSpeed / bestSplitSpeed) * 100)));
                        return (
                          <tr key={sp.lapNumber} className="tabular-nums hover:bg-sunken/50">
                            <td className="py-2 px-2 font-bold">
                              {sp.distanceMeters >= 950 ? `Km ${sp.lapNumber}` : `${(sp.distanceMeters / 1000).toFixed(2)} km`}
                            </td>
                            <td className="py-2 px-2">
                              <div>{formatDurationClock(spDur)}</div>
                              {!manualRestsActive && spPausedSec >= 3 && (
                                <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                                  {!manualRestsActive && activity.excludePausedTime
                                    ? `tot ${formatDurationClock(sp.durationSec)}`
                                    : `mov ${formatDurationClock(sp.movingTimeSec)}`}
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-2 font-semibold text-primary">
                              {spSpeed > 0
                                ? isPaceSport
                                  ? formatPaceMinKm(spSpeed)
                                  : formatSpeedKmh(spSpeed)
                                : '--'}
                            </td>
                            {isPaceSport && (
                              <td className="py-2 px-2 text-amber-700 dark:text-amber-300">
                                {sp.gapSpeedMs ? formatPaceMinKm(sp.gapSpeedMs) : '--'}
                              </td>
                            )}
                            <td className="py-2 px-2">
                              <div className="h-2 rounded-full overflow-hidden" style={{ background: 'var(--bg-muted)' }}>
                                <div className="h-full rounded-full bg-primary" style={{ width: `${barPct}%` }} />
                              </div>
                            </td>
                            <td className="py-2 px-2">
                              {typeof sp.avgGradePct === 'number' ? `${sp.avgGradePct > 0 ? '+' : ''}${sp.avgGradePct}%` : '--'}
                            </td>
                            <td className="py-2 px-2 text-emerald-400">
                              +{sp.elevationGain}/-{sp.elevationLoss} m
                            </td>
                            <td className="py-2 px-2 text-rose-400">{sp.avgHr ? `${sp.avgHr} ppm` : '--'}</td>
                            <td className="py-2 px-2 text-cyan-400">{sp.avgWatts ? `${sp.avgWatts} W` : '--'}</td>
                            <td className="py-2 px-2 text-purple-400">
                              {sp.avgCadence ? `${sp.avgCadence} ${isPaceSport ? 'spm' : 'rpm'}` : '--'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {splitView === 'laps' && visibleLaps && visibleLaps.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="text-left border-b" style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}>
                        <th className="py-2 px-2">Segmento / Vuelta</th>
                        <th className="py-2 px-2">Distancia</th>
                        <th className="py-2 px-2">Tiempo</th>
                        <th className="py-2 px-2">{isPaceSport ? 'Ritmo' : 'Vel.'}</th>
                        <th className="py-2 px-2">Desn. +/-</th>
                        <th className="py-2 px-2">FC Media/Máx</th>
                        <th className="py-2 px-2">Vatios (NP)</th>
                        <th className="py-2 px-2">Cadencia</th>
                        <th className="py-2 px-2">Origen</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y" style={{ borderColor: 'var(--border-subtle)' }}>
                      {visibleLaps.map((lap) => {
                        const isSelected = selectedLapNum === lap.lapNumber;
                        const lapDur = !manualRestsActive && activity.excludePausedTime && lap.movingTimeSec > 0 ? lap.movingTimeSec : lap.durationSec;
                        const lapSpeed =
                          lap.distanceMeters > 0 && lapDur > 0 && (manualRestsActive || activity.excludePausedTime || lap.durationSec !== lap.movingTimeSec)
                            ? lap.distanceMeters / lapDur
                            : lap.avgSpeedMs;
                        const triggerLabel =
                          lap.trigger === 'segment'
                            ? 'Segmento'
                            : lap.trigger === 'manual'
                              ? 'Manual'
                              : lap.trigger === 'split'
                                ? 'Parcial'
                                : lap.trigger ?? 'auto';
                        return (
                          <tr
                            key={lap.lapNumber}
                            onClick={() => { if (!manualRestsActive) handleSelectLap(lap); }}
                            className={`tabular-nums cursor-pointer transition-colors ${
                              isSelected ? 'bg-amber-500/15' : 'hover:bg-sunken/50'
                            }`}
                          >
                            <td className="py-2 px-2 font-bold">
                              <span className="inline-flex items-center gap-1.5">
                                {isSelected && <span className="h-2 w-2 rounded-full bg-amber-400" />}
                                {lap.name ?? `Lap ${lap.lapNumber}`}
                              </span>
                            </td>
                            <td className="py-2 px-2">{(lap.distanceMeters / 1000).toFixed(2)} km</td>
                            <td className="py-2 px-2">
                              <div>{formatDurationClock(lapDur)}</div>
                              {!manualRestsActive && lap.durationSec - lap.movingTimeSec >= 3 && (
                                <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                                  {!manualRestsActive && activity.excludePausedTime
                                    ? `tot ${formatDurationClock(lap.durationSec)}`
                                    : `mov ${formatDurationClock(lap.movingTimeSec)}`}
                                </div>
                              )}
                            </td>
                            <td className="py-2 px-2 font-semibold text-primary">
                              {lapSpeed
                                ? isPaceSport
                                  ? formatPaceMinKm(lapSpeed)
                                  : formatSpeedKmh(lapSpeed)
                                : '--'}
                            </td>
                            <td className="py-2 px-2 text-emerald-400">
                              {lap.elevationGain > 0 || lap.elevationLoss > 0
                                ? `+${lap.elevationGain}/-${lap.elevationLoss} m`
                                : '--'}
                            </td>
                            <td className="py-2 px-2 text-rose-400">
                              {lap.avgHr ?? '--'} / {lap.maxHr ?? '--'}
                            </td>
                            <td className="py-2 px-2 text-cyan-400">
                              {lap.avgWatts ? `${lap.avgWatts} W${lap.normalizedPower ? ` (${lap.normalizedPower})` : ''}` : '--'}
                            </td>
                            <td className="py-2 px-2 text-purple-400">{lap.avgCadence ?? '--'}</td>
                            <td className="py-2 px-2" style={{ color: 'var(--text-muted)' }}>
                              <span className="px-1.5 py-0.5 rounded bg-sunken text-[10px] font-medium">
                                {triggerLabel}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* TAB 2: Mejores Esfuerzos & Curva de Potencia */}
          {activeTab === 'efforts' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {visibleEfforts && visibleEfforts.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-sm font-bold flex items-center gap-2">
                    <Flame className="h-4 w-4 text-primary" />
                    Mejores Esfuerzos en Distancia y Escalada
                  </h3>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {visibleEfforts.map((be) => (
                      <div key={be.label} className="card-elevated p-3 space-y-1">
                        <div className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>{be.label}</div>
                        <div className="text-base font-bold text-primary tabular-nums">
                          {formatDurationClock(be.durationSec)}
                        </div>
                        <div className="text-[11px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                          {isPaceSport ? formatPaceMinKm(be.avgSpeedMs) : formatSpeedKmh(be.avgSpeedMs)}
                          {be.avgHr ? ` · ${be.avgHr} ppm` : ''}
                          {be.avgWatts ? ` · ${be.avgWatts} W` : ''}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {visiblePowerCurve && visiblePowerCurve.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-sm font-bold flex items-center gap-2">
                    <Zap className="h-4 w-4 text-cyan-400" />
                    Curva de Potencia (Vatios y W/kg)
                  </h3>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {visiblePowerCurve.map((p) => (
                      <div key={p.label} className="card-elevated p-3 text-center">
                        <div className="text-xs" style={{ color: 'var(--text-muted)' }}>Mejor {p.label}</div>
                        <div className="text-xl font-bold text-cyan-400 tabular-nums mt-1">{p.watts} W</div>
                        <div className="text-[11px] tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                          {(p.watts / weightKg).toFixed(2)} W/kg
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: Zonas (FC, Ritmo, Potencia) */}
          {activeTab === 'zones' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {visibleHrZones && visibleHrZones.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-sm font-bold flex items-center gap-2">
                    <HeartPulse className="h-4 w-4 text-rose-400" />
                    Zonas de Frecuencia Cardíaca (FC Máx {profile?.maxHr ?? 188} ppm)
                  </h3>
                  <ZoneBarsChart zones={visibleHrZones} />
                </div>
              )}

              {visiblePaceZones && visiblePaceZones.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-sm font-bold flex items-center gap-2">
                    <ActivityIcon className="h-4 w-4 text-primary" />
                    Zonas de Ritmo (Carrera / Trail)
                  </h3>
                  <ZoneBarsChart zones={visiblePaceZones} />
                </div>
              )}

              {powerZones && (
                <div className="space-y-3 lg:col-span-2">
                  <h3 className="text-sm font-bold flex items-center gap-2">
                    <Zap className="h-4 w-4 text-cyan-400" />
                    Zonas de Potencia Coggan (FTP {ftp} W)
                  </h3>
                  <PowerZonesChart zones={powerZones} />
                </div>
              )}
            </div>
          )}

          {/* TAB 4: Terreno, Eficiencia y Dinámica */}
          {activeTab === 'terrain' && (
            <div className="space-y-6">
              {visibleTerrain && visibleTerrain.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-sm font-bold flex items-center gap-2">
                    <Mountain className="h-4 w-4 text-emerald-400" />
                    Desglose del Esfuerzo por Pendiente (Subida · Llano · Bajada)
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {visibleTerrain.map((tb) => (
                      <div key={tb.type} className="card-elevated p-4 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-sm">{tb.label}</span>
                          <span className="text-xs px-2 py-0.5 rounded-full bg-sunken">
                            {(tb.distanceMeters / 1000).toFixed(2)} km
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-xs tabular-nums">
                          <div>
                            <div style={{ color: 'var(--text-muted)' }}>Tiempo</div>
                            <div className="font-semibold">{formatDuration(tb.durationSec)}</div>
                          </div>
                          <div>
                            <div style={{ color: 'var(--text-muted)' }}>{isPaceSport ? 'Ritmo' : 'Vel.'}</div>
                            <div className="font-semibold text-primary">
                              {tb.avgSpeedMs
                                ? isPaceSport
                                  ? formatPaceMinKm(tb.avgSpeedMs)
                                  : formatSpeedKmh(tb.avgSpeedMs)
                                : '--'}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {!manualRestsActive && <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {extras.efficiencyFactor && (
                  <div className="card-elevated p-3.5">
                    <div className="text-[11px] flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                      <Gauge className="h-3.5 w-3.5 text-cyan-400" /> Factor de Eficiencia (EF)
                    </div>
                    <div className="text-lg font-bold tabular-nums mt-1">{extras.efficiencyFactor}</div>
                  </div>
                )}
                {typeof extras.aerobicDecouplingPct === 'number' && (
                  <div className="card-elevated p-3.5">
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Desacoplamiento Aeróbico</div>
                    <div className={`text-lg font-bold tabular-nums mt-1 ${extras.aerobicDecouplingPct <= 5 ? 'text-emerald-400' : 'text-amber-400'}`}>
                      {extras.aerobicDecouplingPct}%
                    </div>
                    <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      {extras.aerobicDecouplingPct <= 5 ? 'Base aeróbica sólida (<5%)' : 'Deriva cardíaca >5%'}
                    </div>
                  </div>
                )}
                {typeof extras.avgTemp === 'number' && (
                  <div className="card-elevated p-3.5">
                    <div className="text-[11px] flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                      <Thermometer className="h-3.5 w-3.5 text-amber-700 dark:text-amber-300" /> Temperatura
                    </div>
                    <div className="text-lg font-bold tabular-nums mt-1">
                      {extras.avgTemp}°C ({extras.minTemp ?? '--'}° / {extras.maxTemp ?? '--'}°)
                    </div>
                  </div>
                )}
                {typeof extras.leftBalancePct === 'number' && (
                  <div className="card-elevated p-3.5">
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Equilibrio Izq / Der</div>
                    <div className="text-lg font-bold tabular-nums mt-1 text-cyan-400">
                      {extras.leftBalancePct}% / {extras.rightBalancePct ?? 100 - extras.leftBalancePct}%
                    </div>
                  </div>
                )}
                {extras.avgGctMs && (
                  <div className="card-elevated p-3.5">
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Contacto suelo (GCT)</div>
                    <div className="text-lg font-bold tabular-nums mt-1">{extras.avgGctMs} ms</div>
                  </div>
                )}
                {extras.avgVerticalOscMm && (
                  <div className="card-elevated p-3.5">
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Oscilación vertical</div>
                    <div className="text-lg font-bold tabular-nums mt-1">{(extras.avgVerticalOscMm / 10).toFixed(1)} cm</div>
                  </div>
                )}
                {extras.avgStrideLenM && (
                  <div className="card-elevated p-3.5">
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Longitud zancada</div>
                    <div className="text-lg font-bold tabular-nums mt-1">{extras.avgStrideLenM} m</div>
                  </div>
                )}
                {(extras.aerobicTe || extras.anaerobicTe) && (
                  <div className="card-elevated p-3.5">
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Training Effect (Aer / Ana)</div>
                    <div className="text-lg font-bold tabular-nums mt-1 text-emerald-400">
                      {extras.aerobicTe ?? '--'} / {extras.anaerobicTe ?? '--'}
                    </div>
                  </div>
                )}
              </div>}
            </div>
          )}
        </div>
      )}

      {/* Imágenes del Entrenamiento */}
      <div className="card-surface p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <h2 className="text-base font-bold flex items-center gap-2">
              <ImageIcon className="h-4 w-4 text-purple-400" />
              Imágenes del Entrenamiento ({activity.images?.length ?? 0})
            </h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
              Adjunta fotos desde la cámara o galería del teléfono (máquinas, pizarra o resumen).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={activityPhotoInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={async (e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = '';
                if (files.length === 0) return;
                setPhotoError(null);
                setUploadingPhoto(true);
                try {
                  const uploaded: string[] = [];
                  for (const file of files.slice(0, 6)) {
                    uploaded.push(await uploadExerciseOrWorkoutImage(file));
                  }
                  const nextImages = Array.from(new Set([...(activity.images ?? []), ...uploaded])).slice(0, 12);
                  const res = await fetch(`/api/activities/${activity.id}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ images: nextImages }),
                  });
                  if (res.ok) {
                    const data = await res.json();
                    setActivity((prev) => (prev ? { ...prev, images: data.activity.images ?? nextImages } : prev));
                  }
                } catch (err) {
                  setPhotoError(err instanceof Error ? err.message : 'No se pudo subir la imagen.');
                } finally {
                  setUploadingPhoto(false);
                }
              }}
            />
            <button
              type="button"
              disabled={uploadingPhoto}
              onClick={() => activityPhotoInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 px-3.5 py-2 text-xs font-semibold text-white min-h-[40px]"
            >
              {uploadingPhoto ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
              {uploadingPhoto ? 'Subiendo...' : 'Añadir foto'}
            </button>
            <button
              type="button"
              onClick={() => setShowPhotoUrlInput((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold hover:bg-sunken min-h-[40px]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <Link2 className="h-3.5 w-3.5" /> URL
            </button>
          </div>
        </div>

        {showPhotoUrlInput && (
          <div className="flex items-center gap-2">
            <input
              type="url"
              value={photoUrlDraft}
              onChange={(e) => setPhotoUrlDraft(e.target.value)}
              placeholder="https://... enlace de imagen"
              className="flex-1 min-w-0 rounded-xl border px-3 py-2 text-base sm:text-xs"
              style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }}
            />
            <button
              type="button"
              onClick={async () => {
                const trimmed = photoUrlDraft.trim();
                if (!/^(\/|https?:\/\/|data:image\/)/i.test(trimmed)) {
                  setPhotoError('Introduce una URL válida (https://... o /...).');
                  return;
                }
                setPhotoError(null);
                const nextImages = Array.from(new Set([...(activity.images ?? []), trimmed])).slice(0, 12);
                const res = await fetch(`/api/activities/${activity.id}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ images: nextImages }),
                });
                if (res.ok) {
                  const data = await res.json();
                  setActivity((prev) => (prev ? { ...prev, images: data.activity.images ?? nextImages } : prev));
                  setPhotoUrlDraft('');
                  setShowPhotoUrlInput(false);
                }
              }}
              className="rounded-xl bg-purple-600 px-3.5 py-2 text-xs font-semibold text-white min-h-[40px]"
            >
              Añadir
            </button>
          </div>
        )}

        {photoError && <p className="text-xs text-rose-400">{photoError}</p>}

        {activity.images && activity.images.length > 0 ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {activity.images.map((imgUrl, idx) => (
              <div
                key={`${imgUrl}-${idx}`}
                className="relative aspect-square rounded-2xl overflow-hidden border bg-[#161b26] group"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <button
                  type="button"
                  onClick={() =>
                    setLightbox({
                      imageUrl: imgUrl,
                      title: `${activity.title} · Foto ${idx + 1}`,
                    })
                  }
                  className="w-full h-full block"
                >
                  <img src={imgUrl} alt={`Foto ${idx + 1}`} className="w-full h-full object-cover" />
                  <span className="absolute bottom-2 left-2 h-6 w-6 rounded-lg bg-black/70 text-white flex items-center justify-center">
                    <ZoomIn className="h-3.5 w-3.5" />
                  </span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const nextImages = (activity.images ?? []).filter((_, i) => i !== idx);
                    const res = await fetch(`/api/activities/${activity.id}`, {
                      method: 'PATCH',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ images: nextImages }),
                    });
                    if (res.ok) {
                      const data = await res.json();
                      setActivity((prev) => (prev ? { ...prev, images: data.activity.images ?? nextImages } : prev));
                    }
                  }}
                  className="absolute top-2 right-2 h-8 w-8 rounded-xl bg-black/75 text-white hover:bg-rose-600 flex items-center justify-center transition-colors"
                  aria-label="Eliminar imagen"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div
            className="rounded-xl border border-dashed p-5 text-center text-xs"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
          >
            Todavía no hay fotos adjuntas en esta sesión.
          </div>
        )}
      </div>

      {/* Detalle de Fuerza en Casa */}
      {(() => {
        const completedStrengthLogs = (activity.strengthLogs ?? [])
          .map((ex) => ({
            ...ex,
            sets: (ex.sets ?? []).filter((s) => s.completed !== false),
          }))
          .filter((ex) => ex.sets.length > 0);
        if (completedStrengthLogs.length === 0) return null;
        return (
          <div className="card-surface p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold">Ejercicios y Series Registradas</h2>
              {!editing && (
                <button
                  type="button"
                  onClick={() => openEditMode(true)}
                  className="rounded-xl border px-3 py-1.5 text-xs font-semibold hover:bg-sunken"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  Editar ejercicios
                </button>
              )}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {completedStrengthLogs.map((ex, idx) => {
                const exImg = exerciseImageMap[ex.exerciseId] ?? null;
                const perDb = resolveIsPerDumbbell(ex, exercisePerDumbbellMap[ex.exerciseId]);
                const isSingleDb =
                  !perDb &&
                  (isSingleDumbbellByDefault(ex.exerciseId) || ex.equipmentUsed?.includes('dumbbells'));
                return (
                  <div key={`${ex.exerciseId}-${idx}`} className="card-elevated p-4 space-y-2.5">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() =>
                          setLightbox({
                            exerciseId: ex.exerciseId,
                            imageUrl: exImg,
                            title: ex.exerciseName,
                            canEdit: true,
                          })
                        }
                        className="relative w-12 h-12 rounded-xl overflow-hidden border shrink-0 bg-[#161b26] flex items-center justify-center"
                        style={{ borderColor: 'var(--border-subtle)' }}
                        title="Toca para ampliar o cambiar foto del ejercicio"
                      >
                        {exImg ? (
                          <img src={exImg} alt={ex.exerciseName} className="w-full h-full object-cover" />
                        ) : (
                          <Camera className="h-4 w-4 text-purple-400" />
                        )}
                      </button>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="font-semibold text-sm">{ex.exerciseName}</div>
                        {perDb && (
                          <span className="inline-flex items-center rounded border border-purple-500/35 bg-purple-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-purple-700 dark:text-purple-300">
                            Por mancuerna (×2)
                          </span>
                        )}
                        {isSingleDb && (
                          <span className="inline-flex items-center rounded border border-cyan-500/35 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-700 dark:text-cyan-300">
                            1 mancuerna
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="space-y-1">
                      {ex.sets.map((s, sIdx) => (
                        <div key={sIdx} className="flex justify-between text-xs tabular-nums" style={{ color: 'var(--text-secondary)' }}>
                          <span>Serie {sIdx + 1}</span>
                          <span>
                            {s.durationSec && s.durationSec > 0 ? `${s.durationSec} seg` : `${s.reps} reps`}{' '}
                            {s.weightKg > 0
                              ? perDb
                                ? `× ${s.weightKg} kg c/u (${Math.round(s.weightKg * 2 * 100) / 100} kg)`
                                : `× ${s.weightKg} kg`
                              : '(peso corporal)'}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      <ImageLightboxModal
        open={Boolean(lightbox)}
        imageUrl={lightbox?.imageUrl}
        title={lightbox?.title ?? ''}
        subtitle={lightbox?.subtitle}
        canEdit={Boolean(lightbox?.canEdit)}
        canReset={Boolean(lightbox?.canEdit && lightbox.exerciseId && !lightbox.exerciseId.startsWith('ex_custom_'))}
        onClose={() => setLightbox(null)}
        onImageUpdated={
          lightbox?.exerciseId
            ? async (nextUrl) => {
                const res = await fetch(`/api/exercises/${encodeURIComponent(lightbox.exerciseId!)}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ imageUrl: nextUrl }),
                });
                if (res.ok) {
                  const data = await res.json();
                  const resolved = data?.exercise?.imageUrl ?? nextUrl;
                  setExerciseImageMap((prev) => ({ ...prev, [lightbox.exerciseId!]: resolved }));
                  setLightbox((prev) => (prev ? { ...prev, imageUrl: resolved } : null));
                }
              }
            : undefined
        }
        onResetImage={
          lightbox?.exerciseId
            ? async () => {
                const res = await fetch(`/api/exercises/${encodeURIComponent(lightbox.exerciseId!)}`, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ imageUrl: null }),
                });
                if (res.ok) {
                  const data = await res.json();
                  const resolved = data?.exercise?.imageUrl ?? null;
                  setExerciseImageMap((prev) => ({ ...prev, [lightbox.exerciseId!]: resolved }));
                  setLightbox((prev) => (prev ? { ...prev, imageUrl: resolved } : null));
                }
              }
            : undefined
        }
      />
    </div>
  );
}
