import {
  formatDateDisplay,
  formatDateLong,
  formatMoney,
  isItemOrdered,
  formatWeightClean,
  getItemUnit,
  numberToIndianWords,
  COMPANY_INFO
} from './storage';
import { generateVectorInvoicePdfBytes, generateStatementSheetPdfBytes } from './pdfGenerator';

/**
 * Renders a pixel-perfect, clean modern corporate invoice directly onto an HTML5 Canvas
 * matching the exact previous corporate layout (full-width table, centered # & Unit,
 * right-aligned Qty/Rate/Amount, right-aligned Totals box, 3:4 portrait aspect ratio).
 *
 * @param {Object} rec - Invoice record data
 * @param {Array} catalog - Vegetable/fruit catalog
 * @param {Object} options - { singlePage?: boolean }
 * @returns {Promise<Blob>} PNG Blob of the invoice
 */
export async function generateInvoiceCanvasBlob(rec, catalog, options = {}) {
  const { singlePage = false } = options;
  if (document.fonts && document.fonts.ready) {
    try {
      await document.fonts.ready;
    } catch (_) {}
  }

  const {
    invoiceNo = '2211',
    date = '',
    customerName = 'SAI DARSHAN',
    items = {},
    tempoHire = 0
  } = rec;

  const orderedItems = (catalog || [])
    .filter(v => isItemOrdered(items[v.id]))
    .map(v => {
      const it = items[v.id] || {};
      return {
        id: v.id,
        name: v.name,
        weight: it.weight,
        rate: it.rate,
        amount: it.amount,
        mode: it.mode || v.mode,
        unit: getItemUnit(v, it)
      };
    });

  const rows = orderedItems.length > 0
    ? orderedItems
    : [{ name: 'No items ordered', weight: '-', unit: 'kg', rate: '-', amount: '0' }];

  let subtotal = 0;
  orderedItems.forEach(it => {
    const a = parseFloat(it.amount);
    if (!isNaN(a)) subtotal += a;
  });
  const tempo = parseFloat(tempoHire) || 0;
  const grandTotal = Math.round((subtotal + tempo) * 100) / 100;

  // Geometry
  const scale = 2; // 2x Retina resolution
  const W = 680;
  const tL = 36;
  const tR = W - 36;
  const tW = tR - tL; // 608px

  // Column boundaries
  const c1 = tL + 42;  // # (42px)
  const c2 = tL + 300; // Item (258px)
  const c3 = tL + 375; // Qty (75px)
  const c4 = tL + 440; // Unit (65px)
  const c5 = tL + 520; // Rate (80px)
                       // Amount: c5 to tR (88px)

  const minMobilePhotoH = Math.round(W * (4 / 3)); // 680 * (4 / 3) = ~907px (1360 × 1814 at 2x)
  const topMetaH = 190;
  const requiredBottomH = 220;

  let thH = 28;
  let rowH = 24;
  let fontSize = 11.5;

  if (singlePage) {
    const availableForTable = minMobilePhotoH - topMetaH - requiredBottomH;
    if (thH + rows.length * rowH > availableForTable) {
      rowH = Math.max(14, Math.floor((availableForTable - thH) / rows.length));
      fontSize = rowH < 17 ? 9.5 : rowH < 21 ? 10.5 : 11;
      thH = Math.max(22, rowH + 4);
    }
  }

  const tableTopY = topMetaH;
  const tableH = thH + (rows.length * rowH);
  const contentNeededH = tableTopY + tableH + requiredBottomH;
  const totalH = Math.max(contentNeededH, minMobilePhotoH);

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(totalH * scale);

  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  // Background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, totalH);

  // Subtle clean border
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  ctx.strokeRect(12, 12, W - 24, totalH - 24);

  // 1. Top small label
  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 9px "Inter", sans-serif';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText('INVOICE', tL, 30);

  // 2. Company Name Heading
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 24px "Playfair Display", Georgia, serif';
  ctx.fillText(COMPANY_INFO.name, tL, 46);

  // 3. Tagline & Business Details Block
  ctx.font = 'normal 12px "Inter", sans-serif';
  ctx.fillStyle = '#475569';
  ctx.fillText(COMPANY_INFO.tagline, tL, 78);

  ctx.fillStyle = '#475569';
  ctx.font = 'normal 11.5px "Inter", sans-serif';
  ctx.fillText(`${COMPANY_INFO.address} Phone: ${COMPANY_INFO.phone}`, tL, 96);

  ctx.fillStyle = '#1e293b';
  ctx.font = '500 11.5px "Inter", sans-serif';
  ctx.fillText(`Proprietor: ${COMPANY_INFO.proprietor}`, tL, 114);

  // Horizontal Rule 1
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(tL, 132);
  ctx.lineTo(tR, 132);
  ctx.stroke();

  // 4. Invoice Metadata
  const metaY = 140;
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 11.5px "Inter", sans-serif';
  ctx.fillText('Invoice No.:', tL, metaY);
  ctx.font = 'normal 11.5px "Inter", sans-serif';
  ctx.fillText(` ${invoiceNo || '—'}`, tL + 74, metaY);

  ctx.font = 'bold 11.5px "Inter", sans-serif';
  ctx.fillText('Invoice Date:', tL, metaY + 16);
  ctx.font = 'normal 11.5px "Inter", sans-serif';
  ctx.fillText(` ${formatDateLong(date) || formatDateDisplay(date)}`, tL + 82, metaY + 16);

  ctx.font = 'bold 11.5px "Inter", sans-serif';
  ctx.fillText('Bill To (M/s):', tL, metaY + 32);
  ctx.font = 'bold 12px "Inter", "Noto Sans Devanagari", sans-serif';
  ctx.fillText(` ${customerName || '—'}`, tL + 82, metaY + 32);

  // Horizontal Rule 2
  ctx.beginPath();
  ctx.moveTo(tL, metaY + 48);
  ctx.lineTo(tR, metaY + 48);
  ctx.stroke();

  // 5. Table Header
  const curY = tableTopY;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(tL, curY, tW, thH);

  ctx.strokeStyle = '#e2e8f0';
  ctx.strokeRect(tL, curY, tW, thH);

  // Header column lines
  [c1, c2, c3, c4, c5].forEach(x => {
    ctx.beginPath();
    ctx.moveTo(x, curY);
    ctx.lineTo(x, curY + thH);
    ctx.stroke();
  });

  ctx.fillStyle = '#475569';
  ctx.font = '600 11px "Inter", sans-serif';
  ctx.textBaseline = 'middle';

  const thMid = curY + thH / 2;
  ctx.textAlign = 'center';
  ctx.fillText('#', (tL + c1) / 2, thMid);

  ctx.textAlign = 'left';
  ctx.fillText('Item', c1 + 8, thMid);

  ctx.textAlign = 'right';
  ctx.fillText('Qty', c3 - 8, thMid);

  ctx.textAlign = 'center';
  ctx.fillText('Unit', (c3 + c4) / 2, thMid);

  ctx.textAlign = 'right';
  ctx.fillText('Rate (Rs)', c5 - 8, thMid);

  ctx.textAlign = 'right';
  ctx.fillText('Amount (Rs)', tR - 8, thMid);

  // 6. Table Rows
  let rowY = curY + thH;

  rows.forEach((r, idx) => {
    ctx.strokeStyle = '#e2e8f0';
    ctx.strokeRect(tL, rowY, tW, rowH);
    [c1, c2, c3, c4, c5].forEach(x => {
      ctx.beginPath();
      ctx.moveTo(x, rowY);
      ctx.lineTo(x, rowY + rowH);
      ctx.stroke();
    });

    const mid = rowY + rowH / 2;

    // #
    ctx.fillStyle = '#64748b';
    ctx.font = `normal ${Math.min(11, fontSize)}px "Inter", sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(String(idx + 1), (tL + c1) / 2, mid);

    // Item
    ctx.fillStyle = '#0f172a';
    ctx.font = `500 ${fontSize}px "Inter", sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillText(r.name, c1 + 8, mid);

    // Qty
    ctx.textAlign = 'right';
    ctx.fillText(formatWeightClean(r.weight), c3 - 8, mid);

    // Unit
    ctx.fillStyle = '#475569';
    ctx.textAlign = 'center';
    ctx.fillText(r.unit || 'kg', (c3 + c4) / 2, mid);

    // Rate
    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'right';
    const rateStr = r.mode === 'lump_sum' || r.mode === 'free' || !r.rate ? '-' : formatMoney(r.rate);
    ctx.fillText(rateStr, c5 - 8, mid);

    // Amount
    ctx.font = `600 ${fontSize}px "Inter", sans-serif`;
    const amtStr = r.mode === 'free' ? '0' : (r.amount ? formatMoney(r.amount) : '-');
    ctx.fillText(amtStr, tR - 8, mid);

    rowY += rowH;
  });

  // 7. Divider under table
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(tL, rowY + 12);
  ctx.lineTo(tR, rowY + 12);
  ctx.stroke();

  // 8. Totals Box (Right Aligned Table)
  const boxW = 260;
  const boxL = tR - boxW;
  let totY = rowY + 22;

  // Subtotal row
  ctx.fillStyle = '#334155';
  ctx.font = '600 11.5px "Inter", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('Subtotal (Items)', boxL + 6, totY + 8);
  ctx.textAlign = 'right';
  ctx.fillText(`Rs ${formatMoney(subtotal)}`, tR - 6, totY + 8);

  ctx.strokeStyle = '#f1f5f9';
  ctx.beginPath();
  ctx.moveTo(boxL, totY + 18);
  ctx.lineTo(tR, totY + 18);
  ctx.stroke();

  // Tempo Hire row
  totY += 22;
  ctx.textAlign = 'left';
  ctx.fillText('Tempo Hire / Delivery', boxL + 6, totY + 8);
  ctx.textAlign = 'right';
  ctx.fillText(`Rs ${formatMoney(tempo)}`, tR - 6, totY + 8);

  ctx.strokeStyle = '#cbd5e1';
  ctx.beginPath();
  ctx.moveTo(boxL, totY + 18);
  ctx.lineTo(tR, totY + 18);
  ctx.stroke();

  // TOTAL DUE row
  totY += 22;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(boxL, totY, boxW, 24);
  ctx.strokeStyle = '#e2e8f0';
  ctx.strokeRect(boxL, totY, boxW, 24);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 12.5px "Inter", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('TOTAL DUE', boxL + 8, totY + 12);
  ctx.textAlign = 'right';
  ctx.fillText(`Rs ${formatMoney(grandTotal)}`, tR - 8, totY + 12);

  // 9. Amount in Words
  const wordY = totY + 38;
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 11.5px "Inter", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('Amount in words:', tL, wordY);
  ctx.font = 'normal 11.5px "Inter", sans-serif';
  ctx.fillText(` ${numberToIndianWords(grandTotal)}`, tL + 104, wordY);

  // Divider line
  ctx.strokeStyle = '#e2e8f0';
  ctx.beginPath();
  ctx.moveTo(tL, wordY + 16);
  ctx.lineTo(tR, wordY + 16);
  ctx.stroke();

  // 10. Signatory Section
  const sigY = wordY + 30;
  ctx.font = 'bold 12px "Inter", sans-serif';
  ctx.fillText(`For ${COMPANY_INFO.name}`, tL, sigY);

  ctx.font = 'normal 11.5px "Inter", sans-serif';
  ctx.fillStyle = '#334155';
  ctx.fillText('Authorised Signatory: ______________________', tL, sigY + 22);

  // 11. Footer
  const footerY = totalH - 24;
  ctx.fillStyle = '#94a3b8';
  ctx.font = 'normal 9.5px "Inter", sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('Page 1 of 1', tR, footerY);

  // Convert canvas to Blob
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to convert canvas to blob'));
    }, 'image/png');
  });
}

