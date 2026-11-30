'use client';

import Link from 'next/link';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Heart, Image as ImageIcon, Plus, Search, Trash2, X } from 'lucide-react';
import { useActiveAccount } from '@/components/AccountProvider';
import ImageUploadControl from '@/components/ImageUploadControl';
import ActivityDurationInput from '@/components/ActivityDurationInput';
import { activityLocalDate, replaceActivityLocalDate } from '@/lib/activity-date';
import { parseActivityDuration, splitActivityDuration } from '@/lib/activity-duration';
import { RangeSummary } from '@/components/RangeSummary';
import { SportBadge } from '@/components/SportBadge';
import { TogetherToggleButton, getTogetherLabel } from '@/components/TogetherControl';
import { TimeRangeSelector, type CalendarDayStat } from '@/components/TimeRangeSelector';
import {
  formatDistanceKm,
  formatDuration,
  formatDurationClock,
  formatPaceMinKm,
  formatSpeedKmh,
  getEffectiveAvgSpeedMs,
  getEffectiveDistanceMeters,
  getEffectiveRecordedMetric,
  getEffectiveDurationSec,
} from '@/lib/metrics';
import {
  buildDayStatsMap,
  dayKeyOfIso,
  filterActivitiesByIsoRange,
  groupActivitiesByDay,
  resolveRange,
  todayKey,
  type RangeMode,
} from '@/lib/time-range';
import type { Activity, GearItem, SportType } from '@/types';

const FILTERS: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'Todas' },
  { id: 'running', label: 'Correr' },
  { id: 'trail', label: 'Trail Running' },
  { id: 'mountain', label: 'Senderismo' },
  { id: 'walking', label: 'Caminar' },
  { id: 'mywhoosh', label: 'MyWhoosh' },
  { id: 'cycling', label: 'Ciclismo Ext.' },
  { id: 'strength', label: 'Fuerza en Casa' },
];

