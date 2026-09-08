import { useEffect, useReducer } from "react";

/**
 * Крошечный стор всплывающих уведомлений (тостов) без внешних зависимостей.
 * Модульное состояние + подписки: toast() вызывается откуда угодно (в т.ч. из
 * обработчиков React Query), а <Toaster/> отрисовывает список.
 */
export type ToastKind = "success" | "error";
export interface ToastItem {
  id: number;
  kind: ToastKind;
  text: string;
}

let items: ToastItem[] = [];
let seq = 1;
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};

/** Показать уведомление (само исчезает через 4 секунды). */
export function toast(text: string, kind: ToastKind = "success"): void {
  const id = seq++;
  items = [...items, { id, kind, text }];
  emit();
  setTimeout(() => dismissToast(id), 4000);
}

export function dismissToast(id: number): void {
  items = items.filter((t) => t.id !== id);
  emit();
}

/** Подписка на текущий список тостов (для контейнера). */
export function useToasts(): ToastItem[] {
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => {
    const l = () => force();
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  return items;
}