/**
 * Capture an invoice and share as an image directly to WhatsApp.
 */
export async function shareInvoiceAsImage(targetElementOrId, meta = {}, showToast = () => {}) {
  try {
    const invoiceNo = meta.invoiceNo || '2211';
    const customerName = (meta.customerName || 'Customer').trim();
    const safeCustomer = customerName.replace(/[^a-zA-Z0-9]/g, '_');
    const fileName = `Biroba_Invoice_${invoiceNo}_${safeCustomer}.png`;

    showToast('📸 Creating invoice image for WhatsApp...');

    const rec = meta.record || {
      invoiceNo,
      date: meta.date || '',
      customerName,
      items: {},
      tempoHire: 0,
      paymentStatus: 'Credit / Unpaid'
    };

    const catalog = meta.catalog || [];

    // Generate high-resolution pixel-perfect canvas blob
    const blob = await generateInvoiceCanvasBlob(rec, catalog, { singlePage: !!meta.singlePage });
    const file = new File([blob], fileName, { type: 'image/png' });

    // 1. Mobile Web Share API: Native file sharing directly into WhatsApp (image only, no text caption)
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({
          files: [file]
        });
        showToast('✅ WhatsApp / Share Sheet opened!');
        return;
      } catch (err) {
        if (err.name === 'AbortError') return;
        console.warn('Web Share API error, using fallback:', err);
      }
    }

    // 2. Fallback for Desktop/browsers without file sharing
    let copied = false;
    if (navigator.clipboard && window.ClipboardItem) {
      try {
        await navigator.clipboard.write([
          new ClipboardItem({ 'image/png': blob })
        ]);
        copied = true;
      } catch (clipErr) {
        console.warn('Clipboard write failed:', clipErr);
      }
    }

    // Trigger image file download
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);

    // Open WhatsApp Web without prefilled text
    window.open('https://api.whatsapp.com/send', '_blank');

    if (copied) {
      showToast('📋 Invoice image copied! In WhatsApp, press Paste (Ctrl+V) to send.');
    } else {
      showToast('📥 Invoice image downloaded! Drag or attach it into your WhatsApp chat.');
    }
  } catch (err) {
    console.error('Failed to share invoice as image:', err);
    showToast('⚠️ Could not generate image. Please try again.');
  }
}

