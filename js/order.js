// Ordine dei riquadri, scelto dall'utente e ricordato sul telefono.
const KEY = 'ordine';

export function load(storage) {
  try {
    return JSON.parse(storage.getItem(KEY)) ?? [];
  } catch {
    return [];
  }
}

// I riquadri mai ordinati restano in fondo, nell'ordine di partenza.
export function sortIds(ids, saved) {
  const rank = (id) => (saved.includes(id) ? saved.indexOf(id) : saved.length);
  return [...ids].sort((a, b) => rank(a) - rank(b));
}

// I riquadri non visibili ora (es. in demo mancano alcuni) non vengono dimenticati.
export function save(storage, ids) {
  storage.setItem(KEY, JSON.stringify([...ids, ...load(storage).filter((id) => !ids.includes(id))]));
}

// Trascinamento tramite la maniglia di ogni riquadro.
export function enableDrag(container, onChange) {
  let dragged = null;
  let y = 0;
  let timer = null;

  const move = (event) => {
    y = event.clientY;
    const over = document.elementFromPoint(event.clientX, event.clientY)?.closest('.tile');
    if (!over || over === dragged || over.parentElement !== container) return;
    const all = [...container.children];
    over[all.indexOf(dragged) < all.indexOf(over) ? 'after' : 'before'](dragged);
  };
  const end = () => {
    if (!dragged) return;
    clearInterval(timer);
    dragged.classList.remove('dragged');
    dragged = null;
    removeEventListener('pointermove', move);
    onChange([...container.children].map((el) => el.dataset.id));
  };

  container.addEventListener('pointerdown', (event) => {
    const handle = event.target.closest('.handle');
    if (!handle || dragged) return;
    event.preventDefault();
    dragged = handle.closest('.tile');
    dragged.classList.add('dragged');
    y = event.clientY;
    // Scorre la pagina quando si trascina vicino al bordo.
    timer = setInterval(() => {
      if (y < 90) scrollBy(0, -12);
      else if (y > innerHeight - 90) scrollBy(0, 12);
    }, 30);
    addEventListener('pointermove', move);
    addEventListener('pointerup', end, { once: true });
    addEventListener('pointercancel', end, { once: true });
  });
}
