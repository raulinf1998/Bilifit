import { buildRoutineItemFromExercise, resolveIsPerDumbbell } from '@/lib/home-workouts';
import { planSetRows } from '@/lib/workout-prefill';
import type { Exercise, StrengthPrefillExercise, StrengthSetLog } from '@/types';

/** Crea una fila independiente del catálogo y de la rutina guardada. */
export function createSessionExercise(exercise: Exercise, previous?: StrengthPrefillExercise | null) {
  const item = buildRoutineItemFromExercise(exercise);
  item.requiredEquipment = [...item.requiredEquipment];
  const rows = planSetRows(item, previous);
  const perDumbbell = resolveIsPerDumbbell(item, exercise.perDumbbell);
  const log: StrengthSetLog = {
    exerciseId: item.exerciseId,
    exerciseName: item.exerciseName,
    equipmentUsed: [...item.requiredEquipment],
    ...(perDumbbell ? { perDumbbell: true } : typeof item.perDumbbell === 'boolean' ? { perDumbbell: item.perDumbbell } : {}),
    sets: rows.sets,
  };
  return { item, rows, log };
}