/**
 * Generate the invoice PDF and share it directly via Mobile Share Sheet (WhatsApp)
 * or download + open WhatsApp Web on desktop.
 */
export async function shareInvoicePdfOnWhatsApp({
  invoiceNo = 'bill',
  customerName = 'Customer',
  date = '',
  paymentStatus = '',
  tempoHire = 0,
  grandTotal = 0,
  itemsList = [],
  billCategory,
  singlePage = false
}, showToast = () => {}) {
  try {
    const safeCustomer = (customerName || 'Customer').trim().replace(/[^a-zA-Z0-9]/g, '_');
    const fileName = `Biroba_Invoice_${invoiceNo || 'bill'}_${safeCustomer}.pdf`;

    showToast('📄 Preparing PDF to send on WhatsApp...');

    const bytes = generateVectorInvoicePdfBytes({
      invoiceNo,
      customerName,
      date,
      paymentStatus,
      tempoHire,
      grandTotal,
      itemsList,
      billCategory,
      singlePage
    });

    const blob = new Blob([bytes], { type: 'application/pdf' });
    const file = new File([blob], fileName, { type: 'application/pdf' });

    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({
          files: [file]
        });
        showToast('✅ Share Sheet opened! Select WhatsApp & restaurant.');
        return;
      } catch (err) {
        if (err.name === 'AbortError') return;
        console.warn('Web Share API PDF error, using fallback:', err);
      }
    }

    // Desktop fallback: download PDF and open WhatsApp Web
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);

    window.open('https://api.whatsapp.com/send', '_blank');
    showToast('📥 PDF downloaded! Attach/drag it into the restaurant WhatsApp chat.');
  } catch (err) {
    console.error('Failed to share invoice PDF:', err);
    showToast('⚠️ Could not generate PDF for WhatsApp. Please try again.');
  }
}


