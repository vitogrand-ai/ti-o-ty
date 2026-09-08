import { Component, type ReactNode } from "react";

/**
 * Глобальная граница ошибок: ловит краши рендера и показывает понятный экран
 * вместо белой страницы. Без неё любая необработанная ошибка компонента ломала
 * весь интерфейс.
 */
export class AppErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error("Ошибка интерфейса:", error);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
          <div className="text-4xl">😕</div>
          <h1 className="text-xl font-semibold">Что-то пошло не так</h1>
          <p className="max-w-md text-ink-900/55">
            Произошла ошибка в интерфейсе. Обновите страницу — если проблема
            повторяется, сообщите нам.
          </p>
          <button
            type="button"
            className="btn-primary"
            onClick={() => window.location.reload()}
          >
            Обновить страницу
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
