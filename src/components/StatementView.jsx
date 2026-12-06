import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  formatDateDisplay,
  formatDateLong,
  formatMoney,
  numberToIndianWords,
  getTodayISO,
  COMPANY_INFO,
  computeRecordGrandTotal
} from '../utils/storage';
import { generateStatementSheetPdfBytes } from '../utils/pdfGenerator';
import { shareStatementAsImage, shareStatementPdfOnWhatsApp } from '../utils/whatsappImageShare';

const STATEMENT_DRAFT_KEY = 'biroba_statement_draft_v1';

function getWeekRangeISO() {
  const now = new Date();
  const day = now.getDay(); // 0=Sun..6=Sat
  const diffToMon = day === 0 ? -6 : 1 - day;
  const mon = new Date(now);
  mon.setDate(now.getDate() + diffToMon);
  const sun = new Date(mon);
  sun.setDate(mon.getDate() + 6);
  const toISO = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { from: toISO(mon), to: toISO(sun) };
}

function getMonthRangeISO(offsetMonths = 0) {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth() + offsetMonths, 1);
  const end = new Date(now.getFullYear(), now.getMonth() + offsetMonths + 1, 0);
  const toISO = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { from: toISO(start), to: toISO(end) };
}

function enumerateDates(fromISO, toISO) {
  if (!fromISO || !toISO) return [];
  const start = new Date(`${fromISO}T00:00:00`);
  const end = new Date(`${toISO}T00:00:00`);
  if (isNaN(start.getTime()) || isNaN(end.getTime()) || start > end) return [];

  const days = [];
  const cur = new Date(start);
  const maxDays = 93; // Safe guard up to ~3 months

  while (cur <= end && days.length < maxDays) {
    const y = cur.getFullYear();
    const m = String(cur.getMonth() + 1).padStart(2, '0');
    const d = String(cur.getDate()).padStart(2, '0');
    days.push({
      iso: `${y}-${m}-${d}`,
      display: `${d}/${m}/${y}`
    });
    cur.setDate(cur.getDate() + 1);
  }
  return days;
}