/**
 * Renders a Weekly/Monthly Statement onto an HTML5 Canvas matching the exact Invoice image layout,
 * titled STATEMENT instead of INVOICE.
 */
export async function generateStatementCanvasBlob({
  statementNo = '',
  customerName = '',
  fromDate = '',
  toDate = '',
  rows = [],
  totalAmount = 0
}) {
  if (document.fonts && document.fonts.ready) {
    try {
      await document.fonts.ready;
    } catch (_) {}
  }

  const displayRows = (rows && rows.length > 0)
    ? rows
    : [{ display: 'No dates in range', amountText: '-' }];

  const scale = 2;
  const W = 680;
  const tL = 36;
  const tR = W - 36;
  const tW = tR - tL; // 608px

  const c1 = tL + 56;  // #
  const c2 = tL + 420; // Date -> Amount: c2 to tR

  const minMobilePhotoH = Math.round(W * (4 / 3)); // 907px (1360x1814 at 2x)
  const topMetaH = 190;
  const requiredBottomH = 185;
  const thH = 28;
  const rowH = 24;

  const tableH = thH + (displayRows.length * rowH);
  const totalH = Math.max(topMetaH + tableH + requiredBottomH, minMobilePhotoH);

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(totalH * scale);

  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  // Background & Border
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, totalH);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  ctx.strokeRect(12, 12, W - 24, totalH - 24);

  // 1. Top small label: STATEMENT
  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 9px "Inter", sans-serif';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText('STATEMENT', tL, 30);

  // 2. Company Name Heading
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 24px "Playfair Display", Georgia, serif';
  ctx.fillText(COMPANY_INFO.name, tL, 46);

  // 3. Tagline & Business Details
  ctx.font = 'normal 12px "Inter", sans-serif';
  ctx.fillStyle = '#475569';
  ctx.fillText(COMPANY_INFO.tagline, tL, 78);

  ctx.font = 'normal 11.5px "Inter", sans-serif';
  ctx.fillText(`${COMPANY_INFO.address} Phone: ${COMPANY_INFO.phone}`, tL, 96);

  ctx.fillStyle = '#1e293b';
  ctx.font = '500 11.5px "Inter", sans-serif';
  ctx.fillText(`Proprietor: ${COMPANY_INFO.proprietor}`, tL, 114);

  // Rule 1
  ctx.strokeStyle = '#e2e8f0';
  ctx.beginPath();
  ctx.moveTo(tL, 132);
  ctx.lineTo(tR, 132);
  ctx.stroke();

  // 4. Statement Metadata
  const metaY = 140;
  const fromStr = formatDateLong(fromDate) || formatDateDisplay(fromDate);
  const toStr = formatDateLong(toDate) || formatDateDisplay(toDate);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 11.5px "Inter", sans-serif';
  ctx.fillText('Statement No.:', tL, metaY);
  ctx.font = 'normal 11.5px "Inter", sans-serif';
  ctx.fillText(` ${statementNo || '—'}`, tL + 92, metaY);

  ctx.font = 'bold 11.5px "Inter", sans-serif';
  ctx.fillText('Statement Period:', tL, metaY + 16);
  ctx.font = 'normal 11.5px "Inter", sans-serif';
  ctx.fillText(` ${fromStr} to ${toStr}`, tL + 110, metaY + 16);

  ctx.font = 'bold 11.5px "Inter", sans-serif';
  ctx.fillText('Bill To (M/s):', tL, metaY + 32);
  ctx.font = 'bold 12px "Inter", "Noto Sans Devanagari", sans-serif';
  ctx.fillText(` ${customerName || '—'}`, tL + 82, metaY + 32);

  // Rule 2
  ctx.beginPath();
  ctx.moveTo(tL, metaY + 48);
  ctx.lineTo(tR, metaY + 48);
  ctx.stroke();

  // 5. Table Header
  const curY = topMetaH;
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(tL, curY, tW, thH);
  ctx.strokeStyle = '#e2e8f0';
  ctx.strokeRect(tL, curY, tW, thH);

  [c1, c2].forEach(x => {
    ctx.beginPath();
    ctx.moveTo(x, curY);
    ctx.lineTo(x, curY + thH);
    ctx.stroke();
  });

  ctx.fillStyle = '#475569';
  ctx.font = '600 11px "Inter", sans-serif';
  ctx.textBaseline = 'middle';

  const thMid = curY + thH / 2;
  ctx.textAlign = 'center';
  ctx.fillText('#', (tL + c1) / 2, thMid);
  ctx.textAlign = 'left';
  ctx.fillText('Date', c1 + 10, thMid);
  ctx.textAlign = 'right';
  ctx.fillText('Amount (Rs)', tR - 10, thMid);

  // 6. Table Rows
  let rowY = curY + thH;
  displayRows.forEach((r, idx) => {
    ctx.strokeStyle = '#e2e8f0';
    ctx.strokeRect(tL, rowY, tW, rowH);
    [c1, c2].forEach(x => {
      ctx.beginPath();
      ctx.moveTo(x, rowY);
      ctx.lineTo(x, rowY + rowH);
      ctx.stroke();
    });

    const mid = rowY + rowH / 2;
    ctx.fillStyle = '#64748b';
    ctx.font = 'normal 11px "Inter", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(String(idx + 1), (tL + c1) / 2, mid);

    ctx.fillStyle = '#0f172a';
    ctx.font = '500 11.5px "Inter", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(r.display || '', c1 + 10, mid);

    ctx.font = '600 11.5px "Inter", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(r.amountText || '-', tR - 10, mid);

    rowY += rowH;
  });

  // 7. Divider under table
  ctx.strokeStyle = '#e2e8f0';
  ctx.beginPath();
  ctx.moveTo(tL, rowY + 12);
  ctx.lineTo(tR, rowY + 12);
  ctx.stroke();

  // 8. TOTAL DUE Box
  const boxW = 260;
  const boxL = tR - boxW;
  const totY = rowY + 22;

  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(boxL, totY, boxW, 26);
  ctx.strokeStyle = '#e2e8f0';
  ctx.strokeRect(boxL, totY, boxW, 26);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 12.5px "Inter", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('TOTAL DUE', boxL + 8, totY + 13);
  ctx.textAlign = 'right';
  ctx.fillText(`Rs ${formatMoney(totalAmount)}`, tR - 8, totY + 13);

  // 9. Amount in Words
  const wordY = totY + 42;
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 11.5px "Inter", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('Amount in words:', tL, wordY);
  ctx.font = 'normal 11.5px "Inter", sans-serif';
  ctx.fillText(` ${numberToIndianWords(totalAmount)}`, tL + 104, wordY);

  // Divider
  ctx.strokeStyle = '#e2e8f0';
  ctx.beginPath();
  ctx.moveTo(tL, wordY + 16);
  ctx.lineTo(tR, wordY + 16);
  ctx.stroke();

  // 10. Signatory
  const sigY = wordY + 30;
  ctx.font = 'bold 12px "Inter", sans-serif';
  ctx.fillText(`For ${COMPANY_INFO.name}`, tL, sigY);
  ctx.font = 'normal 11.5px "Inter", sans-serif';
  ctx.fillStyle = '#334155';
  ctx.fillText('Authorised Signatory: ______________________', tL, sigY + 22);

  // 11. Footer
  ctx.fillStyle = '#94a3b8';
  ctx.font = 'normal 9.5px "Inter", sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText('Page 1 of 1', tR, totalH - 24);

  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to convert statement canvas to blob'));
    }, 'image/png');
  });
}

