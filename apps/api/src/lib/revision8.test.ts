import { describe, expect, test } from "bun:test";
import {
  acquisitionSource,
  clientOrderStep,
  samePartnerContact,
  isPartnerBusinessName,
} from "./revision8";

describe("Доработка 8", () => {
  test("название партнёра не требует записи в справочнике", () => {
    expect(isPartnerBusinessName("Сникер Клин — мастерская")).toBe(true);
    expect(isPartnerBusinessName("Два брата")).toBe(true);
    expect(isPartnerBusinessName("Василий Петров")).toBe(false);
  });
  test("не подменяет источник неизвестного обращения мессенджером", () => {
    expect(acquisitionSource("TELEGRAM")).toBeNull();
    expect(acquisitionSource("VK")).toBe("Вконтакте");
  });
  test("исключает партнёра по телефону, сохраняет обычного тёзку", () => {
    const p = {
      name: "Сникер Клин",
      phoneNorm: "79111234567",
      contact: "Василий",
    };
    expect(samePartnerContact({ phone: "8 (911) 123-45-67" }, p)).toBe(true);
    expect(samePartnerContact({ name: "Сникер-клин" }, p)).toBe(true);
    expect(samePartnerContact({ name: "Василий Петров" }, p)).toBe(false);
  });
  test("клиент видит четыре понятных этапа", () => {
    expect(clientOrderStep({ name: "Приёмка изделия", kind: "OPEN" })).toBe(0);
    expect(clientOrderStep({ name: "Цех", kind: "OPEN" })).toBe(1);
    expect(clientOrderStep({ name: "Выдача заказа", kind: "OPEN" })).toBe(2);
    expect(clientOrderStep({ name: "Успех", kind: "WON" })).toBe(3);
    expect(clientOrderStep({ name: "Отказ", kind: "LOST" })).toBeNull();
  });
});
