import {
  formatDateDisplay,
  formatDateLong,
  formatMoney,
  formatWeightClean,
  computeRecordGrandTotal,
  numberToIndianWords,
  getTodayISO,
  COMPANY_INFO
} from './storage';

function cleanPdfString(str) {
  return String(str || '')
    .replace(/₹/g, 'Rs.')
    .replace(/•/g, '|')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[^\x20-\x7E]/g, '');
}

function approxPdfTextWidth(text, size, isBold) {
  let w = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 32) w += 0.28;
    else if ('ilI1.,:;|!'.indexOf(text[i]) >= 0) w += 0.28;
    else if ('MW@#%&'.indexOf(text[i]) >= 0) w += 0.84;
    else if (c >= 65 && c <= 90) w += isBold ? 0.70 : 0.65;
    else w += isBold ? 0.58 : 0.54;
  }
  return w * size;
}

/**
 * Generates an invoice PDF matching the reference INVOICE format:
 * - Default (singlePage = false): Max 24 items per page, serif INVOICE heading,
 *   company name + tagline on one line, left-aligned table columns, and multi-page support.
 * - Single Page (singlePage = true): Dynamically scales row heights/fonts to fit all items on 1 page.
 */
export function generateVectorInvoicePdfBytes({
  invoiceNo,
  customerName,
  date,
  paymentStatus,
  tempoHire,
  grandTotal,
  itemsList = [],
  billCategory,
  singlePage = false
}) {
  const dateStr = formatDateLong(date) || formatDateDisplay(date);

  const formattedRows = itemsList.map((item, idx) => ({
    no: `${idx + 1}`,
    name: item.name,
    qty: formatWeightClean(item.weight),
    unit: item.unit || (item.mode === 'per_100' ? '100 pcs' : 'kg'),
    rate: item.mode === 'lump_sum' || item.mode === 'free' || !item.rate ? '-' : formatMoney(item.rate),
    amount: item.mode === 'free' ? '0' : (item.amount ? formatMoney(item.amount) : '-')
  }));

  if (formattedRows.length === 0) {
    formattedRows.push({ no: '1', name: 'No items ordered', qty: '-', unit: 'kg', rate: '-', amount: '0' });
  }

  // Standard A4 dimensions
  const pageW = 595.28;
  const pageH = 841.89;

  // Margins matching reference PDF
  const tL = 46;
  const tR = pageW - 46; // 549.28
  const tableR = tL + 365; // Compact left-aligned table width matching reference PDF
  const tW = tableR - tL;

  // Column positions inside the invoice table (left-aligned cells matching reference)
  const c1 = tL + 32;   // #
  const c2 = tL + 178;  // Item
  const c3 = tL + 216;  // Qty
  const c4 = tL + 252;  // Unit
  const c5 = tL + 306;  // Rate (Rs)
                        // Amount (Rs): c5 to tableR

  function toPdfY(y) {
    return (pageH - y).toFixed(2);
  }

  function createDrawHelpers(ops) {
    function drawText(text, x, topY, font, size, r, g, b, align = 'left') {
      const safe = cleanPdfString(text);
      let drawX = x;
      const w = approxPdfTextWidth(safe, size, font === 'F2');
      if (align === 'center') drawX = x - w / 2;
      else if (align === 'right') drawX = x - w;
      ops.push(`BT /${font} ${size} Tf ${r} ${g} ${b} rg 1 0 0 1 ${drawX.toFixed(2)} ${toPdfY(topY)} Tm (${safe}) Tj ET`);
    }

    function drawTableHeader(y, thH = 22, fontSize = 9) {
      ops.push(`0.96 0.96 0.94 rg ${tL} ${toPdfY(y + thH)} ${tW.toFixed(2)} ${thH} re f`);
      ops.push(`0.82 0.83 0.80 RG 0.6 w ${tL} ${toPdfY(y + thH)} ${tW.toFixed(2)} ${thH} re S`);
      [c1, c2, c3, c4, c5].forEach(x => {
        ops.push(`${x.toFixed(2)} ${toPdfY(y)} m ${x.toFixed(2)} ${toPdfY(y + thH)} l S`);
      });

      const textY = y + thH * 0.66;
      drawText('#', tL + 6, textY, 'F1', fontSize, 0.25, 0.27, 0.25, 'left');
      drawText('Item', c1 + 6, textY, 'F1', fontSize, 0.25, 0.27, 0.25, 'left');
      drawText('Qty', c2 + 6, textY, 'F1', fontSize, 0.25, 0.27, 0.25, 'left');
      drawText('Unit', c3 + 6, textY, 'F1', fontSize, 0.25, 0.27, 0.25, 'left');
      drawText('Rate (Rs)', c4 + 6, textY, 'F1', fontSize, 0.25, 0.27, 0.25, 'left');
      drawText('Amount (Rs)', c5 + 6, textY, 'F1', fontSize, 0.25, 0.27, 0.25, 'left');
      return y + thH;
    }

    function drawTableRow(r, y, rowHeight, fontSize) {
      ops.push(`0.84 0.85 0.82 RG 0.5 w ${tL} ${toPdfY(y + rowHeight)} ${tW.toFixed(2)} ${rowHeight} re S`);
      [c1, c2, c3, c4, c5].forEach(x => {
        ops.push(`${x.toFixed(2)} ${toPdfY(y)} m ${x.toFixed(2)} ${toPdfY(y + rowHeight)} l S`);
      });

      const textOffsetY = rowHeight * 0.68;
      drawText(r.no, tL + 6, y + textOffsetY, 'F1', fontSize, 0.15, 0.17, 0.15, 'left');
      drawText(r.name, c1 + 6, y + textOffsetY, 'F1', fontSize, 0.08, 0.10, 0.08, 'left');
      drawText(r.qty, c2 + 6, y + textOffsetY, 'F1', fontSize, 0.08, 0.10, 0.08, 'left');
      drawText(r.unit, c3 + 6, y + textOffsetY, 'F1', fontSize, 0.15, 0.17, 0.15, 'left');
      drawText(r.rate, c4 + 6, y + textOffsetY, 'F1', fontSize, 0.08, 0.10, 0.08, 'left');
      drawText(r.amount, c5 + 6, y + textOffsetY, 'F1', fontSize, 0.08, 0.10, 0.08, 'left');
      return y + rowHeight;
    }

    function drawTotalsAndSignatory(startY, sub) {
      let curY = startY;
      // Full width divider under table
      ops.push(`0.65 0.67 0.65 RG 0.7 w ${tL} ${toPdfY(curY + 12)} m ${tR.toFixed(2)} ${toPdfY(curY + 12)} l S`);
      curY += 26;

      // Bordered Totals Grid matching reference PDF (empty grid cols + label col + amount col)
      const totColStart = tL + 148; // spans Item+Qty+Unit area into Rate & Amount
      const totLabelEnd = c5 - 2;
      const totValEnd = tableR - 58;
      const totBoxRight = tL + 306; // Clean bordered totals table width
      const rowH = 20;

      // Draw 3-row bordered grid matching reference Page 2
      const gCols = [tL, tL + 50, tL + 100, tL + 148, tL + 258, tL + 306];
      const totRows = [
        { label: 'Subtotal (Items)', val: `Rs ${formatMoney(sub)}`, bold: false, bg: true },
        { label: 'Tempo Hire / Delivery', val: `Rs ${formatMoney(tempoHire || 0)}`, bold: true, bg: false },
        { label: 'TOTAL DUE', val: `Rs ${formatMoney(grandTotal)}`, bold: true, bg: true }
      ];

      totRows.forEach(tr => {
        if (tr.bg) {
          ops.push(`0.96 0.96 0.94 rg ${tL} ${toPdfY(curY + rowH)} ${(gCols[5] - tL).toFixed(2)} ${rowH} re f`);
        }
        ops.push(`0.82 0.83 0.80 RG 0.6 w ${tL} ${toPdfY(curY + rowH)} ${(gCols[5] - tL).toFixed(2)} ${rowH} re S`);
        for (let i = 1; i < gCols.length - 1; i++) {
          ops.push(`${gCols[i].toFixed(2)} ${toPdfY(curY)} m ${gCols[i].toFixed(2)} ${toPdfY(curY + rowH)} l S`);
        }
        const f = tr.bold ? 'F2' : 'F1';
        drawText(tr.label, gCols[3] + 6, curY + 13.5, f, 8.8, 0.08, 0.10, 0.08, 'left');
        drawText(tr.val, gCols[4] + 6, curY + 13.5, f, 8.8, 0.08, 0.10, 0.08, 'left');
        curY += rowH;
      });

      // Amount in words
      curY += 24;
      const prefix = 'Amount in words: ';
      drawText(prefix, tL, curY, 'F2', 10, 0.08, 0.10, 0.08, 'left');
      const prefixW = approxPdfTextWidth(prefix, 10, true);
      drawText(numberToIndianWords(grandTotal), tL + prefixW, curY, 'F1', 10, 0.08, 0.10, 0.08, 'left');

      // Divider
      ops.push(`0.65 0.67 0.65 RG 0.7 w ${tL} ${toPdfY(curY + 10)} m ${tR.toFixed(2)} ${toPdfY(curY + 10)} l S`);

      // Signatory
      const sigY = curY + 28;
      drawText('For ', tL, sigY, 'F1', 10, 0.08, 0.10, 0.08, 'left');
      drawText(COMPANY_INFO.name, tL + approxPdfTextWidth('For ', 10, false), sigY, 'F2', 10, 0.08, 0.10, 0.08, 'left');
      drawText('Authorised Signatory: ______________________', tL, sigY + 22, 'F1', 10, 0.08, 0.10, 0.08, 'left');
    }

    return { drawText, drawTableHeader, drawTableRow, drawTotalsAndSignatory };
  }

  let sub = 0;
  itemsList.forEach(it => { const a = parseFloat(it.amount); if (!isNaN(a)) sub += a; });

  const pagesOps = [];

  function startPage() {
    const ops = [];
    ops.push(`1 1 1 rg 0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)} re f`);
    const h = createDrawHelpers(ops);
    h.drawText('INVOICE', tL, 26, 'F1', 7, 0.45, 0.47, 0.45, 'left');
    return { ops, ...h };
  }

  function drawFullHeader(p) {
    // Large serif INVOICE heading matching reference PDF
    p.drawText('INVOICE', tL, 76, 'F3', 28, 0.10, 0.12, 0.10, 'left');

    // Company Name (bold) + Tagline (regular) on same line
    const compName = `${COMPANY_INFO.name} `;
    p.drawText(compName, tL, 98, 'F2', 10, 0.08, 0.10, 0.08, 'left');
    const compW = approxPdfTextWidth(compName, 10, true);
    p.drawText(COMPANY_INFO.tagline, tL + compW, 98, 'F1', 10, 0.15, 0.17, 0.15, 'left');

    p.drawText(`${COMPANY_INFO.address} Phone: ${COMPANY_INFO.phone}`, tL, 113, 'F1', 9.5, 0.15, 0.17, 0.15, 'left');
    p.drawText(`Proprietor: ${COMPANY_INFO.proprietor}`, tL, 134, 'F1', 9.5, 0.08, 0.10, 0.08, 'left');

    // Divider 1
    p.ops.push(`0.65 0.67 0.65 RG 0.7 w ${tL} ${toPdfY(144)} m ${tR.toFixed(2)} ${toPdfY(144)} l S`);

    // Metadata
    const invLbl = 'Invoice No.: ';
    p.drawText(invLbl, tL, 162, 'F2', 10, 0.08, 0.10, 0.08, 'left');
    p.drawText(invoiceNo || '—', tL + approxPdfTextWidth(invLbl, 10, true), 162, 'F1', 10, 0.08, 0.10, 0.08, 'left');

    const dtLbl = 'Invoice Date: ';
    p.drawText(dtLbl, tL, 182, 'F2', 10, 0.08, 0.10, 0.08, 'left');
    p.drawText(dateStr, tL + approxPdfTextWidth(dtLbl, 10, true), 182, 'F1', 10, 0.08, 0.10, 0.08, 'left');

    const billLbl = 'Bill To (M/s): ';
    p.drawText(billLbl, tL, 202, 'F2', 10, 0.08, 0.10, 0.08, 'left');
    p.drawText(customerName || '—', tL + approxPdfTextWidth(billLbl, 10, true), 202, 'F1', 10, 0.08, 0.10, 0.08, 'left');

    // Divider 2
    p.ops.push(`0.65 0.67 0.65 RG 0.7 w ${tL} ${toPdfY(214)} m ${tR.toFixed(2)} ${toPdfY(214)} l S`);

    return 228;
  }

  if (singlePage) {
    // Single-Page Adjusted Mode: fit all items + totals + signatory on 1 page
    const p = startPage();
    let curY = drawFullHeader(p);
    const count = formattedRows.length;
    let rowHeight = 20;
    let fontSize = 9;

    const availableForTable = pageH - curY - 195; // Reserve space for totals, words, signatory, footer
    const neededHeader = 22;
    if (neededHeader + count * rowHeight > availableForTable) {
      rowHeight = Math.max(10.5, (availableForTable - neededHeader) / count);
      fontSize = rowHeight < 13 ? 7 : rowHeight < 16 ? 8 : 8.5;
    }

    curY = p.drawTableHeader(curY, 20, fontSize);
    formattedRows.forEach(r => {
      curY = p.drawTableRow(r, curY, rowHeight, fontSize);
    });
    p.drawTotalsAndSignatory(curY, sub);
    pagesOps.push(p);
  } else {
    // Default Reference Mode: 24 items on Page 1 (and up to 24 per page)
    const ITEMS_PER_PAGE = 24;
    const rowHeight = 21.5;
    const fontSize = 9.2;

    for (let startIdx = 0; startIdx < formattedRows.length; startIdx += ITEMS_PER_PAGE) {
      const chunk = formattedRows.slice(startIdx, startIdx + ITEMS_PER_PAGE);
      const p = startPage();
      let curY = startIdx === 0 ? drawFullHeader(p) : 48;

      curY = p.drawTableHeader(curY, 22, 9);
      chunk.forEach(r => {
        curY = p.drawTableRow(r, curY, rowHeight, fontSize);
      });

      const isLastChunk = startIdx + ITEMS_PER_PAGE >= formattedRows.length;
      if (isLastChunk) {
        if (curY + 175 <= pageH - 36) {
          p.drawTotalsAndSignatory(curY, sub);
          pagesOps.push(p);
        } else {
          pagesOps.push(p);
          const pTot = startPage();
          pTot.drawTotalsAndSignatory(48, sub);
          pagesOps.push(pTot);
        }
      } else {
        pagesOps.push(p);
      }
    }
  }

  // Add Page X of Y footer to every page
  const totalPages = pagesOps.length;
  pagesOps.forEach((p, idx) => {
    p.drawText(`Page ${idx + 1} of ${totalPages}`, tR, pageH - 22, 'F1', 7.5, 0.45, 0.47, 0.45, 'right');
  });

  // Assemble Multi-Page PDF Document
  const objects = [];
  const pageObjIds = [];
  const firstPageObjId = 6; // 1=Catalog, 2=Pages, 3=F1, 4=F2, 5=F3

  pagesOps.forEach((_, i) => {
    pageObjIds.push(firstPageObjId + i * 2);
  });

  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map(id => `${id} 0 R`).join(' ')}] /Count ${totalPages} >>\nendobj\n`);
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n');
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n');
  objects.push('5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>\nendobj\n');

  pagesOps.forEach((p, i) => {
    const pageId = firstPageObjId + i * 2;
    const contentId = pageId + 1;
    const stream = p.ops.join('\n');
    objects.push(`${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] /Contents ${contentId} 0 R >>\nendobj\n`);
    objects.push(`${contentId} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`);
  });

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(pdf.length);
    pdf += objects[i];
  }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;

  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) {
    bytes[i] = pdf.charCodeAt(i) & 0xff;
  }
  return bytes;
}

export function generateVectorStatementPdfBytes({
  customerName,
  fromDate,
  toDate,
  records = [],
  catalog = [],
  categoryFilter = 'ALL'
}) {
  const fromStr = fromDate ? formatDateDisplay(fromDate) : 'Start';
  const toStr = toDate ? formatDateDisplay(toDate) : formatDateDisplay(getTodayISO());
  const periodStr = fromDate || toDate ? `${fromStr} to ${toStr}` : 'Complete Ledger (All Invoices)';
  const issuedDateStr = formatDateDisplay(getTodayISO());

  let totalBilled = 0;
  let totalPaid = 0;
  let totalUnpaid = 0;

  const rows = records.map((rec, idx) => {
    const amt = computeRecordGrandTotal(rec);
    totalBilled += amt;
    const isUnpaid = rec.paymentStatus === 'Credit / Unpaid';
    if (isUnpaid) totalUnpaid += amt;
    else totalPaid += amt;

    const isFruit = rec.billCategory === 'FRUITS';
    let itemsSummary = '-';
    if (rec.items) {
      const names = [];
      if (catalog && catalog.length > 0) {
        catalog.forEach(v => {
          const it = rec.items[v.id];
          if (it && ((it.weight && parseFloat(it.weight) > 0) || (it.amount && parseFloat(it.amount) > 0))) {
            names.push(v.name);
          }
        });
      }
      if (names.length === 0) {
        Object.keys(rec.items).forEach(k => {
          const it = rec.items[k];
          if (it && ((it.weight && parseFloat(it.weight) > 0) || (it.amount && parseFloat(it.amount) > 0))) {
            names.push(it.name || k);
          }
        });
      }
      if (names.length > 0) {
        const joined = names.length <= 4 ? names.join(', ') : `${names.slice(0, 3).join(', ')} +${names.length - 3} more`;
        itemsSummary = categoryFilter === 'ALL' ? `[${isFruit ? 'Fruit' : 'Veg'}] ${joined}` : joined;
      }
    }

    return {
      sr: `${idx + 1}.`,
      date: formatDateDisplay(rec.date),
      invoiceNo: `#${rec.invoiceNo || '-'}`,
      itemsSummary,
      status: isUnpaid ? 'Unpaid' : 'Paid',
      amount: formatMoney(amt)
    };
  });

  if (rows.length === 0) {
    rows.push({
      sr: '1.',
      date: '-',
      invoiceNo: '-',
      itemsSummary: 'No invoices found for this date range',
      status: '-',
      amount: '0'
    });
  }

  const pageW = 595.28;
  const rowHeight = 22;
  const baseH = 340;
  const pageH = Math.max(841.89, baseH + rows.length * rowHeight + 110);

  const ops = [];
  function toPdfY(y) {
    return (pageH - y).toFixed(2);
  }

  function drawText(text, x, topY, font, size, r, g, b, align) {
    const safe = cleanPdfString(text);
    let drawX = x;
    const w = approxPdfTextWidth(safe, size, font === 'F2');
    if (align === 'center') drawX = x - w / 2;
    else if (align === 'right') drawX = x - w;
    ops.push(`BT /${font} ${size} Tf ${r} ${g} ${b} rg 1 0 0 1 ${drawX.toFixed(2)} ${toPdfY(topY)} Tm (${safe}) Tj ET`);
  }

  // 1. Background
  ops.push(`1 1 1 rg 0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)} re f`);

  // 2. Biroba Suppliers Header
  drawText('INVOICE STATEMENT', 36, 42, 'F1', 8, 0.5, 0.55, 0.6, 'left');
  drawText(COMPANY_INFO.name, 36, 66, 'F2', 18, 0.06, 0.09, 0.16, 'left');
  drawText(`${COMPANY_INFO.tagline} | Phone: ${COMPANY_INFO.phone}`, 36, 82, 'F1', 9.5, 0.3, 0.35, 0.4, 'left');
  drawText(`Proprietor: ${COMPANY_INFO.proprietor} | ${COMPANY_INFO.address}`, 36, 96, 'F1', 9.5, 0.3, 0.35, 0.4, 'left');

  ops.push(`0.85 0.88 0.91 RG 1 w 34 ${toPdfY(108)} m ${(pageW - 34).toFixed(2)} ${toPdfY(108)} l S`);

  // 3. Statement Title Banner
  const bannerW = pageW - 68;
  ops.push(`0.08 0.12 0.18 rg 34 ${toPdfY(134)} ${bannerW.toFixed(2)} 22 re f`);
  let statementTitle = 'STATEMENT OF ACCOUNT / BILLING LEDGER';
  if (categoryFilter === 'FRUITS') statementTitle = 'STATEMENT OF ACCOUNT / FRUITS LEDGER';
  else if (categoryFilter === 'VEGETABLES') statementTitle = 'STATEMENT OF ACCOUNT / VEGETABLES LEDGER';
  drawText(statementTitle, pageW / 2, 128, 'F2', 10, 1, 1, 1, 'center');

  // 4. Customer & Period Info
  drawText('Bill To (M/s) :', 36, 154, 'F2', 10, 0.08, 0.12, 0.18, 'left');
  drawText(customerName || 'Customer', 115, 154, 'F2', 12, 0.06, 0.09, 0.16, 'left');

  drawText(`Period: ${periodStr}`, pageW - 36, 154, 'F2', 10, 0.06, 0.09, 0.16, 'right');
  drawText(`Date Issued: ${issuedDateStr}`, pageW - 36, 168, 'F1', 9, 0.4, 0.45, 0.5, 'right');

  // 5. 4 KPI Summary Cards
  const kpiTop = 180;
  const kpiH = 36;
  const kpiGap = 8;
  const kpiW = (bannerW - (3 * kpiGap)) / 4;

  const kpis = [
    { label: 'TOTAL INVOICES', val: `${records.length} Bills`, bg: [0.96, 0.97, 0.99], border: [0.85, 0.88, 0.92], valColor: [0.1, 0.15, 0.25] },
    { label: 'TOTAL BILLED', val: `Rs. ${formatMoney(totalBilled)}`, bg: [0.95, 0.97, 0.96], border: [0.75, 0.85, 0.8], valColor: [0.08, 0.35, 0.18] },
    { label: 'TOTAL PAID', val: `Rs. ${formatMoney(totalPaid)}`, bg: [0.95, 0.98, 0.96], border: [0.70, 0.88, 0.75], valColor: [0.05, 0.45, 0.15] },
    { label: 'BALANCE DUE', val: `Rs. ${formatMoney(totalUnpaid)}`, bg: [0.99, 0.96, 0.95], border: [0.92, 0.75, 0.7], valColor: [0.78, 0.12, 0.12] }
  ];

  kpis.forEach((k, idx) => {
    const kx = 34 + idx * (kpiW + kpiGap);
    ops.push(`${k.bg[0]} ${k.bg[1]} ${k.bg[2]} rg ${kx.toFixed(2)} ${toPdfY(kpiTop + kpiH)} ${kpiW.toFixed(2)} ${kpiH} re f`);
    ops.push(`${k.border[0]} ${k.border[1]} ${k.border[2]} RG 0.8 w ${kx.toFixed(2)} ${toPdfY(kpiTop + kpiH)} ${kpiW.toFixed(2)} ${kpiH} re S`);
    drawText(k.label, kx + kpiW / 2, kpiTop + 13, 'F2', 7, 0.35, 0.4, 0.45, 'center');
    drawText(k.val, kx + kpiW / 2, kpiTop + 27, 'F2', 10.5, k.valColor[0], k.valColor[1], k.valColor[2], 'center');
  });

  // 6. Table Header
  const tL = 34, tR = pageW - 34, tW = tR - tL;
  const c1 = tL + 30;   // Sr
  const c2 = tL + 105;  // Date
  const c3 = tL + 175;  // Inv #
  const c4 = tL + 380;  // Items summary
  const c5 = tL + 450;  // Status

  let curY = 228;
  const thH = 22;

  ops.push(`0.96 0.97 0.99 rg ${tL} ${toPdfY(curY + thH)} ${tW.toFixed(2)} ${thH} re f`);
  ops.push(`0.85 0.88 0.91 RG 1 w ${tL} ${toPdfY(curY + thH)} ${tW.toFixed(2)} ${thH} re S`);

  drawText('Sr.', (tL + c1) / 2, curY + 15, 'F2', 8.5, 0.2, 0.25, 0.3, 'center');
  drawText('DATE', (c1 + c2) / 2, curY + 15, 'F2', 8.5, 0.2, 0.25, 0.3, 'center');
  drawText('INVOICE #', (c2 + c3) / 2, curY + 15, 'F2', 8.5, 0.2, 0.25, 0.3, 'center');
  drawText('PARTICULARS / ITEMS SUMMARY', c3 + 6, curY + 15, 'F2', 8.5, 0.2, 0.25, 0.3, 'left');
  drawText('STATUS', (c4 + c5) / 2, curY + 15, 'F2', 8.5, 0.2, 0.25, 0.3, 'center');
  drawText('AMOUNT (Rs.)', tR - 6, curY + 15, 'F2', 8.5, 0.2, 0.25, 0.3, 'right');

  curY += thH;

  // 7. Table Rows
  rows.forEach((r, idx) => {
    if (idx % 2 === 1) {
      ops.push(`0.98 0.985 0.99 rg ${tL} ${toPdfY(curY + rowHeight)} ${tW.toFixed(2)} ${rowHeight} re f`);
    }
    ops.push(`0.88 0.90 0.93 RG 0.5 w ${tL} ${toPdfY(curY + rowHeight)} m ${tR.toFixed(2)} ${toPdfY(curY + rowHeight)} l S`);

    drawText(r.sr, (tL + c1) / 2, curY + 14, 'F1', 9, 0.35, 0.4, 0.45, 'center');
    drawText(r.date, (c1 + c2) / 2, curY + 14, 'F2', 9, 0.1, 0.15, 0.2, 'center');
    drawText(r.invoiceNo, (c2 + c3) / 2, curY + 14, 'F2', 9, 0.1, 0.15, 0.2, 'center');
    drawText(r.itemsSummary, c3 + 6, curY + 14, 'F1', 8.5, 0.2, 0.25, 0.3, 'left');

    const isUnpaid = r.status === 'Unpaid';
    if (isUnpaid) {
      drawText('Unpaid', (c4 + c5) / 2, curY + 14, 'F2', 8.5, 0.8, 0.2, 0.1, 'center');
    } else {
      drawText('Paid', (c4 + c5) / 2, curY + 14, 'F2', 8.5, 0.05, 0.5, 0.15, 'center');
    }

    drawText(r.amount !== '0' ? `Rs. ${r.amount}` : '-', tR - 6, curY + 14, 'F2', 9.5, 0.08, 0.1, 0.15, 'right');

    curY += rowHeight;
  });

  // Table Totals Bar
  const totH = 24;
  ops.push(`0.95 0.96 0.98 rg ${tL} ${toPdfY(curY + totH)} ${tW.toFixed(2)} ${totH} re f`);
  ops.push(`0.80 0.83 0.88 RG 1 w ${tL} ${toPdfY(curY + totH)} ${tW.toFixed(2)} ${totH} re S`);
  drawText(`TOTALS (${records.length} Bills)`, c3 + 6, curY + 16, 'F2', 10, 0.06, 0.09, 0.16, 'left');
  drawText(`Rs. ${formatMoney(totalBilled)}`, tR - 6, curY + 16, 'F2', 11, 0.06, 0.09, 0.16, 'right');
  curY += totH;

  // 8. Signoff & Notes
  curY += 24;
  drawText('Note: Please verify the statement and settle outstanding amount at the earliest.', tL, curY, 'F1', 8.5, 0.4, 0.45, 0.5, 'left');
  drawText(`Outstanding Due: Rs. ${formatMoney(totalUnpaid)}`, tL, curY + 14, 'F2', 9.5, 0.78, 0.12, 0.12, 'left');

  drawText(`For ${COMPANY_INFO.name}`, tR, curY, 'F2', 10, 0.06, 0.09, 0.16, 'right');
  drawText('Authorised Signatory: ______________________', tR, curY + 16, 'F1', 8.5, 0.4, 0.45, 0.5, 'right');

  // Assembly
  const stream = ops.join('\n');
  const objects = [];
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
  objects.push(`3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /MediaBox [0 0 ${pageW.toFixed(2)} ${pageH.toFixed(2)}] /Contents 6 0 R >>\nendobj\n`);
  objects.push('4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n');
  objects.push('5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n');
  objects.push(`6 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`);

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(pdf.length);
    pdf += objects[i];
  }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;

  const bytes = new Uint8Array(pdf.length);
  for (let i = 0; i < pdf.length; i++) {
    bytes[i] = pdf.charCodeAt(i) & 0xff;
  }
  return bytes;
}
