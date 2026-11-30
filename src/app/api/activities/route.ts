import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { withAccount } from '@/lib/account-context';
import { normalizeActivityTimestamp } from '@/lib/activity-date';
import { MAX_ACTIVITY_DURATION_SEC } from '@/lib/activity-duration';
import { buildDefaultActivityTitleForDate, hasConcreteActivityName, resolveActivityTitle } from '@/lib/activity-naming';
import { createActivity, getAthleteProfile, listActivities } from '@/lib/db';
import { estimateActivityTSS } from '@/lib/metrics';
import { sanitizeImageList } from '@/lib/uploads';
import type { SportType } from '@/types';

function parseIsoBound(raw: string | null): string | null {
  if (!raw) return null;
  const ts = Date.parse(raw.trim());
  if (!Number.isFinite(ts)) return null;
  return new Date(ts).toISOString();
}

export async function GET(req: NextRequest) {
  return withAccount(req, () => {
    const sport = req.nextUrl.searchParams.get('sport') ?? undefined;
    const q = req.nextUrl.searchParams.get('q') ?? undefined;
    const togetherParam = req.nextUrl.searchParams.get('together');
    const doneTogether = togetherParam === '1' || togetherParam === 'true' ? true : undefined;
    const limitStr = req.nextUrl.searchParams.get('limit');
    const limit = limitStr ? Number(limitStr) : undefined;
    const from = parseIsoBound(req.nextUrl.searchParams.get('from'));
    const to = parseIsoBound(req.nextUrl.searchParams.get('to'));

    const activities = listActivities({
      sport,
      q,
      doneTogether,
      from: from ?? undefined,
      to: to ?? undefined,
      limit: limit && Number.isFinite(limit) ? limit : undefined,
    });
    return NextResponse.json({ activities, range: { from, to } });
  });
}

export async function POST(req: NextRequest) {
  return withAccount(req, async () => {
    try {
      const body = await req.json();
      const sport = (body.sport || 'running') as SportType;
      const rawTitle = String(body.title || '').trim();
      const startedAt = body.startedAt === undefined ? new Date().toISOString() : normalizeActivityTimestamp(body.startedAt);
      if (!startedAt) return NextResponse.json({ error: 'Introduce una fecha de actividad válida.' }, { status: 400 });
      if (body.localDate !== undefined && (typeof body.localDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.localDate) || !normalizeActivityTimestamp(body.localDate))) {
        return NextResponse.json({ error: 'Introduce una fecha de actividad válida.' }, { status: 400 });
      }
      const title = body.localDate && !hasConcreteActivityName(rawTitle)
        ? buildDefaultActivityTitleForDate(sport, body.localDate)
        : resolveActivityTitle(rawTitle, sport, startedAt);

      const profile = getAthleteProfile();
      const rawDuration = body.durationSec !== undefined ? Number(body.durationSec) : Math.round(Number(body.durationMin ?? 45) * 60);
      if (!Number.isFinite(rawDuration) || rawDuration < 1 || rawDuration > MAX_ACTIVITY_DURATION_SEC || !Number.isInteger(rawDuration)) {
        return NextResponse.json({ error: 'La duración debe estar entre 1 segundo y 7 días.' }, { status: 400 });
      }
      const durationSec = rawDuration;
      const distanceMeters = Math.max(0, Math.round(Number(body.distanceKm || 0) * 1000));
      const elevationGain = Math.max(0, Math.round(Number(body.elevationGain || 0)));
      const avgHr = body.avgHr ? Math.round(Number(body.avgHr)) : null;
      const avgWatts = body.avgWatts ? Math.round(Number(body.avgWatts)) : null;
      const rpe = body.rpe ? Number(body.rpe) : 6;

      const tss = estimateActivityTSS(
        {
          sport,
          durationSec,
          movingTimeSec: durationSec,
          avgWatts,
          normalizedPower: avgWatts,
          avgHr,
          rpe,
          elevationGain,
        },
        profile
      );

      const avgSpeedMs = distanceMeters > 0 && durationSec > 0 ? Math.round((distanceMeters / durationSec) * 100) / 100 : null;

      const activity = createActivity({
        id: `act_${crypto.randomUUID().slice(0, 12)}`,
        externalId: null,
        source: 'manual',
        sport,
        subSport: body.subSport ? String(body.subSport) : null,
        title,
        description: body.description ? String(body.description) : null,
        startedAt,
        durationSec,
        movingTimeSec: durationSec,
        distanceMeters,
        elevationGain,
        elevationLoss: Math.max(0, Math.round(Number(body.elevationLoss || elevationGain))),
        avgSpeedMs,
        maxSpeedMs: avgSpeedMs ? Math.round(avgSpeedMs * 1.25 * 100) / 100 : null,
        avgHr,
        maxHr: avgHr ? Math.min(profile.maxHr, avgHr + 18) : null,
        avgWatts,
        normalizedPower: avgWatts,
        maxWatts: avgWatts ? Math.round(avgWatts * 1.4) : null,
        avgCadence: body.avgCadence ? Math.round(Number(body.avgCadence)) : null,
        calories: Math.round((durationSec / 60) * (sport === 'strength' ? 6.5 : 10)),
        tss,
        rpe,
        gearId: body.gearId || null,
        worldName: body.worldName || null,
        polyline: null,
        startLat: null,
        startLon: null,
        points: [],
        strengthLogs: Array.isArray(body.strengthLogs) ? body.strengthLogs : [],
        totalVolumeKg: body.totalVolumeKg ? Number(body.totalVolumeKg) : null,
        doneTogether: Boolean(body.doneTogether),
        images: sanitizeImageList(body.images),
        createdAt: new Date().toISOString(),
      });

      return NextResponse.json({ activity }, { status: 201 });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'No se pudo crear la actividad' },
        { status: 400 }
      );
    }
  });
}
