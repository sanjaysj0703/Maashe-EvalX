/**
 * Universal 5-Format Export Engine
 * ------------------------------------------------------------
 * Supports:
 * 1. Excel (.xlsx) via SheetJS (XLSX)
 * 2. CSV (.csv) via Native JS (RFC 4180 + UTF-8 BOM)
 * 3. JSON (.json) via Native JS
 * 4. Word (.docx) via docx.js
 * 5. PDF (.pdf) via jsPDF + jspdf-autotable
 */
(function (global) {
  'use strict';

  const { showToast, showLoading, hideLoading } = global.AuthUI;

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function csvEscape(value) {
    const str = value === null || value === undefined ? '' : String(value);
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  /**
   * Export structured tabular data.
   * @param {Object} opts
   * @param {'xlsx'|'csv'|'json'|'docx'|'pdf'} opts.format
   * @param {string} opts.filenameBase - without extension
   * @param {string} opts.title - document title
   * @param {string} [opts.subtitle] - optional subtitle
   * @param {Array<{key:string, label:string}>} opts.columns
   * @param {Array<Object>} opts.rows
   */
  async function exportRecords({ format, filenameBase, title, subtitle = '', columns, rows }) {
    if (!rows || rows.length === 0) {
      showToast('No records available to export for the current selection.', 'warning');
      return;
    }

    const cleanRows = rows.map((row) => {
      const mapped = {};
      columns.forEach((col) => {
        mapped[col.label] = row[col.key] !== undefined && row[col.key] !== null ? row[col.key] : '';
      });
      return mapped;
    });

    const dateStamp = new Date().toISOString().slice(0, 10);
    const fullBase = `${filenameBase}-${dateStamp}`;

    try {
      showLoading(`Generating ${format.toUpperCase()} export...`);

      if (format === 'json') {
        const payload = {
          title,
          subtitle,
          exportedAt: new Date().toISOString(),
          totalRecords: cleanRows.length,
          records: cleanRows
        };
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
        triggerDownload(blob, `${fullBase}.json`);
        showToast(`Exported ${cleanRows.length} records to JSON.`, 'success');
        return;
      }

      if (format === 'csv') {
        const header = columns.map((c) => csvEscape(c.label)).join(',');
        const body = rows
          .map((r) => columns.map((c) => csvEscape(r[c.key])).join(','))
          .join('\r\n');
        const csvContent = '\uFEFF' + header + '\r\n' + body;
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        triggerDownload(blob, `${fullBase}.csv`);
        showToast(`Exported ${rows.length} records to CSV.`, 'success');
        return;
      }

      if (format === 'xlsx') {
        if (!global.XLSX) {
          throw new Error('SheetJS (XLSX) library failed to load from CDN.');
        }
        const ws = global.XLSX.utils.json_to_sheet(cleanRows);
        const colWidths = columns.map((c) => {
          const maxLen = Math.max(
            c.label.length,
            ...rows.map((r) => String(r[c.key] ?? '').length)
          );
          return { wch: Math.min(Math.max(maxLen + 4, 12), 42) };
        });
        ws['!cols'] = colWidths;
        const wb = global.XLSX.utils.book_new();
        global.XLSX.utils.book_append_sheet(wb, ws, 'Report');
        global.XLSX.writeFile(wb, `${fullBase}.xlsx`);
        showToast(`Exported ${rows.length} records to Excel (.xlsx).`, 'success');
        return;
      }

      if (format === 'pdf') {
        if (!global.jspdf || !global.jspdf.jsPDF) {
          throw new Error('jsPDF library failed to load from CDN.');
        }
        const { jsPDF } = global.jspdf;
        const orientation = columns.length > 6 ? 'landscape' : 'portrait';
        const doc = new jsPDF({ orientation, unit: 'pt', format: 'a4' });

        doc.setFillColor(15, 23, 42);
        doc.rect(0, 0, doc.internal.pageSize.getWidth(), 64, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFontSize(16);
        doc.text(title, 32, 30);
        doc.setFontSize(9);
        doc.setTextColor(199, 210, 254);
        doc.text(`${subtitle ? subtitle + '  |  ' : ''}Generated: ${new Date().toLocaleString()}  |  Records: ${rows.length}`, 32, 48);

        doc.autoTable({
          startY: 80,
          head: [columns.map((c) => c.label)],
          body: rows.map((r) => columns.map((c) => String(r[c.key] ?? ''))),
          styles: { fontSize: 8, cellPadding: 5, overflow: 'linebreak' },
          headStyles: { fillColor: [79, 70, 229], textColor: 255, fontStyle: 'bold' },
          alternateRowStyles: { fillColor: [248, 250, 252] },
          margin: { left: 28, right: 28 }
        });

        doc.save(`${fullBase}.pdf`);
        showToast(`Exported ${rows.length} records to PDF.`, 'success');
        return;
      }

      if (format === 'docx') {
        if (!global.docx) {
          throw new Error('docx.js library failed to load from CDN.');
        }
        const {
          Document,
          Packer,
          Paragraph,
          TextRun,
          Table,
          TableRow,
          TableCell,
          WidthType,
          HeadingLevel,
          ShadingType
        } = global.docx;

        const headerRow = new TableRow({
          tableHeader: true,
          children: columns.map(
            (col) =>
              new TableCell({
                shading: { type: ShadingType.CLEAR, color: 'auto', fill: '4F46E5' },
                children: [
                  new Paragraph({
                    children: [new TextRun({ text: col.label, bold: true, color: 'FFFFFF', size: 18 })]
                  })
                ]
              })
          )
        });

        const dataRows = rows.map(
          (row, idx) =>
            new TableRow({
              children: columns.map(
                (col) =>
                  new TableCell({
                    shading:
                      idx % 2 === 1
                        ? { type: ShadingType.CLEAR, color: 'auto', fill: 'F8FAFC' }
                        : undefined,
                    children: [
                      new Paragraph({
                        children: [new TextRun({ text: String(row[col.key] ?? ''), size: 18 })]
                      })
                    ]
                  })
              )
            })
        );

        const wordDoc = new Document({
          sections: [
            {
              properties: {
                page: {
                  size: {
                    orientation: columns.length > 6 ? 'landscape' : 'portrait'
                  }
                }
              },
              children: [
                new Paragraph({
                  text: title,
                  heading: HeadingLevel.HEADING_1
                }),
                new Paragraph({
                  children: [
                    new TextRun({
                      text: `${subtitle ? subtitle + ' • ' : ''}Exported ${new Date().toLocaleString()} • Total Records: ${rows.length}`,
                      italics: true,
                      color: '64748B',
                      size: 18
                    })
                  ],
                  spacing: { after: 240 }
                }),
                new Table({
                  width: { size: 100, type: WidthType.PERCENTAGE },
                  rows: [headerRow, ...dataRows]
                })
              ]
            }
          ]
        });

        const blob = await Packer.toBlob(wordDoc);
        triggerDownload(blob, `${fullBase}.docx`);
        showToast(`Exported ${rows.length} records to Word (.docx).`, 'success');
        return;
      }

      throw new Error(`Unsupported export format: ${format}`);
    } catch (err) {
      console.error('Export error:', err);
      showToast(err.message || 'Export failed.', 'error');
    } finally {
      hideLoading();
    }
  }

  global.ExportService = {
    exportRecords
  };
})(window);
