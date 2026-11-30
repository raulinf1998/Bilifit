/**
 * Añade una entrada de historial para que «atrás» (también el botón físico)
 * vuelva a la misma página y podamos pedir confirmación sin desmontar la sesión.
 */
export function guardWorkoutNavigation(
  win: Pick<Window, 'history' | 'location' | 'addEventListener' | 'removeEventListener'>,
  onBack: () => void
): { release: (followBack?: boolean) => void } {
  const marker = `workout-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const key = '__bilifitWorkoutGuard';
  const initialUrl = win.location.href;
  let active = true;
  const addGuard = () => {
    // Mantener intactos los metadatos de Next.js y el resto del estado de la página.
    const state = win.history.state && typeof win.history.state === 'object' ? win.history.state : {};
    win.history.pushState({ ...state, [key]: marker }, '', initialUrl);
  };
  const onPopState = () => {
    if (!active) return;
    addGuard();
    onBack();
  };
  addGuard();
  win.addEventListener('popstate', onPopState);
  return {
    release(followBack = false) {
      if (!active) return;
      active = false;
      win.removeEventListener('popstate', onPopState);
      // Si ya navegamos a otra página, no tocar su historial.
      if (win.location.href === initialUrl && win.history.state?.[key] === marker) {
        if (followBack && win.history.length > 2) win.history.go(-2);
        else win.history.back();
      }
    },
  };
}
