import * as XLSX from "xlsx";

/** Unduh teks sebagai file (CSV dsb.) di browser. */
export function downloadText(filename: string, text: string, mime = "text/csv") {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function csvEscape(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCSV(headers: string[], rows: unknown[][]): string {
  return [headers, ...rows].map((r) => r.map(csvEscape).join(";")).join("\n");
}

export function exportCSV(filename: string, headers: string[], rows: unknown[][]) {
  downloadText(filename, "﻿" + toCSV(headers, rows));
}

export function exportXLSX(
  filename: string,
  sheets: { name: string; headers: string[]; rows: unknown[][] }[]
) {
  const wb = XLSX.utils.book_new();
  for (const s of sheets) {
    const ws = XLSX.utils.aoa_to_sheet([s.headers, ...s.rows]);
    XLSX.utils.book_append_sheet(wb, ws, s.name.slice(0, 31));
  }
  XLSX.writeFile(wb, filename);
}

/** PDF sederhana: judul + tabel teks via jsPDF (tanpa styling berat). */
export async function exportPDF(
  filename: string,
  title: string,
  headers: string[],
  rows: unknown[][]
) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ orientation: rows[0] && rows[0].length > 5 ? "landscape" : "portrait" });
  doc.setFontSize(14);
  doc.text(title, 14, 16);
  doc.setFontSize(9);
  const colW = (doc.internal.pageSize.getWidth() - 28) / headers.length;
  let y = 26;
  const line = (cells: unknown[], bold = false) => {
    if (y > doc.internal.pageSize.getHeight() - 14) {
      doc.addPage();
      y = 16;
    }
    if (bold) doc.setFont("helvetica", "bold");
    cells.forEach((c, i) => {
      doc.text(String(c ?? "").slice(0, 28), 14 + i * colW, y, { maxWidth: colW - 2 });
    });
    if (bold) doc.setFont("helvetica", "normal");
    y += 6;
  };
  line(headers, true);
  rows.forEach((r) => line(r));
  doc.save(filename);
}