/**
 * Share Statement as an image-only PNG directly to WhatsApp (no extra text caption).
 */
export async function shareStatementAsImage(meta = {}, showToast = () => {}) {
  try {
    const statementNo = meta.statementNo || 'STMT';
    const customerName = (meta.customerName || 'Customer').trim();
    const safeCustomer = customerName.replace(/[^a-zA-Z0-9]/g, '_');
    const fileName = `Biroba_Statement_${statementNo}_${safeCustomer}.png`;

    showToast('📸 Creating statement image for WhatsApp...');

    const blob = await generateStatementCanvasBlob(meta);
    const file = new File([blob], fileName, { type: 'image/png' });

    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        showToast('✅ WhatsApp / Share Sheet opened!');
        return;
      } catch (err) {
        if (err.name === 'AbortError') return;
      }
    }

    let copied = false;
    if (navigator.clipboard && window.ClipboardItem) {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        copied = true;
      } catch (_) {}
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);

    window.open('https://api.whatsapp.com/send', '_blank');
    showToast(copied
      ? '📋 Statement image copied! Paste (Ctrl+V) in WhatsApp.'
      : '📥 Statement image downloaded! Attach it in WhatsApp.');
  } catch (err) {
    console.error('Failed to share statement image:', err);
    showToast('⚠️ Could not generate statement image.');
  }
}