export default function StatementView({
  restaurantsList = [],
  records = [],
  onOpenAddCustomCustomer,
  showToast
}) {
  const defaultWeek = getWeekRangeISO();

  const [statementData, setStatementData] = useState(() => {
    try {
      const raw = localStorage.getItem(STATEMENT_DRAFT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch (_) {}
    return {
      statementNo: 'STMT-01',
      customerName: restaurantsList[0] || '',
      fromDate: defaultWeek.from,
      toDate: defaultWeek.to,
      amounts: {} // { 'YYYY-MM-DD': '1250' }
    };
  });

  const [mobileTab, setMobileTab] = useState('EDIT'); // 'EDIT' | 'PREVIEW'
  const [hideEmptyInPreview, setHideEmptyInPreview] = useState(false);
  const inputRefs = useRef({});

  useEffect(() => {
    try {
      localStorage.setItem(STATEMENT_DRAFT_KEY, JSON.stringify(statementData));
    } catch (_) {}
  }, [statementData]);

  const { statementNo, customerName, fromDate, toDate, amounts = {} } = statementData;

  const dateRows = useMemo(() => enumerateDates(fromDate, toDate), [fromDate, toDate]);

  const totalAmount = useMemo(() => {
    let sum = 0;
    dateRows.forEach(r => {
      const val = parseFloat(amounts[r.iso]);
      if (!isNaN(val) && val > 0) sum += val;
    });
    return Math.round(sum * 100) / 100;
  }, [dateRows, amounts]);

  const enteredCount = useMemo(() => {
    return dateRows.filter(r => {
      const val = parseFloat(amounts[r.iso]);
      return !isNaN(val) && val > 0;
    }).length;
  }, [dateRows, amounts]);

  const previewRows = useMemo(() => {
    if (!hideEmptyInPreview) return dateRows;
    return dateRows.filter(r => {
      const val = parseFloat(amounts[r.iso]);
      return !isNaN(val) && val > 0;
    });
  }, [dateRows, amounts, hideEmptyInPreview]);

  function updateAmount(iso, val) {
    setStatementData(prev => ({
      ...prev,
      amounts: {
        ...(prev.amounts || {}),
        [iso]: val
      }
    }));
  }

  function handleClearAmounts() {
    if (!window.confirm('Clear all entered amounts in this statement?')) return;
    setStatementData(prev => ({ ...prev, amounts: {} }));
    showToast('🧹 Cleared all statement amounts');
  }

  function handleNewBlankStatement() {
    const wk = getWeekRangeISO();
    setStatementData({
      statementNo: `STMT-${String(Math.floor(Math.random() * 90) + 10)}`,
      customerName: '',
      fromDate: wk.from,
      toDate: wk.to,
      amounts: {}
    });
    showToast('✨ Started fresh blank statement');
  }

  function handleAutoFillFromSavedBills() {
    if (!customerName) {
      showToast('⚠️ Select a customer first');
      return;
    }
    const custUpper = customerName.trim().toUpperCase();
    const dateTotals = {};
    let matchedBills = 0;

    records.forEach(rec => {
      if ((rec.customerName || '').trim().toUpperCase() === custUpper && rec.date) {
        const gt = computeRecordGrandTotal(rec);
        if (gt > 0) {
          dateTotals[rec.date] = Math.round(((dateTotals[rec.date] || 0) + gt) * 100) / 100;
          matchedBills++;
        }
      }
    });

    const nextAmounts = { ...amounts };
    let filledDates = 0;
    dateRows.forEach(r => {
      if (dateTotals[r.iso] !== undefined) {
        nextAmounts[r.iso] = String(dateTotals[r.iso]);
        filledDates++;
      }
    });

    setStatementData(prev => ({ ...prev, amounts: nextAmounts }));
    if (filledDates > 0) {
      showToast(`✅ Filled ${filledDates} date(s) from ${matchedBills} saved bill(s)`);
    } else {
      showToast(`ℹ️ No saved bills found for ${customerName} in this date range`);
    }
  }

  function handleKeyNavigation(e, idx) {
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      e.preventDefault();
      const next = dateRows[idx + 1];
      if (next && inputRefs.current[next.iso]) {
        inputRefs.current[next.iso].focus();
        inputRefs.current[next.iso].select();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = dateRows[idx - 1];
      if (prev && inputRefs.current[prev.iso]) {
        inputRefs.current[prev.iso].focus();
        inputRefs.current[prev.iso].select();
      }
    }
  }

  function handlePrintStatement() {
    window.print();
  }

  function buildStatementPayload() {
    const formattedRows = previewRows.map(row => {
      const numVal = parseFloat(amounts[row.iso]);
      return {
        iso: row.iso,
        display: row.display,
        amountText: !isNaN(numVal) && numVal > 0 ? formatMoney(numVal) : '-'
      };
    });
    return {
      statementNo,
      customerName,
      fromDate,
      toDate,
      rows: formattedRows,
      totalAmount
    };
  }

  async function handleSendStatementPhoto() {
    await shareStatementAsImage(buildStatementPayload(), showToast);
  }

  async function handleSendStatementPdfWhatsApp() {
    await shareStatementPdfOnWhatsApp(buildStatementPayload(), showToast);
  }

  function handleDownloadStatementPdf() {
    try {
      const bytes = generateStatementSheetPdfBytes(buildStatementPayload());
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const safeCust = (customerName || 'customer').replace(/[^a-zA-Z0-9]/g, '_');
      a.download = `Biroba_Statement_${statementNo || 'STMT'}_${safeCust}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast('📄 Downloaded Statement PDF');
    } catch (err) {
      console.error(err);
      showToast('❌ Failed to generate Statement PDF');
    }
  }

  return (
    <div className="space-y-4">
      {/* Mobile Tab Switcher */}
      <div className="no-print lg:hidden bg-white p-1 rounded-xl border border-slate-200 shadow-xs flex items-center gap-1 sticky top-1 z-20">
        <button
          type="button"
          onClick={() => setMobileTab('EDIT')}
          className={`flex-1 py-2 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 ${
            mobileTab === 'EDIT'
              ? 'bg-slate-900 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <span>✏️</span>
          <span>Edit Statement ({enteredCount})</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('PREVIEW')}
          className={`flex-1 py-2 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1.5 ${
            mobileTab === 'PREVIEW'
              ? 'bg-slate-900 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <span>👁️</span>
          <span>Statement Preview (Rs {formatMoney(totalAmount)})</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Statement Builder & Date-Amount Entry */}
        <div className={`no-print lg:col-span-7 space-y-4 ${mobileTab === 'PREVIEW' ? 'hidden lg:block' : 'block'}`}>
          {/* Statement & Customer Details Card */}
          <div className="bg-white rounded-xl shadow-xs border border-slate-200 p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <h2 className="font-bold text-slate-800 text-sm flex items-center gap-2">
                <span>📋</span>
                <span>Statement &amp; Customer Information</span>
              </h2>
              <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={handleAutoFillFromSavedBills}
                  className="text-xs font-bold text-emerald-800 hover:text-emerald-950 bg-emerald-50 hover:bg-emerald-100 px-3 py-2 sm:py-1.5 rounded-lg border border-emerald-200 shadow-xs transition flex items-center justify-center gap-1.5 cursor-pointer"
                  title="Optional: auto-fill amounts from saved bills in this date range"
                >
                  <span>⚡</span>
                  <span>Fill Saved Bills</span>
                </button>
                <button
                  type="button"
                  onClick={handleNewBlankStatement}
                  className="text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 px-2.5 py-2 sm:py-1.5 rounded-lg border border-slate-200 transition flex items-center justify-center gap-1 cursor-pointer"
                >
                  <span>✨</span>
                  <span>New Statement</span>
                </button>
              </div>
            </div>

            {/* Statement No + From Date + To Date */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-4">
                <label htmlFor="stmtNo" className="block text-xs font-semibold text-slate-600 mb-1">Statement No.</label>
                <input
                  id="stmtNo"
                  type="text"
                  placeholder="e.g. STMT-01"
                  value={statementNo}
                  onChange={e => setStatementData(prev => ({ ...prev, statementNo: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
              <div className="sm:col-span-4">
                <label htmlFor="stmtFromDate" className="block text-xs font-semibold text-slate-600 mb-1">From Date</label>
                <input
                  id="stmtFromDate"
                  type="date"
                  value={fromDate}
                  onChange={e => setStatementData(prev => ({ ...prev, fromDate: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
              <div className="sm:col-span-4">
                <label htmlFor="stmtToDate" className="block text-xs font-semibold text-slate-600 mb-1">To Date</label>
                <input
                  id="stmtToDate"
                  type="date"
                  value={toDate}
                  onChange={e => setStatementData(prev => ({ ...prev, toDate: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
            </div>

            {/* Quick Weekly / Monthly Period Presets */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold text-slate-500 mr-1">Quick Period:</span>
              <button
                type="button"
                onClick={() => {
                  const wk = getWeekRangeISO();
                  setStatementData(prev => ({ ...prev, fromDate: wk.from, toDate: wk.to }));
                }}
                className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 cursor-pointer"
              >
                This Week (Mon–Sun)
              </button>
              <button
                type="button"
                onClick={() => {
                  const end = getTodayISO();
                  const d = new Date();
                  d.setDate(d.getDate() - 6);
                  const from = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                  setStatementData(prev => ({ ...prev, fromDate: from, toDate: end }));
                }}
                className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 cursor-pointer"
              >
                Last 7 Days
              </button>
              <button
                type="button"
                onClick={() => {
                  const m = getMonthRangeISO(0);
                  setStatementData(prev => ({ ...prev, fromDate: m.from, toDate: m.to }));
                }}
                className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 cursor-pointer"
              >
                This Month
              </button>
              <button
                type="button"
                onClick={() => {
                  const m = getMonthRangeISO(-1);
                  setStatementData(prev => ({ ...prev, fromDate: m.from, toDate: m.to }));
                }}
                className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 cursor-pointer"
              >
                Last Month
              </button>
            </div>

            {/* Customer Selection (Quick Pills + Dropdown + Add Custom) */}
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-slate-600">
                  Customer / Hotel Name (Statement To M/s)
                </label>
                <span className="text-[11px] text-slate-400">Tap pill or select below</span>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap sm:max-h-24 sm:overflow-y-auto p-1 bg-slate-50 rounded-lg border border-slate-200">
                {restaurantsList.map(cust => {
                  const isSelected = customerName === cust;
                  return (
                    <button
                      key={cust}
                      type="button"
                      onClick={() => setStatementData(prev => ({ ...prev, customerName: cust }))}
                      className={`px-2.5 py-1 rounded-full text-xs font-semibold transition border cursor-pointer ${
                        isSelected
                          ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400 hover:bg-slate-50'
                      }`}
                    >
                      {cust}
                    </button>
                  );
                })}
              </div>

              <div className="flex gap-2">
                <select
                  value={customerName}
                  onChange={e => setStatementData(prev => ({ ...prev, customerName: e.target.value }))}
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 text-sm font-bold text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-slate-900"
                >
                  <option value="">-- Select Customer --</option>
                  {restaurantsList.map(c => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                {onOpenAddCustomCustomer && (
                  <button
                    type="button"
                    onClick={onOpenAddCustomCustomer}
                    className="px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold border border-slate-300 transition shrink-0 cursor-pointer"
                  >
                    + Add Custom
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100 text-xs text-slate-500">
              <span>
                Showing <strong className="text-slate-900">{dateRows.length}</strong> date(s) ({enteredCount} with amounts)
              </span>
              <button
                type="button"
                onClick={handleClearAmounts}
                className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold border border-rose-200 transition cursor-pointer"
              >
                🗑️ Clear Amounts
              </button>
            </div>
          </div>

          {/* Auto-Populated Dates & Manual Amount Entry Table */}
          <div className="bg-white border border-slate-200 rounded-xl shadow-xs">
            <div className="overflow-x-auto touch-auto overscroll-y-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600 uppercase">
                  <tr>
                    <th className="py-2.5 px-2.5 w-10 text-center">#</th>
                    <th className="py-2.5 px-2.5">Date</th>
                    <th className="py-2.5 px-3 w-40 sm:w-48 text-right">Amount (Rs)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {dateRows.map((row, idx) => {
                    const val = amounts[row.iso] ?? '';
                    const hasAmt = parseFloat(val) > 0;
                    return (
                      <tr key={row.iso} className={hasAmt ? 'bg-emerald-50/50' : 'hover:bg-slate-50/50'}>
                        <td className="py-2 px-2.5 text-center text-xs text-slate-400 font-medium">{idx + 1}</td>
                        <td className="py-2 px-2.5 font-semibold text-slate-800 text-xs sm:text-sm">{row.display}</td>
                        <td className="py-1.5 px-2.5">
                          <input
                            ref={el => (inputRefs.current[row.iso] = el)}
                            type="number"
                            inputMode="decimal"
                            step="any"
                            min="0"
                            enterKeyHint="next"
                            placeholder="0"
                            value={val}
                            onChange={e => updateAmount(row.iso, e.target.value)}
                            onKeyDown={e => handleKeyNavigation(e, idx)}
                            className={`w-full px-2.5 py-1.5 rounded-lg border text-right text-sm font-bold focus:outline-none focus:ring-2 focus:ring-slate-900 transition ${
                              hasAmt
                                ? 'bg-white border-emerald-500 text-slate-950 ring-1 ring-emerald-400/50'
                                : 'bg-white border-slate-300 text-slate-800 hover:border-slate-400'
                            }`}
                          />
                        </td>
                      </tr>
                    );
                  })}
                  {dateRows.length === 0 && (
                    <tr>
                      <td colSpan="3" className="py-8 text-center text-sm text-slate-400">
                        Please select a valid From Date and To Date.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Summary & Action Bar */}
          <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-xs flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="text-xs text-slate-500 block">Period: {formatDateDisplay(fromDate)} – {formatDateDisplay(toDate)}</span>
              <span className="text-sm sm:text-base font-extrabold text-slate-900">Total Statement: Rs {formatMoney(totalAmount)}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setMobileTab('PREVIEW');
                  const el = document.getElementById('printableStatementArea');
                  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-800 font-bold text-xs sm:text-sm border border-slate-300 shadow-xs transition flex items-center gap-1.5 cursor-pointer"
              >
                <span>👁️</span>
                <span>Statement Preview</span>
              </button>
              <button
                type="button"
                onClick={handlePrintStatement}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs sm:text-sm shadow-xs transition flex items-center gap-1.5 cursor-pointer"
              >
                <span>🖨️</span>
                <span>Print</span>
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: Statement Preview (Exact Same Layout & Theme as Invoice, Titled "STATEMENT") */}
        <div className={`lg:col-span-5 print-only-container lg:sticky lg:top-20 w-full ${mobileTab === 'EDIT' ? 'hidden lg:block' : 'block'}`}>
          {/* Mobile Back Button */}
          <div className="no-print lg:hidden mb-2.5">
            <button
              type="button"
              onClick={() => setMobileTab('EDIT')}
              className="w-full py-2.5 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>←</span>
              <span>Back to Edit Statement</span>
            </button>
          </div>

          {/* Action Toolbar */}
          <div className="no-print bg-white rounded-xl shadow-xs border border-slate-200 p-2.5 mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-700 bg-slate-100 px-2 py-0.5 rounded">
                Statement
              </span>
              <label className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={hideEmptyInPreview}
                  onChange={e => setHideEmptyInPreview(e.target.checked)}
                  className="rounded text-slate-900 focus:ring-slate-900"
                />
                <span>Entered dates only</span>
              </label>
            </div>

            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 w-full sm:w-auto">
              <button
                type="button"
                onClick={handleSendStatementPhoto}
                className="px-2.5 py-2 sm:py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs transition flex items-center justify-center gap-1 shadow-xs cursor-pointer"
                title="Send Statement Photo via WhatsApp"
              >
                <span>📲</span>
                <span>Photo</span>
              </button>
              <button
                type="button"
                onClick={handleSendStatementPdfWhatsApp}
                className="px-2.5 py-2 sm:py-1.5 rounded-lg bg-teal-600 hover:bg-teal-700 text-white font-semibold text-xs transition flex items-center justify-center gap-1 shadow-xs cursor-pointer"
                title="Send Statement PDF directly on WhatsApp"
              >
                <span>📲</span>
                <span>PDF on WhatsApp</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadStatementPdf}
                className="px-2.5 py-2 sm:py-1.5 rounded-lg bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs transition flex items-center justify-center gap-1 shadow-xs cursor-pointer"
                title="Download Statement PDF"
              >
                <span>📄</span>
                <span>PDF</span>
              </button>
              <button
                type="button"
                onClick={handlePrintStatement}
                className="px-2.5 py-2 sm:py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs border border-slate-200 transition flex items-center justify-center gap-1 cursor-pointer"
              >
                <span>🖨️</span>
                <span>Print</span>
              </button>
            </div>
          </div>

          {/* Printable Statement Sheet (Matches Invoice Sheet Layout & Styling Exactly) */}
          <div className="bg-slate-100/90 p-2 sm:p-4 rounded-2xl flex justify-center items-start overflow-x-auto border border-slate-200/80">
            <div
              id="printableStatementArea"
              className="invoice-sheet bg-white rounded-lg p-5 sm:p-7 w-full max-w-[530px] text-slate-900 border border-slate-200 shadow-md"
            >
              {/* Top small label: STATEMENT instead of INVOICE */}
              <div className="text-[9px] uppercase tracking-wider text-slate-400 font-semibold mb-1">
                STATEMENT
              </div>

              {/* Title & Header Block */}
              <div className="mb-3">
                <h1 className="serif-title text-2xl font-bold tracking-tight text-slate-950 mb-1">
                  {COMPANY_INFO.name}
                </h1>
                <div className="text-[11.5px] text-slate-800 leading-snug space-y-0.5">
                  <p className="text-slate-600 font-medium">
                    {COMPANY_INFO.tagline}
                  </p>
                  <p className="text-slate-600">
                    {COMPANY_INFO.address} Phone: {COMPANY_INFO.phone}
                  </p>
                  <p className="text-slate-800 font-medium">
                    Proprietor: {COMPANY_INFO.proprietor}
                  </p>
                </div>
              </div>

              {/* Divider */}
              <hr className="border-t border-slate-200 mb-2.5" />

              {/* Statement Metadata */}
              <div className="text-[11.5px] space-y-0.5 mb-2.5 text-slate-900">
                <p>
                  <strong className="font-bold">Statement No.:</strong> {statementNo || '—'}
                </p>
                <p>
                  <strong className="font-bold">Statement Period:</strong> {formatDateLong(fromDate) || formatDateDisplay(fromDate)} to {formatDateLong(toDate) || formatDateDisplay(toDate)}
                </p>
                <p>
                  <strong className="font-bold">Bill To (M/s):</strong> <span className="font-bold">{customerName || '—'}</span>
                </p>
              </div>

              {/* Divider */}
              <hr className="border-t border-slate-200 mb-2.5" />

              {/* Statement Dates Table */}
              <div className="w-full overflow-hidden mb-3">
                <table className="invoice-table w-full">
                  <colgroup>
                    <col style={{ width: '12%' }} />
                    <col style={{ width: '53%' }} />
                    <col style={{ width: '35%' }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th className="text-center">#</th>
                      <th className="text-left">Date</th>
                      <th className="text-right">Amount (Rs)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previewRows.length > 0 ? (
                      previewRows.map((row, idx) => {
                        const rawVal = amounts[row.iso];
                        const numVal = parseFloat(rawVal);
                        const amtText = !isNaN(numVal) && numVal > 0 ? formatMoney(numVal) : '-';
                        return (
                          <tr key={row.iso}>
                            <td className="text-center text-slate-500">{idx + 1}</td>
                            <td className="font-medium text-slate-900">{row.display}</td>
                            <td className="text-right font-semibold text-slate-900">{amtText}</td>
                          </tr>
                        );
                      })
                    ) : (
                      <tr>
                        <td colSpan="3" className="text-center py-4 text-slate-400 italic">
                          No dates in selected range.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Divider */}
              <hr className="border-t border-slate-200 mb-2.5" />

              {/* Totals Table */}
              <div className="flex justify-end mb-3">
                <table className="w-64 border-collapse text-[11.5px]">
                  <tbody>
                    <tr className="bg-slate-50 border-t border-b border-slate-300">
                      <td className="py-1.5 px-2 font-extrabold text-slate-950">TOTAL DUE</td>
                      <td className="py-1.5 px-2 text-right font-extrabold text-slate-950">
                        Rs {formatMoney(totalAmount)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Amount in words */}
              <div className="text-[11.5px] text-slate-900 mb-3 pb-2 border-b border-slate-200">
                <strong className="font-bold">Amount in words:</strong>{' '}
                <span className="font-medium">{numberToIndianWords(totalAmount)}</span>
              </div>

              {/* Signatory Section */}
              <div className="pt-1 text-[11.5px] text-slate-900 space-y-3">
                <p className="font-bold">For {COMPANY_INFO.name}</p>
                <p className="text-slate-700">
                  Authorised Signatory: <span className="inline-block border-b border-slate-400 w-44 ml-1"></span>
                </p>
              </div>

              {/* Subtle Footer */}
              <div className="mt-6 pt-2 border-t border-slate-100 flex items-center justify-end text-[9px] text-slate-400">
                <span>Page 1 of 1</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
