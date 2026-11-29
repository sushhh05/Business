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

/**
 * Renders a pixel-perfect invoice matching the reference INVOICE format directly onto an HTML5 Canvas.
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

  // Geometry matching reference PDF
  const scale = 2; // 2x Retina resolution
  const W = 680;
  const tL = 42;
  const tR = W - 42;
  const tableR = tL + 465; // Compact left-aligned table width matching reference PDF
  const tW = tableR - tL;

  // Column boundaries (left-aligned cells matching reference)
  const c1 = tL + 40;  // #
  const c2 = tL + 225; // Item
  const c3 = tL + 275; // Qty
  const c4 = tL + 322; // Unit
  const c5 = tL + 390; // Rate (Rs)
                       // Amount (Rs): c5 to tableR

  const minMobilePhotoH = Math.round(W * (4 / 3)); // 680 * (4 / 3) = ~907px (1360 × 1814 at 2x)
  const topMetaH = 228;
  const requiredBottomH = 230;

  let thH = 28;
  let rowH = 25;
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
  const totalH = singlePage ? Math.max(contentNeededH, minMobilePhotoH) : Math.max(contentNeededH, minMobilePhotoH);

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(totalH * scale);

  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  // Background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, totalH);

  // 1. Top small label
  ctx.fillStyle = '#737773';
  ctx.font = '500 9px "Inter", sans-serif';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText('INVOICE', tL, 24);

  // 2. Large serif INVOICE heading matching reference PDF
  ctx.fillStyle = '#181a18';
  ctx.font = 'normal 34px "Playfair Display", Georgia, serif';
  ctx.fillText('INVOICE', tL, 52);

  // 3. Company Name (bold) + Tagline (regular) on same line
  const compPrefix = `${COMPANY_INFO.name} `;
  ctx.fillStyle = '#141614';
  ctx.font = 'bold 12px "Inter", sans-serif';
  ctx.fillText(compPrefix, tL, 96);
  const compPrefixW = ctx.measureText(compPrefix).width;

  ctx.fillStyle = '#262926';
  ctx.font = 'normal 11.5px "Inter", sans-serif';
  ctx.fillText(COMPANY_INFO.tagline, tL + compPrefixW, 96);

  ctx.fillStyle = '#262926';
  ctx.font = 'normal 11.5px "Inter", sans-serif';
  ctx.fillText(`${COMPANY_INFO.address} Phone: ${COMPANY_INFO.phone}`, tL, 114);

  ctx.fillStyle = '#141614';
  ctx.font = 'normal 11.5px "Inter", sans-serif';
  ctx.fillText(`Proprietor: ${COMPANY_INFO.proprietor}`, tL, 134);

  // Horizontal Rule 1
  ctx.strokeStyle = '#a3a6a3';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(tL, 154);
  ctx.lineTo(tR, 154);
  ctx.stroke();

  // 4. Invoice Metadata
  const metaY = 164;
  ctx.fillStyle = '#141614';

  ctx.font = 'bold 12px "Inter", sans-serif';
  ctx.fillText('Invoice No.:', tL, metaY);
  const invLblW = ctx.measureText('Invoice No.:').width;
  ctx.font = 'normal 12px "Inter", sans-serif';
  ctx.fillText(` ${invoiceNo || '—'}`, tL + invLblW, metaY);

  ctx.font = 'bold 12px "Inter", sans-serif';
  ctx.fillText('Invoice Date:', tL, metaY + 19);
  const dtLblW = ctx.measureText('Invoice Date:').width;
  ctx.font = 'normal 12px "Inter", sans-serif';
  ctx.fillText(` ${formatDateLong(date) || formatDateDisplay(date)}`, tL + dtLblW, metaY + 19);

  ctx.font = 'bold 12px "Inter", sans-serif';
  ctx.fillText('Bill To (M/s):', tL, metaY + 38);
  const billLblW = ctx.measureText('Bill To (M/s):').width;
  ctx.font = 'normal 12px "Inter", "Noto Sans Devanagari", sans-serif';
  ctx.fillText(` ${customerName || '—'}`, tL + billLblW, metaY + 38);

  // Horizontal Rule 2
  ctx.beginPath();
  ctx.moveTo(tL, metaY + 56);
  ctx.lineTo(tR, metaY + 56);
  ctx.stroke();

  // 5. Table Header
  const curY = tableTopY;
  ctx.fillStyle = '#f5f5f0';
  ctx.fillRect(tL, curY, tW, thH);

  ctx.strokeStyle = '#d1d4cf';
  ctx.strokeRect(tL, curY, tW, thH);

  // Header column lines
  [c1, c2, c3, c4, c5].forEach(x => {
    ctx.beginPath();
    ctx.moveTo(x, curY);
    ctx.lineTo(x, curY + thH);
    ctx.stroke();
  });

  ctx.fillStyle = '#3f423f';
  ctx.font = `500 ${Math.min(11, fontSize)}px "Inter", sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  const thMid = curY + thH / 2;
  ctx.fillText('#', tL + 8, thMid);
  ctx.fillText('Item', c1 + 8, thMid);
  ctx.fillText('Qty', c2 + 8, thMid);
  ctx.fillText('Unit', c3 + 8, thMid);
  ctx.fillText('Rate (Rs)', c4 + 8, thMid);
  ctx.fillText('Amount (Rs)', c5 + 8, thMid);

  // 6. Table Rows
  let rowY = curY + thH;

  rows.forEach((r, idx) => {
    ctx.strokeStyle = '#d4d6d1';
    ctx.strokeRect(tL, rowY, tW, rowH);
    [c1, c2, c3, c4, c5].forEach(x => {
      ctx.beginPath();
      ctx.moveTo(x, rowY);
      ctx.lineTo(x, rowY + rowH);
      ctx.stroke();
    });

    const mid = rowY + rowH / 2;
    ctx.textAlign = 'left';

    ctx.fillStyle = '#262926';
    ctx.font = `normal ${fontSize}px "Inter", sans-serif`;
    ctx.fillText(String(idx + 1), tL + 8, mid);

    ctx.fillStyle = '#141614';
    ctx.fillText(r.name, c1 + 8, mid);

    ctx.fillText(formatWeightClean(r.weight), c2 + 8, mid);

    ctx.fillStyle = '#262926';
    ctx.fillText(r.unit || 'kg', c3 + 8, mid);

    ctx.fillStyle = '#141614';
    const rateStr = r.mode === 'lump_sum' || r.mode === 'free' || !r.rate ? '-' : formatMoney(r.rate);
    ctx.fillText(rateStr, c4 + 8, mid);

    const amtStr = r.mode === 'free' ? '0' : (r.amount ? formatMoney(r.amount) : '-');
    ctx.fillText(amtStr, c5 + 8, mid);

    rowY += rowH;
  });

  // 7. Divider under table
  ctx.strokeStyle = '#a3a6a3';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(tL, rowY + 14);
  ctx.lineTo(tR, rowY + 14);
  ctx.stroke();

  // 8. Bordered Totals Grid matching reference PDF
  let totY = rowY + 28;
  const gCols = [tL, tL + 62, tL + 124, tL + 186, tL + 324, tL + 390];
  const totRowH = 24;
  const totRows = [
    { label: 'Subtotal (Items)', val: `Rs ${formatMoney(subtotal)}`, bold: false, bg: true },
    { label: 'Tempo Hire / Delivery', val: `Rs ${formatMoney(tempo)}`, bold: true, bg: false },
    { label: 'TOTAL DUE', val: `Rs ${formatMoney(grandTotal)}`, bold: true, bg: true }
  ];

  totRows.forEach(tr => {
    if (tr.bg) {
      ctx.fillStyle = '#f5f5f0';
      ctx.fillRect(tL, totY, gCols[5] - tL, totRowH);
    }
    ctx.strokeStyle = '#d1d4cf';
    ctx.strokeRect(tL, totY, gCols[5] - tL, totRowH);
    for (let i = 1; i < gCols.length - 1; i++) {
      ctx.beginPath();
      ctx.moveTo(gCols[i], totY);
      ctx.lineTo(gCols[i], totY + totRowH);
      ctx.stroke();
    }
    ctx.fillStyle = '#141614';
    ctx.font = `${tr.bold ? 'bold' : 'normal'} 11.5px "Inter", sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillText(tr.label, gCols[3] + 8, totY + totRowH / 2);
    ctx.fillText(tr.val, gCols[4] + 8, totY + totRowH / 2);
    totY += totRowH;
  });

  // 9. Amount in Words
  const wordY = totY + 26;
  ctx.fillStyle = '#141614';
  ctx.font = 'bold 12px "Inter", sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('Amount in words:', tL, wordY);
  const wLblW = ctx.measureText('Amount in words:').width;
  ctx.font = 'normal 12px "Inter", sans-serif';
  ctx.fillText(` ${numberToIndianWords(grandTotal)}`, tL + wLblW, wordY);

  // Divider line
  ctx.strokeStyle = '#a3a6a3';
  ctx.beginPath();
  ctx.moveTo(tL, wordY + 14);
  ctx.lineTo(tR, wordY + 14);
  ctx.stroke();

  // 10. Signatory Section
  const sigY = wordY + 34;
  ctx.fillStyle = '#141614';
  ctx.font = 'normal 12px "Inter", sans-serif';
  ctx.fillText('For ', tL, sigY);
  const forW = ctx.measureText('For ').width;
  ctx.font = 'bold 12px "Inter", sans-serif';
  ctx.fillText(COMPANY_INFO.name, tL + forW, sigY);

  ctx.font = 'normal 12px "Inter", sans-serif';
  ctx.fillStyle = '#141614';
  ctx.fillText('Authorised Signatory: ______________________', tL, sigY + 24);

  // 11. Footer
  const footerY = totalH - 22;
  ctx.fillStyle = '#737773';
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

    // 1. Mobile Web Share API: Native file sharing directly into WhatsApp
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({
          files: [file],
          title: `Invoice #${invoiceNo} - ${customerName}`,
          text: `Biroba Vegetable Suppliers — Invoice #${invoiceNo} for ${customerName}`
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

    // Open WhatsApp Web
    const waUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(`Invoice #${invoiceNo} for ${customerName} (Image ready)`)}`;
    window.open(waUrl, '_blank');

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
