/**
 * Установка CRM как приложения (доработка 7, п. 9).
 *
 * Модуль включается флагом, поэтому и манифест, и service worker
 * подключаются на лету, а не жёстко в index.html: выключенный модуль не
 * должен оставлять браузеру ни ярлыка «установить», ни фонового скрипта.
 * Выключение действительно снимает регистрацию и чистит кеш оболочки —
 * иначе у того, кто уже поставил ярлык, приложение продолжало бы жить.
 */
import { useEffect } from "react";
import { useFeature } from "./queries7";

const MANIFEST_ID = "pwa-manifest";

function addManifest() {
  if (document.getElementById(MANIFEST_ID)) return;
  const link = document.createElement("link");
  link.id = MANIFEST_ID;
  link.rel = "manifest";
  link.href = "/manifest.webmanifest";
  document.head.appendChild(link);
}

function removeManifest() {
  document.getElementById(MANIFEST_ID)?.remove();
}

/**
 * Подключает или снимает PWA по состоянию флага.
 *
 * Вызывается один раз из оболочки приложения. В режиме разработки ничего не
 * делает: service worker кеширует оболочку и мешал бы горячей перезагрузке.
 */
export function usePwa(): void {
  const enabled = useFeature("pwa");

  useEffect(() => {
    if (import.meta.env.DEV) return;
    if (!("serviceWorker" in navigator)) return;

    if (enabled) {
      addManifest();
      // Регистрацию откладываем до полной загрузки: она не нужна раньше и
      // конкурировала бы за сеть с первым экраном
      const onLoad = () => {
        void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
      };
      if (document.readyState === "complete") onLoad();
      else window.addEventListener("load", onLoad, { once: true });
      return () => window.removeEventListener("load", onLoad);
    }

    removeManifest();
    void navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .then(() => caches?.keys())
      .then((keys) => Promise.all((keys ?? []).map((k) => caches.delete(k))))
      .catch(() => undefined);
  }, [enabled]);
}