export default function ActivitiesPage() {
  const activeAccount = useActiveAccount();
  const togetherLabel = getTogetherLabel(activeAccount);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [gear, setGear] = useState<GearItem[]>([]);
  const [sport, setSport] = useState('all');
  const [onlyTogether, setOnlyTogether] = useState(false);
  const [togglingIds, setTogglingIds] = useState<Record<string, boolean>>({});
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [showManual, setShowManual] = useState(false);

  // Selector de franjas de tiempo (estilo Samsung Health: Días / Semanas / Meses)
  const [mounted, setMounted] = useState(false);
  const [rangeMode, setRangeMode] = useState<RangeMode>('all');
  const [anchorKey, setAnchorKey] = useState('');
  const calendarCacheRef = useRef<{ key: string; stats: Record<string, CalendarDayStat> }>({
    key: '',
    stats: {},
  });

  useEffect(() => {
    setMounted(true);
    setAnchorKey((prev) => prev || todayKey());
  }, []);

  const range = useMemo(() => resolveRange(rangeMode, anchorKey || todayKey()), [rangeMode, anchorKey]);
  const selectedActivities = useMemo(
    () =>
      rangeMode === 'all'
        ? activities
        : filterActivitiesByIsoRange(activities, range.selectedStart, range.selectedEnd),
    [activities, range.selectedStart, range.selectedEnd, rangeMode]
  );
  const dayGroups = useMemo(() => groupActivitiesByDay(selectedActivities), [selectedActivities]);
  const groupByDay = rangeMode === 'week' || rangeMode === 'month';

  const loadDayStats = useCallback(
    async (fromIso: string, toIso: string): Promise<Record<string, CalendarDayStat>> => {
      const filterKey = `${sport}|${onlyTogether ? '1' : '0'}|${q.trim().toLowerCase()}`;
      const cacheKey = `${filterKey}|${fromIso}|${toIso}`;
      if (calendarCacheRef.current.key === cacheKey) return calendarCacheRef.current.stats;

      const params = new URLSearchParams({ from: fromIso, to: toIso });
      if (sport !== 'all') params.set('sport', sport);
      if (onlyTogether) params.set('together', '1');
      if (q.trim()) params.set('q', q.trim());

      const res = await fetch(`/api/activities?${params.toString()}`, { cache: 'no-store' });
      if (!res.ok) return {};
      const data = await res.json();
      const dayMap = buildDayStatsMap((data.activities ?? []) as Activity[]);
      const stats: Record<string, CalendarDayStat> = {};
      for (const [key, stat] of Object.entries(dayMap)) {
        stats[key] = { sessions: stat.sessions, minutes: Math.round(stat.durationSec / 60) };
      }
      calendarCacheRef.current = { key: cacheKey, stats };
      return stats;
    },
    [onlyTogether, q, sport]
  );

  // Form state manual
  const [title, setTitle] = useState('');
  const [mSport, setMSport] = useState<SportType>('running');
  const [duration, setDuration] = useState(() => splitActivityDuration(45 * 60));
  const [manualError, setManualError] = useState<string | null>(null);
  const [manualDate, setManualDate] = useState('');
  const [creatingManual, setCreatingManual] = useState(false);
  const [distanceKm, setDistanceKm] = useState(8);
  const [elevationGain, setElevationGain] = useState(120);
  const [avgHr, setAvgHr] = useState('');
  const [avgWatts, setAvgWatts] = useState('');
  const [rpe, setRpe] = useState(6);
  const [gearId, setGearId] = useState('');
  const [doneTogether, setDoneTogether] = useState(false);
  const [description, setDescription] = useState('');
  const [manualImages, setManualImages] = useState<string[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams();
    if (sport !== 'all') params.set('sport', sport);
    if (onlyTogether) params.set('together', '1');
    if (q.trim()) params.set('q', q.trim());
    if (range.windowStart) params.set('from', range.windowStart);
    if (range.windowEnd) params.set('to', range.windowEnd);

    const [actRes, gearRes] = await Promise.all([
      fetch(`/api/activities?${params.toString()}`, { cache: 'no-store' }),
      fetch('/api/gear', { cache: 'no-store' }),
    ]);
    const actData = await actRes.json();
    const gearData = await gearRes.json();
    setActivities(actData.activities ?? []);
    setGear(gearData.gear ?? []);
    calendarCacheRef.current = { key: '', stats: {} };
    setLoading(false);
  }, [sport, onlyTogether, q, range.windowStart, range.windowEnd]);

  useEffect(() => {
    load();
    const onReload = () => load();
    window.addEventListener('bilifit:activities-reloaded', onReload);
    return () => window.removeEventListener('bilifit:activities-reloaded', onReload);
  }, [load]);

  async function handleCreateManual(e: React.FormEvent) {
    e.preventDefault();
    const durationSec = parseActivityDuration(duration);
    if (durationSec === null || durationSec < 1) { setManualError('Introduce una duración válida entre 1 segundo y 7 días.'); return; }
    const startedAt = replaceActivityLocalDate(new Date(), manualDate);
    if (!startedAt) { setManualError('Introduce una fecha de actividad válida.'); return; }
    setManualError(null);
    setCreatingManual(true);
    try {
      const res = await fetch('/api/activities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title, sport: mSport, startedAt, localDate: manualDate, durationSec,
          distanceKm: mSport === 'strength' ? 0 : distanceKm,
          elevationGain: mSport === 'strength' ? 0 : elevationGain,
          avgHr: avgHr ? Number(avgHr) : null,
          avgWatts: avgWatts ? Number(avgWatts) : null,
          rpe, gearId: gearId || null, doneTogether, description, images: manualImages,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setManualError(data?.error || 'No se pudo guardar la actividad.');
        return;
      }
      setTitle('');
      setDescription('');
      setManualImages([]);
      setDoneTogether(false);
      setShowManual(false);
      // Mostrar el día elegido, no necesariamente el de hoy.
      if (rangeMode !== 'all' && anchorKey !== manualDate) {
        setAnchorKey(manualDate); // el efecto recarga con el nuevo intervalo
      } else {
        await load();
      }
    } catch {
      setManualError('Error de conexión al guardar la actividad.');
    } finally {
      setCreatingManual(false);
    }
  }

  async function handleToggleTogether(e: React.MouseEvent, act: Activity) {
    e.preventDefault();
    e.stopPropagation();
    const nextVal = !Boolean(act.doneTogether);
    setTogglingIds((prev) => ({ ...prev, [act.id]: true }));
    setActivities((prev) =>
      prev.map((item) => (item.id === act.id ? { ...item, doneTogether: nextVal } : item))
    );
    try {
      const res = await fetch(`/api/activities/${act.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ doneTogether: nextVal }),
      });
      if (!res.ok) {
        await load();
      } else if (onlyTogether && !nextVal) {
        setActivities((prev) => prev.filter((item) => item.id !== act.id));
      }
    } finally {
      setTogglingIds((prev) => ({ ...prev, [act.id]: false }));
    }
  }

  async function handleDelete(e: React.MouseEvent, id: string) {
    e.preventDefault();
    e.stopPropagation();
    await fetch(`/api/activities/${id}`, { method: 'DELETE' });
    await load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Historial de Actividades</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
            Unifica sesiones de MyWhoosh, reloj Huawei, rutas GPS de montaña y entrenos de fuerza en casa.
          </p>
        </div>

        <button
          type="button"
          onClick={() => { if (!showManual) { setManualDate(activityLocalDate(new Date())); setManualError(null); } setShowManual((v) => !v); }}
          className="inline-flex items-center gap-2 rounded-xl bg-primary hover:bg-primaryhover px-4 py-2.5 text-sm font-semibold text-onprimary transition-colors"
        >
          {showManual ? <X className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
          {showManual ? 'Cancelar' : 'Registrar Manual'}
        </button>
      </div>

      {showManual && (
        <form onSubmit={handleCreateManual} className="card-surface p-5 space-y-4">
          <h2 className="text-base font-bold">Registrar Actividad Manualmente</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>
                Deporte
              </label>
              <select
                value={mSport}
                onChange={(e) => setMSport(e.target.value as SportType)}
                className="w-full rounded-lg border px-3 py-2 text-sm"
                style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }}
              >
                <option value="running">Correr</option>
                <option value="trail">Trail Running</option>
                <option value="mountain">Senderismo</option>
                <option value="walking">Caminar</option>
                <option value="mywhoosh">MyWhoosh (Bici Indoor)</option>
                <option value="cycling">Ciclismo Exterior</option>
                <option value="strength">Fuerza en Casa</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>
                Título (opcional)
              </label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ej. Rodaje por el río (por defecto: Deporte · fecha)"
                className="w-full rounded-lg border px-3 py-2 text-sm"
                style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }}
              />
            </div>

            <div>
              <label htmlFor="manual-activity-date" className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>Fecha de realización</label>
              <input id="manual-activity-date" type="date" required value={manualDate} onChange={(e) => setManualDate(e.target.value)} className="w-full rounded-lg border px-3 py-2 text-sm" style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }} />
              <p className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>Se usa la hora actual en tu zona horaria.</p>
            </div>
            <div>
              <ActivityDurationInput value={duration} onChange={setDuration} />
              {manualError && <p role="alert" className="mt-1 text-xs text-rose-500">{manualError}</p>}
            </div>

            {mSport !== 'strength' && (
              <>
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>
                    Distancia (km)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={0.1}
                    value={distanceKm}
                    onChange={(e) => setDistanceKm(Number(e.target.value))}
                    className="w-full rounded-lg border px-3 py-2 text-sm"
                    style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }}
                  />
                </div>
                <div>
                  <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>
                    Desnivel + (m)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={elevationGain}
                    onChange={(e) => setElevationGain(Number(e.target.value))}
                    className="w-full rounded-lg border px-3 py-2 text-sm"
                    style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }}
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>
                FC Media (ppm, opcional)
              </label>
              <input
                type="number"
                value={avgHr}
                onChange={(e) => setAvgHr(e.target.value)}
                placeholder="150"
                className="w-full rounded-lg border px-3 py-2 text-sm"
                style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }}
              />
            </div>

            {(mSport === 'mywhoosh' || mSport === 'cycling') && (
              <div>
                <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>
                  Potencia Media (W, opcional)
                </label>
                <input
                  type="number"
                  value={avgWatts}
                  onChange={(e) => setAvgWatts(e.target.value)}
                  placeholder="220"
                  className="w-full rounded-lg border px-3 py-2 text-sm"
                  style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }}
                />
              </div>
            )}

            <div>
              <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>
                Material usado (zapatillas/bici)
              </label>
              <select
                value={gearId}
                onChange={(e) => setGearId(e.target.value)}
                className="w-full rounded-lg border px-3 py-2 text-sm"
                style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }}
              >
                <option value="">Automático por deporte</option>
                {gear.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs mb-1" style={{ color: 'var(--text-secondary)' }}>
                RPE ({rpe}/10)
              </label>
              <input
                type="range"
                min={1}
                max={10}
                value={rpe}
                onChange={(e) => setRpe(Number(e.target.value))}
                className="w-full accent-primary mt-2"
              />
            </div>
          </div>

          <div className="flex items-center justify-between flex-wrap gap-3">
            <TogetherToggleButton
              compact
              active={doneTogether}
              onClick={() => setDoneTogether((v) => !v)}
            />
          </div>

          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Sensaciones o notas..."
            className="w-full rounded-lg border px-3 py-2 text-base sm:text-sm"
            style={{ background: 'var(--bg-card-elevated)', borderColor: 'var(--border-subtle)' }}
          />

          <div className="rounded-xl border p-3.5 space-y-2" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-card-elevated)' }}>
            <div className="text-xs font-semibold flex items-center gap-1.5" style={{ color: 'var(--text-secondary)' }}>
              <Camera className="h-3.5 w-3.5 text-purple-400" />
              Imagen del entrenamiento (opcional)
            </div>
            <ImageUploadControl
              label="Foto"
              value={manualImages[0] ?? null}
              onChange={(url) => setManualImages(url ? [url] : [])}
              compact
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={creatingManual}
              className="rounded-xl bg-emerald-600 hover:bg-emerald-500 px-5 py-2 text-sm font-semibold text-white"
            >
              {creatingManual ? 'Guardando…' : 'Guardar Actividad'}
            </button>
          </div>
        </form>
      )}

      {/* Selector de franjas de tiempo + resumen */}
      {mounted ? (
        <>
          <TimeRangeSelector
            mode={rangeMode}
            anchorKey={anchorKey}
            range={range}
            loadDayStats={loadDayStats}
            onModeChange={setRangeMode}
            onAnchorChange={(key) => {
              if (rangeMode === 'all') setRangeMode('day');
              setAnchorKey(key);
            }}
          />

          <RangeSummary
            range={range}
            activities={activities}
            onPickBucket={(bucketKey) => {
              setAnchorKey(bucketKey);
              if (rangeMode === 'all') setRangeMode('month');
            }}
          />
        </>
      ) : (
        <div className="card-surface p-5 space-y-3">
          <div className="h-8 w-64 rounded-full bg-sunken animate-pulse" />
          <div className="h-28 rounded-xl bg-sunken animate-pulse" />
        </div>
      )}

      {/* Filtros y buscador */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setSport(f.id)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                sport === f.id ? 'bg-primary text-onprimary border-primary' : 'hover:bg-sunken'
              }`}
              style={sport !== f.id ? { borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' } : undefined}
            >
              {f.label}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={onlyTogether}
            onClick={() => setOnlyTogether((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
              onlyTogether
                ? 'bg-rose-500 text-white border-rose-500'
                : 'hover:bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/35'
            }`}
          >
            <Heart className={`h-3.5 w-3.5 ${onlyTogether ? 'fill-current' : ''}`} />
            {togetherLabel}
          </button>
        </div>

        <div className="relative w-full md:w-64">
          <Search className="h-4 w-4 absolute left-3 top-2.5" style={{ color: 'var(--text-muted)' }} />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar actividad..."
            className="w-full rounded-xl border pl-9 pr-3 py-2 text-sm"
            style={{ background: 'var(--bg-card)', borderColor: 'var(--border-subtle)' }}
          />
        </div>
      </div>

      {/* Listado */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold capitalize">
          {rangeMode === 'all'
            ? 'Todas las actividades'
            : `${selectedActivities.length} ${
                selectedActivities.length === 1 ? 'actividad' : 'actividades'
              } · ${range.selectedLabel}`}
        </h2>
        {rangeMode !== 'all' && (
          <button
            type="button"
            onClick={() => setRangeMode('all')}
            className="rounded-xl border px-3 py-1.5 text-xs font-semibold hover:bg-sunken"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
          >
            Ver todo el historial
          </button>
        )}
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-20 rounded-2xl bg-sunken animate-pulse" />
          ))}
        </div>
      ) : selectedActivities.length === 0 ? (
        <div className="card-surface p-10 text-center space-y-2">
          <div className="font-semibold">
            {rangeMode === 'all'
              ? 'No hay actividades con este filtro'
              : `Sin actividades en ${range.selectedLabel.toLowerCase()}`}
          </div>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {rangeMode === 'all'
              ? 'Prueba otro filtro, registra una sesión manual o importa un archivo desde Strava / MyWhoosh.'
              : 'Usa las flechas o el calendario para moverte a otra franja, cambia de pestaña o registra una sesión manual.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {selectedActivities.map((act, idx) => {
            const dayKey = dayKeyOfIso(act.startedAt);
            const prevKey = idx > 0 ? dayKeyOfIso(selectedActivities[idx - 1].startedAt) : null;
            const group = groupByDay && dayKey && dayKey !== prevKey ? dayGroups.find((g) => g.key === dayKey) : null;
            return (
            <Fragment key={act.id}>
            {group && (
              <div
                className="flex items-center justify-between gap-3 px-1 pt-2 pb-0.5 text-xs font-semibold"
                style={{ color: 'var(--text-muted)' }}
              >
                <span className="capitalize">{group.label}</span>
                <span className="tabular-nums">
                  {formatDurationClock(group.durationSec)}
                  {group.calories > 0 && ` · ${group.calories} kcal`}
                  {group.sessions > 1 && ` · ${group.sessions} sesiones`}
                </span>
              </div>
            )}
            <Link
              href={`/actividades/${act.id}`}
              className="card-surface p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:border-primary/50 transition-colors"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <SportBadge sport={act.sport} subSport={act.subSport} />
                  <span
                    className="text-[11px] uppercase px-2 py-0.5 rounded-md border"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                  >
                    {act.source}
                  </span>
                  {act.worldName && (
                    <span className="text-[11px] px-2 py-0.5 rounded-md bg-cyan-500/15 text-cyan-700 dark:text-cyan-300">
                      {act.worldName}
                    </span>
                  )}
                  <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    {new Date(act.startedAt).toLocaleDateString('es-ES', {
                      weekday: 'short',
                      day: '2-digit',
                      month: 'short',
                      year: 'numeric',
                    })}
                  </span>
                </div>
                <div className="font-semibold text-base flex items-center gap-2">
                  <span>{act.title}</span>
                  {act.images && act.images.length > 0 && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-700 dark:text-purple-300">
                      <ImageIcon className="h-3 w-3" /> {act.images.length}
                    </span>
                  )}
                </div>
                {act.gearName && (
                  <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    Material: {act.gearName}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between sm:justify-end gap-4 sm:gap-5">
                {act.images && act.images.length > 0 && (
                  <img
                    src={act.images[0]}
                    alt={act.title}
                    className="w-12 h-12 rounded-xl object-cover border shrink-0 bg-[#161b26] hidden sm:block"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                )}
                <div className="flex flex-wrap items-center gap-4 text-xs tabular-nums">
                  {act.distanceMeters > 0 && (
                    <div>
                      <div style={{ color: 'var(--text-muted)' }}>Distancia</div>
                      <div className="font-bold text-sm">{formatDistanceKm(getEffectiveDistanceMeters(act))}</div>
                    </div>
                  )}
                  <div>
                    <div style={{ color: 'var(--text-muted)' }}>Duración</div>
                    <div className="font-bold text-sm">{formatDurationClock(getEffectiveDurationSec(act))}</div>
                  </div>
                  {(act.sport === 'running' ||
                    act.sport === 'trail' ||
                    act.sport === 'mountain' ||
                    act.sport === 'walking') &&
                    getEffectiveAvgSpeedMs(act) && (
                    <div>
                      <div style={{ color: 'var(--text-muted)' }}>Ritmo</div>
                      <div className="font-bold text-sm">{formatPaceMinKm(getEffectiveAvgSpeedMs(act))}</div>
                    </div>
                  )}
                  {(act.sport === 'mywhoosh' || act.sport === 'cycling') && getEffectiveAvgSpeedMs(act) && (
                    <div>
                      <div style={{ color: 'var(--text-muted)' }}>Vel.</div>
                      <div className="font-bold text-sm">{formatSpeedKmh(getEffectiveAvgSpeedMs(act))}</div>
                    </div>
                  )}
                  {getEffectiveRecordedMetric(act, 'avgWatts') && (
                    <div>
                      <div style={{ color: 'var(--text-muted)' }}>Potencia</div>
                      <div className="font-bold text-sm text-cyan-400">
                        {getEffectiveRecordedMetric(act, 'avgWatts')} W{!act.excludedLapKeys?.length && act.normalizedPower ? ` (NP ${act.normalizedPower})` : ''}
                      </div>
                    </div>
                  )}
                  {(getEffectiveRecordedMetric(act, 'elevationGain') ?? 0) > 15 && (
                    <div>
                      <div style={{ color: 'var(--text-muted)' }}>Desnivel</div>
                      <div className="font-bold text-sm text-emerald-400">+{getEffectiveRecordedMetric(act, 'elevationGain')} m</div>
                    </div>
                  )}
                  {(act.sport === 'running' ||
                    act.sport === 'trail' ||
                    act.sport === 'mountain' ||
                    act.sport === 'walking') &&
                    (getEffectiveRecordedMetric(act, 'steps') ?? 0) > 0 && (
                    <div>
                      <div style={{ color: 'var(--text-muted)' }}>
                        Pasos{act.excludedLapKeys?.length || act.extras?.stepsEstimated ? ' (est.)' : ''}
                      </div>
                      <div className="font-bold text-sm">{(getEffectiveRecordedMetric(act, 'steps') ?? 0).toLocaleString('es-ES')}</div>
                    </div>
                  )}
                  {act.totalVolumeKg && (
                    <div>
                      <div style={{ color: 'var(--text-muted)' }}>Volumen</div>
                      <div className="font-bold text-sm text-purple-400">{act.totalVolumeKg} kg</div>
                    </div>
                  )}
                  <div>
                    <div style={{ color: 'var(--text-muted)' }}>Carga</div>
                    <div className="font-bold text-sm">{getEffectiveRecordedMetric(act, 'tss') ?? '—'} TSS</div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={Boolean(togglingIds[act.id])}
                    aria-pressed={Boolean(act.doneTogether)}
                    onClick={(e) => handleToggleTogether(e, act)}
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-all ${
                      act.doneTogether
                        ? 'border-rose-500 bg-rose-500 text-white shadow-sm hover:bg-rose-600'
                        : 'border-line bg-surface text-ink3 hover:border-rose-500/40 hover:text-rose-600 dark:hover:text-rose-300'
                    }`}
                    title={act.doneTogether ? `Quitar «${togetherLabel}»` : `Marcar «${togetherLabel}»`}
                  >
                    <Heart className={`h-3 w-3 ${act.doneTogether ? 'fill-current' : ''}`} />
                    <span className="hidden sm:inline">{togetherLabel}</span>
                  </button>

                  <button
                    type="button"
                    onClick={(e) => handleDelete(e, act.id)}
                    className="p-2 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-500/15 transition-colors"
                    title="Eliminar actividad"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </Link>
            </Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
}
