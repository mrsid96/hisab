import { useEffect, useRef } from 'react';

type BackHandler = () => void;

const stack: Array<{ id: symbol; handler: BackHandler }> = [];

/**
 * Registers an active modal/popup close handler onto a LIFO stack so Android
 * hardware Back always closes the topmost open popup first.
 */
export function useModalBackHandler(active: boolean, onClose: BackHandler): void {
  const handlerRef = useRef(onClose);
  handlerRef.current = onClose;

  useEffect(() => {
    if (!active) return;
    const id = Symbol('modal-back');
    stack.push({ id, handler: () => handlerRef.current() });

    return () => {
      const idx = stack.findIndex((item) => item.id === id);
      if (idx !== -1) {
        stack.splice(idx, 1);
      }
    };
  }, [active]);
}

/**
 * Invokes the topmost registered popup close handler, returning true if handled.
 */
export function dispatchTopModalBack(): boolean {
  const top = stack[stack.length - 1];
  if (!top) return false;
  top.handler();
  return true;
}
