/**
 * Заглушка выключенного модуля доработки 7.
 *
 * Пункт меню скрыт, пока модуль выключен, но по прямой ссылке (закладка,
 * ссылка из письма) на страницу попасть можно. Пустой экран или ошибка 404
 * в такой ситуации выглядят как поломка — поэтому объясняем словами, что
 * раздел существует и как его включить.
 */
import {
  FEATURE_HINTS,
  FEATURE_LABELS,
  type FeatureKey,
} from "@crmbase/shared";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useAuth } from "../lib/auth";
import { useFeatures } from "../lib/queries7";
import { Loading } from "./ui";

export function FeatureGate({
  feature,
  children,
}: {
  feature: FeatureKey;
  children: ReactNode;
}) {
  const { user } = useAuth();
  const features = useFeatures();

  // Пока флаги не пришли, не показываем ни экран, ни заглушку: мигание
  // «модуль выключен» на каждой загрузке пугало бы сильнее пустого места.
  if (features.isLoading) return <Loading />;
  if (features.data?.[feature]) return <>{children}</>;

  const isAdmin = user?.role === "ADMIN";

  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-sand-300 py-20 text-center">
      <div className="mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-sand-100 text-2xl">
        🔒
      </div>
      <p className="font-display text-lg font-semibold">
        Модуль «{FEATURE_LABELS[feature]}» выключен
      </p>
      <p className="mt-2 max-w-md text-sm text-ink-900/50">
        {FEATURE_HINTS[feature]}
      </p>
      <p className="mt-4 max-w-md text-sm text-ink-900/40">
        {isAdmin
          ? "Включить можно в «Настройках», вкладка «Модули»."
          : "Раздел включает администратор в настройках CRM."}
      </p>
      {isAdmin && (
        <Link to="/settings" className="btn-outline mt-5">
          Открыть настройки
        </Link>
      )}
    </div>
  );
}