/**
 * Share Statement PDF directly to WhatsApp via Share Sheet (or download + WhatsApp Web on desktop).
 */
export async function shareStatementPdfOnWhatsApp(meta = {}, showToast = () => {}) {
  try {
    const statementNo = meta.statementNo || 'STMT';
    const customerName = (meta.customerName || 'Customer').trim();
    const safeCustomer = customerName.replace(/[^a-zA-Z0-9]/g, '_');
    const fileName = `Biroba_Statement_${statementNo}_${safeCustomer}.pdf`;

    showToast('📄 Preparing Statement PDF for WhatsApp...');

    const bytes = generateStatementSheetPdfBytes(meta);
    const blob = new Blob([bytes], { type: 'application/pdf' });
    const file = new File([blob], fileName, { type: 'application/pdf' });

    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        showToast('✅ Share Sheet opened! Select WhatsApp & restaurant.');
        return;
      } catch (err) {
        if (err.name === 'AbortError') return;
      }
    }

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 5000);

    window.open('https://api.whatsapp.com/send', '_blank');
    showToast('📥 Statement PDF downloaded! Attach it in WhatsApp.');
  } catch (err) {
    console.error('Failed to share statement PDF:', err);
    showToast('⚠️ Could not generate Statement PDF.');
  }
}
