/** Скачивание PDF отдельно от диалога печати браузера. */
export async function downloadPdfSheet(name: string): Promise<void> {
  const sheet = document.querySelector<HTMLElement>(".doc-print-area");
  if (!sheet) throw new Error("Откройте квитанцию перед скачиванием");
  await document.fonts.ready;
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import("html2canvas"),
    import("jspdf"),
  ]);
  const canvas = await html2canvas(sheet, {
    scale: 2,
    backgroundColor: "#ffffff",
    useCORS: true,
    windowWidth: 1200,
  });
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  const pageHeight = Math.floor((canvas.width * 297) / 210);
  // Короткую квитанцию помещаем целиком: подписи не отрываются на второй лист.
  if (canvas.height <= pageHeight * 1.3) {
    const width = Math.min(210, (297 * canvas.width) / canvas.height);
    pdf.addImage(
      canvas.toDataURL("image/jpeg", 0.96),
      "JPEG",
      (210 - width) / 2,
      0,
      width,
      (canvas.height * width) / canvas.width,
    );
    pdf.save(`${name}.pdf`);
    return;
  }
  for (let y = 0; y < canvas.height; y += pageHeight) {
    if (y) pdf.addPage();
    const part = document.createElement("canvas");
    part.width = canvas.width;
    part.height = Math.min(pageHeight, canvas.height - y);
    part
      .getContext("2d")!
      .drawImage(
        canvas,
        0,
        y,
        canvas.width,
        part.height,
        0,
        0,
        canvas.width,
        part.height,
      );
    pdf.addImage(
      part.toDataURL("image/jpeg", 0.96),
      "JPEG",
      0,
      0,
      210,
      (part.height * 210) / part.width,
    );
  }
  pdf.save(`${name}.pdf`);
}
