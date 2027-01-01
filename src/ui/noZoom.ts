const typing = (): boolean => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '');

/**
 * La page ne se zoome pas : ni à deux doigts, ni d'un double appui, ni avec Ctrl et la molette, ni avec Ctrl et « + ». Un zoom parti par accident laissait
 * le joueur coincé, les boutons hors de l'écran. Revenir à la taille normale reste toujours permis, si le navigateur a zoomé avant que le jeu n'arrive.
 * Le reste est dans `index.html` : la ligne `viewport` et `touch-action`.
 */
export function lockZoom(): void {
  /** Zoom du navigateur (Ctrl et « + ») : 1, la taille normale. Zoom à deux doigts : le même, pour une partie de la page. */
  const page = (): number => (window.outerWidth || window.innerWidth) / Math.max(window.innerWidth, 1);
  const pinch = (): number => window.visualViewport?.scale ?? 1;

  window.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey) return;
      const back = e.deltaY > 0 ? page() > 1.03 || pinch() > 1.01 : page() < 0.97;
      if (!back) e.preventDefault();
    },
    { passive: false },
  );
  window.addEventListener(
    'keydown',
    (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const more = e.key === '+' || e.key === '=' || e.code === 'NumpadAdd';
      const less = e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract';
      if ((more && page() > 0.97) || (less && page() < 1.03)) e.preventDefault();
    },
    true,
  );
  // Safari, sur iPhone, iPad et Mac, annonce les gestes à deux doigts à sa façon
  for (const k of ['gesturestart', 'gesturechange'])
    document.addEventListener(k, (e) => pinch() < 1.01 && e.preventDefault(), { passive: false });

  // la page s'est quand même agrandie ou décalée (champ de texte sur iPhone) : elle reprend sa place dès que l'on a fini d'écrire
  const meta = document.querySelector<HTMLMetaElement>('meta[name=viewport]');
  const line = meta?.content ?? '';
  let turn = false;
  const home = (): void => {
    if (typing()) return;
    if (meta && pinch() > 1.02) {
      turn = !turn; // récrire cette ligne oblige le navigateur à revenir à l'échelle 1
      meta.content = turn ? `${line}, shrink-to-fit=no` : line;
    }
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
  };
  let later = 0;
  const soon = (): void => {
    window.clearTimeout(later);
    later = window.setTimeout(home, 250);
  };
  window.visualViewport?.addEventListener('resize', soon);
  document.addEventListener('focusout', soon);
}
