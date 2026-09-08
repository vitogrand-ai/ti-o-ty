/**
 * Экспорт в Excel (.xlsx). Библиотека @e965/xlsx (~400 КБ) грузится лениво —
 * только в момент экспорта, бандл страниц не тяжелеет.
 * Паттерн перенесён из VIVA RENT CRM.
 */
export interface ExcelSheet {
  name: string;
  rows: Record<string, unknown>[];
}

export async function exportXlsx(filename: string, sheets: ExcelSheet[]) {
  const XLSX = await import("@e965/xlsx");
  const wb = XLSX.utils.book_new();
  for (const sheet of sheets) {
    const ws = XLSX.utils.json_to_sheet(sheet.rows);
    // Ширина колонок — по самому длинному значению
    const keys = Object.keys(sheet.rows[0] ?? {});
    ws["!cols"] = keys.map((k) => ({
      wch:
        Math.max(
          k.length,
          ...sheet.rows.map((r) => String(r[k] ?? "").length),
        ) + 2,
    }));
    // Excel ограничивает имя листа 31 символом и запрещает спецсимволы
    const safeName = sheet.name.replace(/[\\/?*[\]:]/g, " ").slice(0, 31);
    XLSX.utils.book_append_sheet(wb, ws, safeName);
  }
  const buf = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  const blob = new Blob([buf], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${filename}.xlsx`;
  a.click();
  URL.revokeObjectURL(url);
}
