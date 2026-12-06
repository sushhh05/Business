import React, { useState, useEffect, useRef } from 'react';
import Header from './components/Header';
import BillEntry from './components/BillEntry';
import StatementView from './components/StatementView';
import SheetView from './components/SheetView';
import RecordsView from './components/RecordsView';
import CatalogView from './components/CatalogView';
import { AddCustomCustomerModal, AddVegetableModal, ExportModal } from './components/Modals';
import {
  loadCatalog,
  saveCatalog,
  loadFruitCatalog,
  saveFruitCatalog,
  loadRecords,
  saveRecords,
  loadCustomCustomers,
  saveCustomCustomers,
  loadActiveDraft,
  saveActiveDraft,
  loadLastActiveTab,
  saveLastActiveTab,
  getAllRestaurants,
  getTodayISO,
  SAMPLE_BT_INVOICE,
  SAMPLE_LOCOMO_FRUIT_INVOICE,
  computeRecordGrandTotal,
  computeRowAmount,
  DEFAULT_CATALOG,
  loadSyncQueue,
  addToSyncQueue,
  removeFromSyncQueue
} from './utils/storage';
import {
  saveInvoiceToSheet,
  flushSyncQueue,
  fetchCloudState,
  syncCloudRecord,
  deleteCloudRecord,
  syncCloudCatalog,
  pushAllToCloud
} from './utils/sheetsApi';

export default function App() {
  const [activeTab, setActiveTab] = useState('INVOICE'); // INVOICE, SHEET, RECORDS, CATALOG
  const [mobileTab, setMobileTab] = useState('EDIT'); // EDIT, PREVIEW
  const [catalog, setCatalog] = useState(loadCatalog);
  const [fruitCatalog, setFruitCatalog] = useState(loadFruitCatalog);
  const [records, setRecords] = useState(loadRecords);
  const [customCustomers, setCustomCustomers] = useState(loadCustomCustomers);

  // Helper to construct a fresh clean blank invoice
  function createBlankBillData(vegCatalog = DEFAULT_CATALOG, recs = records, catType = 'VEGETABLES') {
    let max = 100;
    (recs || []).forEach(r => {
      const p = parseInt(String(r.invoiceNo).replace(/\D/g, ''), 10);
      if (!isNaN(p) && p > max) max = p;
    });

    const blankItems = {};
    (vegCatalog || []).forEach(v => {
      blankItems[v.id] = {
        weight: '',
        rate: '',
        amount: '',
        mode: v.mode || 'per_kg',
        unit: v.unit || (v.mode === 'per_100' ? '100 pcs' : 'kg')
      };
    });

    return {
      recordId: `rec_${Date.now()}`,
      invoiceNo: String(max + 1),
      customerName: '',
      date: getTodayISO(),
      billCategory: catType,
      paymentStatus: 'Credit / Unpaid',
      tempoHire: '',
      items: blankItems
    };
  }

  // Active bill draft state: Opens to a fresh blank invoice by default (no prefilled demo items)
  const [billData, setBillData] = useState(() => {
    const freshBlank = createBlankBillData(DEFAULT_CATALOG, records, 'VEGETABLES');
    const loaded = loadActiveDraft(freshBlank);
    if (
      !loaded ||
      loaded.recordId === 'rec_powai_2211' ||
      loaded.invoiceNo === '2211' ||
      loaded.customerName === 'Powai (पवई)' ||
      (loaded.customerName === 'SAI DARSHAN' && String(loaded.recordId || '').startsWith('rec_powai'))
    ) {
      return freshBlank;
    }
    return loaded;
  });

  // Modal states
  const [isAddCustModalOpen, setIsAddCustModalOpen] = useState(false);
  const [isAddVegModalOpen, setIsAddVegModalOpen] = useState(false);
  const [addModalItemType, setAddModalItemType] = useState('Vegetable');
  const [addModalInitialName, setAddModalInitialName] = useState('');
  const [exportModalBill, setExportModalBill] = useState(null);

  // Offline Sync Queue state & connectivity
  const [pendingSyncCount, setPendingSyncCount] = useState(() => loadSyncQueue().length);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));

  // Manual or automatic sync flush
  function handleFlushQueue() {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      showToast('⚠️ Device is offline • Will auto-sync when network returns');
      return;
    }
    showToast('🔄 Syncing offline bills to Google Sheets...');
    flushSyncQueue((syncedItem, remaining) => {
      setPendingSyncCount(remaining);
    }).then(res => {
      const remaining = loadSyncQueue().length;
      setPendingSyncCount(remaining);
      if (res.syncedCount > 0) {
        showToast(`📊 Successfully synced ${res.syncedCount} offline bill(s) to Google Sheets!`);
      } else if (res.failedCount > 0) {
        showToast(`⚠️ Sync incomplete. ${res.failedCount} bill(s) remaining in queue.`);
      } else {
        showToast('✅ All bills are synced with Google Sheets');
      }
    });
  }

  // Network online/offline event listeners & auto-flusher
  useEffect(() => {
    function handleOnline() {
      setIsOnline(true);
      showToast('🌐 Internet restored • Auto-syncing pending bills...');
      flushSyncQueue((syncedItem, remaining) => {
        setPendingSyncCount(remaining);
      }).then(res => {
        const remaining = loadSyncQueue().length;
        setPendingSyncCount(remaining);
        if (res.syncedCount > 0) {
          showToast(`📊 Synced ${res.syncedCount} offline bill(s) to Google Sheets!`);
        }
      });
    }

    function handleOffline() {
      setIsOnline(false);
      showToast('⚠️ Offline Mode • Invoices will be queued locally');
    }

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    // Initial check on load
    if (typeof navigator !== 'undefined' && navigator.onLine && loadSyncQueue().length > 0) {
      flushSyncQueue((syncedItem, remaining) => {
        setPendingSyncCount(remaining);
      }).then(res => {
        const remaining = loadSyncQueue().length;
        setPendingSyncCount(remaining);
        if (res.syncedCount > 0) {
          showToast(`📊 Synced ${res.syncedCount} queued bill(s) to Google Sheets!`);
        }
      });
    }

    // Background interval check every 45s if bills are waiting
    const timer = setInterval(() => {
      if (typeof navigator !== 'undefined' && navigator.onLine && loadSyncQueue().length > 0) {
        flushSyncQueue((syncedItem, remaining) => {
          setPendingSyncCount(remaining);
        }).then(res => {
          setPendingSyncCount(loadSyncQueue().length);
        });
      }
    }, 45000);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      clearInterval(timer);
    };
  }, []);

  // Cross-device cloud sync via Google Sheets
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);
  const isPullingRef = useRef(false);

  async function pullFromCloud(showNotification = false) {
    if (isPullingRef.current) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      if (showNotification) showToast('⚠️ Offline • Cannot sync with cloud right now');
      return;
    }

    isPullingRef.current = true;
    if (showNotification) setIsSyncingCloud(true);

    try {
      const res = await fetchCloudState();
      if (!res || !res.ok) {
        if (showNotification) showToast('⚠️ Could not reach Google Sheets sync');
        return;
      }

      // 1. Merge records using updatedAt + deletion tombstones
      const deletedMap = new Map();
      (res.deletedIds || []).forEach(d => {
        if (d && d.recordId) deletedMap.set(d.recordId, Number(d.updatedAt) || 0);
      });

      const cloudMap = new Map();
      (res.records || []).forEach(r => {
        if (r && r.recordId) cloudMap.set(r.recordId, r);
      });

      const localToPush = [];
      let recordsChanged = false;

      setRecords(prevLocal => {
        const mergedMap = new Map();

        prevLocal.forEach(lr => {
          if (!lr || !lr.recordId) return;
          const delTs = deletedMap.get(lr.recordId);
          const localTs = Number(lr.updatedAt) || 0;
          if (delTs && delTs >= localTs) {
            recordsChanged = true;
            return;
          }
          const cr = cloudMap.get(lr.recordId);
          if (!cr) {
            mergedMap.set(lr.recordId, lr);
            if (!String(lr.recordId).startsWith('rec_powai') && !String(lr.recordId).startsWith('rec_bt') && !String(lr.recordId).startsWith('rec_locomo')) {
              localToPush.push(lr);
            }
          } else {
            const cloudTs = Number(cr.updatedAt) || 0;
            if (cloudTs > localTs) {
              mergedMap.set(lr.recordId, cr);
              recordsChanged = true;
            } else {
              mergedMap.set(lr.recordId, lr);
              if (localTs > cloudTs) localToPush.push(lr);
            }
          }
        });

        cloudMap.forEach((cr, id) => {
          if (!mergedMap.has(id)) {
            mergedMap.set(id, cr);
            recordsChanged = true;
          }
        });

        const mergedArr = Array.from(mergedMap.values()).sort((a, b) => {
          const da = a.date || '';
          const db = b.date || '';
          if (db !== da) return db.localeCompare(da);
          return (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);
        });

        return recordsChanged ? mergedArr : prevLocal;
      });

      // 2. Merge catalogs & custom customers
      const localMetaTs = Number(localStorage.getItem('biroba_cloud_meta_ts') || '0');
      let maxCloudMetaTs = localMetaTs;

      if (res.catalog && Array.isArray(res.catalog.value) && res.catalog.value.length > 0 && res.catalog.updatedAt > localMetaTs) {
        setCatalog(res.catalog.value);
        maxCloudMetaTs = Math.max(maxCloudMetaTs, res.catalog.updatedAt);
      }
      if (res.fruitCatalog && Array.isArray(res.fruitCatalog.value) && res.fruitCatalog.value.length > 0 && res.fruitCatalog.updatedAt > localMetaTs) {
        setFruitCatalog(res.fruitCatalog.value);
        maxCloudMetaTs = Math.max(maxCloudMetaTs, res.fruitCatalog.updatedAt);
      }
      if (res.customCustomers && Array.isArray(res.customCustomers.value) && res.customCustomers.updatedAt > localMetaTs) {
        setCustomCustomers(res.customCustomers.value);
        maxCloudMetaTs = Math.max(maxCloudMetaTs, res.customCustomers.updatedAt);
      }

      if (maxCloudMetaTs > localMetaTs) {
        localStorage.setItem('biroba_cloud_meta_ts', String(maxCloudMetaTs));
      }

      // 3. If cloud is missing local records or catalogs, push them up
      if (localToPush.length > 0 || !res.catalog || !res.fruitCatalog) {
        pushAllToCloud({
          records: localToPush,
          catalog: !res.catalog ? catalog : undefined,
          fruitCatalog: !res.fruitCatalog ? fruitCatalog : undefined,
          customCustomers: !res.customCustomers ? customCustomers : undefined
        });
      }

      if (showNotification) {
        showToast('✅ Synced bills, items & customers across devices');
      }
    } catch (err) {
      if (showNotification) showToast('⚠️ Sync failed. Will retry automatically.');
    } finally {
      isPullingRef.current = false;
      if (showNotification) setIsSyncingCloud(false);
    }
  }

  useEffect(() => {
    const initialTimer = setTimeout(() => pullFromCloud(false), 700);
    const interval = setInterval(() => pullFromCloud(false), 30000);
    function onFocus() { pullFromCloud(false); }
    window.addEventListener('focus', onFocus);
    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  // Toast banner state
  const [toastMsg, setToastMsg] = useState('');
  const [toastTimer, setToastTimer] = useState(null);

  function showToast(msg) {
    setToastMsg(msg);
    if (toastTimer) clearTimeout(toastTimer);
    const timer = setTimeout(() => setToastMsg(''), 3000);
    setToastTimer(timer);
  }

  // Persist state changes
  useEffect(() => {
    saveCatalog(catalog);
  }, [catalog]);

  useEffect(() => {
    saveFruitCatalog(fruitCatalog);
  }, [fruitCatalog]);

  useEffect(() => {
    saveRecords(records);
  }, [records]);

  useEffect(() => {
    saveCustomCustomers(customCustomers);
  }, [customCustomers]);

  // Continuously auto-save bill draft whenever user enters or edits any field
  useEffect(() => {
    saveActiveDraft(billData);
  }, [billData]);

  // Pagehide/beforeunload persistence guarantee for mobile and desktop exits
  useEffect(() => {
    function flushState() {
      saveActiveDraft(billData);
      saveRecords(records);
    }
    window.addEventListener('beforeunload', flushState);
    window.addEventListener('pagehide', flushState);
    return () => {
      window.removeEventListener('beforeunload', flushState);
      window.removeEventListener('pagehide', flushState);
    };
  }, [billData, records]);

  // Route parser for browser history & hash integration
  function parseHash(hashStr) {
    const clean = (hashStr || '').replace(/^#\/?/, '').trim();
    if (!clean) return { tab: 'INVOICE', sub: 'EDIT', modal: null };

    const [pathPart, queryPart] = clean.split('?');
    const params = new URLSearchParams(queryPart || '');
    const modal = params.get('modal');

    const segments = pathPart.split('/');
    const first = (segments[0] || '').toUpperCase();
    const second = (segments[1] || '').toUpperCase();

    let tab = 'INVOICE';
    if (['INVOICE', 'STATEMENT', 'SHEET', 'RECORDS', 'CATALOG'].includes(first)) {
      tab = first;
    }

    let sub = 'EDIT';
    if (tab === 'INVOICE' && second === 'PREVIEW') {
      sub = 'PREVIEW';
    }

    return { tab, sub, modal };
  }

  function navigateTo(tab, sub = 'EDIT', modal = null) {
    let newHash = tab.toLowerCase();
    if (tab === 'INVOICE' && sub === 'PREVIEW') {
      newHash += '/preview';
    }
    if (modal) {
      newHash += `?modal=${modal}`;
    }
    if (window.location.hash.replace(/^#\/?/, '') !== newHash) {
      window.location.hash = newHash;
    }
  }

  // Handle route changes via hash (supports browser/hardware back and forward)
  useEffect(() => {
    function syncFromHash() {
      const route = parseHash(window.location.hash);
      setActiveTab(route.tab);
      setMobileTab(route.sub);
      saveLastActiveTab(route.tab);

      // If modal was removed via Back button, close all modals
      if (!route.modal) {
        setExportModalBill(null);
        setIsAddCustModalOpen(false);
        setIsAddVegModalOpen(false);
      }
    }

    window.addEventListener('hashchange', syncFromHash);

    // Initial route setup
    if (window.location.hash) {
      syncFromHash();
    } else {
      const lastTab = loadLastActiveTab();
      navigateTo(lastTab, 'EDIT');
    }

    return () => window.removeEventListener('hashchange', syncFromHash);
  }, []);

  // Accidental exit protection: Double-back to exit on root screen
  useEffect(() => {
    let lastBackPressTime = 0;

    // Set base sentinel in history
    if (!window.history.state || !window.history.state.birobaRoot) {
      window.history.replaceState({ birobaRoot: true }, '');
      window.history.pushState({ birobaActive: true }, '', window.location.hash || '#invoice');
    }

    function handlePopState(e) {
      if (e.state && e.state.birobaRoot) {
        const now = Date.now();
        if (now - lastBackPressTime < 2500) {
          window.history.back();
        } else {
          lastBackPressTime = now;
          showToast('⚠️ Press BACK again to exit • Draft is safely saved');
          window.history.pushState({ birobaActive: true }, '', window.location.hash || '#invoice');
        }
      }
    }

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const restaurantsList = getAllRestaurants(customCustomers);
  const combinedCatalog = [...catalog, ...fruitCatalog];
  const currentBillCatalog = billData.billCategory === 'FRUITS' ? fruitCatalog : catalog;

  function getNextInvoiceNumber() {
    let max = 100;
    records.forEach(r => {
      const p = parseInt(String(r.invoiceNo).replace(/\D/g, ''), 10);
      if (!isNaN(p) && p > max) max = p;
    });
    return String(max + 1);
  }

  function handleSaveBill() {
    if (!billData.customerName.trim()) {
      showToast('⚠️ Please enter a customer name');
      return;
    }

    const isFruit = billData.billCategory === 'FRUITS';
    const activeCat = isFruit ? fruitCatalog : catalog;

    const orderedItems = {};
    activeCat.forEach(v => {
      const it = billData.items[v.id];
      if (it && ((it.weight && parseFloat(it.weight) > 0) || (it.amount && parseFloat(it.amount) > 0))) {
        orderedItems[v.id] = it;
      }
    });

    if (Object.keys(orderedItems).length === 0) {
      showToast(`⚠️ Please enter at least 1 ${isFruit ? 'fruit' : 'vegetable'}`);
      return;
    }

    const recToSave = {
      recordId: billData.recordId || `rec_${Date.now()}`,
      invoiceNo: billData.invoiceNo || getNextInvoiceNumber(),
      customerName: billData.customerName.trim(),
      date: billData.date || getTodayISO(),
      billCategory: isFruit ? 'FRUITS' : 'VEGETABLES',
      paymentStatus: billData.paymentStatus || 'Credit / Unpaid',
      tempoHire: parseFloat(billData.tempoHire) || 0,
      items: orderedItems,
      updatedAt: Date.now()
    };

    setRecords(prev => {
      const existingIdx = prev.findIndex(r => r.recordId === recToSave.recordId);
      if (existingIdx >= 0) {
        const copy = [...prev];
        copy[existingIdx] = recToSave;
        return copy;
      }
      return [recToSave, ...prev];
    });

    const updatedBill = { ...billData, recordId: recToSave.recordId };
    setBillData(updatedBill);
    saveActiveDraft(updatedBill);
    showToast(`✅ Saved ${isFruit ? 'fruit' : 'vegetable'} bill #${recToSave.invoiceNo} for ${recToSave.customerName}`);

    // If device is currently offline, queue immediately without waiting for fetch timeout
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const pending = addToSyncQueue(recToSave, activeCat);
      setPendingSyncCount(pending);
      showToast(`💾 Saved locally • ☁️ Queued for Google Sheets (offline)`);
      return;
    }

    // Sync to Google Sheets & Cross-Device Cloud State in background
    syncCloudRecord(recToSave);
    saveInvoiceToSheet(recToSave, activeCat).then(result => {
      if (result && result.ok) {
        removeFromSyncQueue(recToSave.recordId);
        setPendingSyncCount(loadSyncQueue().length);
        showToast(`📊 Synced to Google Sheets (${result.tabResult?.action || 'saved'})`);
      } else {
        // Queue for background replay
        const pending = addToSyncQueue(recToSave, activeCat);
        setPendingSyncCount(pending);
        showToast(`💾 Saved locally • ☁️ Queued for sync (${result?.error || 'offline'})`);
      }
    });
  }

  function handleNewBlankBill(targetCategory) {
    const isFruit = (targetCategory || billData.billCategory) === 'FRUITS';
    const activeCat = isFruit ? fruitCatalog : catalog;
    const blankItems = {};
    activeCat.forEach(v => {
      blankItems[v.id] = { weight: '', rate: '', amount: '', mode: v.mode || 'per_kg' };
    });
    const blankBill = {
      recordId: `rec_${Date.now()}`,
      invoiceNo: getNextInvoiceNumber(),
      customerName: '',
      date: getTodayISO(),
      billCategory: isFruit ? 'FRUITS' : 'VEGETABLES',
      paymentStatus: 'Credit / Unpaid',
      tempoHire: '',
      items: blankItems
    };
    setBillData(blankBill);
    saveActiveDraft(blankBill);
    showToast(`✨ Started fresh blank ${isFruit ? 'fruit' : 'vegetable'} bill`);
  }

  function handleLoadSampleBill() {
    const sample = {
      recordId: SAMPLE_BT_INVOICE.recordId,
      invoiceNo: SAMPLE_BT_INVOICE.invoiceNo,
      customerName: SAMPLE_BT_INVOICE.customerName,
      date: SAMPLE_BT_INVOICE.date,
      billCategory: 'VEGETABLES',
      paymentStatus: SAMPLE_BT_INVOICE.paymentStatus,
      tempoHire: SAMPLE_BT_INVOICE.tempoHire,
      items: SAMPLE_BT_INVOICE.items
    };
    setBillData(sample);
    saveActiveDraft(sample);
    showToast('📂 Loaded sample BT vegetable invoice');
  }

  function handleLoadFruitSampleBill() {
    const sample = {
      recordId: SAMPLE_LOCOMO_FRUIT_INVOICE.recordId,
      invoiceNo: SAMPLE_LOCOMO_FRUIT_INVOICE.invoiceNo,
      customerName: SAMPLE_LOCOMO_FRUIT_INVOICE.customerName,
      date: SAMPLE_LOCOMO_FRUIT_INVOICE.date,
      billCategory: 'FRUITS',
      paymentStatus: SAMPLE_LOCOMO_FRUIT_INVOICE.paymentStatus,
      tempoHire: SAMPLE_LOCOMO_FRUIT_INVOICE.tempoHire,
      items: SAMPLE_LOCOMO_FRUIT_INVOICE.items
    };
    setBillData(sample);
    saveActiveDraft(sample);
    showToast('📂 Loaded sample LOCOMO fruit invoice');
  }

  function handleEditRecordInBill(record) {
    const isFruit = record.billCategory === 'FRUITS';
    const activeCat = isFruit ? fruitCatalog : catalog;
    const filledItems = {};
    activeCat.forEach(v => {
      if (record.items && record.items[v.id]) {
        filledItems[v.id] = { ...record.items[v.id] };
      } else {
        filledItems[v.id] = { weight: '', rate: '', amount: '', mode: v.mode || 'per_kg' };
      }
    });

    const editBill = {
      recordId: record.recordId,
      invoiceNo: record.invoiceNo || '101',
      customerName: record.customerName || '',
      date: record.date || getTodayISO(),
      billCategory: isFruit ? 'FRUITS' : 'VEGETABLES',
      paymentStatus: record.paymentStatus || 'Credit / Unpaid',
      tempoHire: record.tempoHire || '',
      items: filledItems
    };

    setBillData(editBill);
    saveActiveDraft(editBill);

    navigateTo('INVOICE', 'EDIT');
    showToast(`✏️ Loaded ${isFruit ? 'fruit' : 'vegetable'} bill #${record.invoiceNo} for editing`);
  }

  function handleDuplicateForToday(recordId) {
    const orig = records.find(r => r.recordId === recordId);
    if (!orig) return;
    const clone = JSON.parse(JSON.stringify(orig));
    clone.recordId = `rec_${Date.now()}`;
    clone.invoiceNo = getNextInvoiceNumber();
    clone.date = getTodayISO();
    clone.paymentStatus = 'Credit / Unpaid';
    setRecords(prev => [clone, ...prev]);
    handleEditRecordInBill(clone);
    showToast(`📋 Copied invoice #${clone.invoiceNo} for ${clone.customerName} today!`);
  }

  function handleDeleteRecord(recordId) {
    const target = records.find(r => r.recordId === recordId);
    if (!target) return;
    if (!confirm(`Delete invoice #${target.invoiceNo} for ${target.customerName}?`)) return;
    setRecords(prev => prev.filter(r => r.recordId !== recordId));
    deleteCloudRecord(recordId);
    showToast(`🗑️ Deleted bill #${target.invoiceNo}`);
  }

  function handleStartNewBillForCustomer(customer) {
    handleNewBlankBill();
    if (customer) {
      setBillData(prev => {
        const updated = { ...prev, customerName: customer };
        saveActiveDraft(updated);
        return updated;
      });
    }
    navigateTo('INVOICE', 'EDIT');
  }

  // Modal handlers integrated with browser history
  function handleOpenAddCustModal() {
    setIsAddCustModalOpen(true);
    navigateTo(activeTab, mobileTab, 'add-cust');
  }

  function handleCloseAddCustModal() {
    setIsAddCustModalOpen(false);
    if (window.location.hash.includes('modal=')) {
      window.history.back();
    }
  }

  function handleOpenAddVegModal(itemType = 'Vegetable', initialName = '') {
    setAddModalItemType(itemType);
    setAddModalInitialName(initialName);
    setIsAddVegModalOpen(true);
    navigateTo(activeTab, mobileTab, 'add-item');
  }

  function handleCloseAddVegModal() {
    setIsAddVegModalOpen(false);
    setAddModalInitialName('');
    if (window.location.hash.includes('modal=')) {
      window.history.back();
    }
  }

  function handleOpenExportModal(bill) {
    setExportModalBill(bill);
    navigateTo(activeTab, mobileTab, 'export');
  }

  function handleCloseExportModal() {
    setExportModalBill(null);
    if (window.location.hash.includes('modal=')) {
      window.history.back();
    }
  }

  function updateRecordsAndSync(updater) {
    setRecords(prev => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      next.forEach(nr => {
        const old = prev.find(p => p.recordId === nr.recordId);
        if (old && JSON.stringify(old) !== JSON.stringify(nr)) {
          const stamped = { ...nr, updatedAt: Date.now() };
          nr.updatedAt = stamped.updatedAt;
          syncCloudRecord(stamped);
          const cat = nr.billCategory === 'FRUITS' ? fruitCatalog : catalog;
          saveInvoiceToSheet(stamped, cat);
        }
      });
      return next;
    });
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-100/70">
      <Header
        activeTab={activeTab}
        setActiveTab={(tab) => navigateTo(tab, 'EDIT')}
        recordsCount={records.length}
        catalogCount={catalog.length + fruitCatalog.length}
        pendingSyncCount={pendingSyncCount}
        onRetrySync={handleFlushQueue}
        onManualSync={() => pullFromCloud(true)}
        isSyncingCloud={isSyncingCloud}
        isOnline={isOnline}
      />

      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-4 py-4">
        {activeTab === 'INVOICE' && (
          <BillEntry
            catalog={currentBillCatalog}
            billData={billData}
            setBillData={setBillData}
            restaurantsList={restaurantsList}
            records={records}
            onOpenAddCustomCustomer={handleOpenAddCustModal}
            onOpenAddVegetable={handleOpenAddVegModal}
            onSaveBill={handleSaveBill}
            onNewBlankBill={handleNewBlankBill}
            onLoadSampleBill={handleLoadSampleBill}
            onLoadFruitSampleBill={handleLoadFruitSampleBill}
            onOpenExportModal={(isSinglePage) => handleOpenExportModal({ ...billData, singlePage: !!isSinglePage })}
            mobileTab={mobileTab}
            setMobileTab={(tab) => navigateTo('INVOICE', tab)}
            showToast={showToast}
          />
        )}

        {activeTab === 'STATEMENT' && (
          <StatementView
            restaurantsList={restaurantsList}
            records={records}
            onOpenAddCustomCustomer={handleOpenAddCustModal}
            showToast={showToast}
          />
        )}

        {activeTab === 'SHEET' && (
          <SheetView
            records={records}
            setRecords={updateRecordsAndSync}
            restaurantsList={restaurantsList}
            catalog={combinedCatalog}
            onEditRecordInBill={handleEditRecordInBill}
            onDuplicateForToday={handleDuplicateForToday}
            onDeleteRecord={handleDeleteRecord}
            onOpenPdfForRecord={rec => handleOpenExportModal(rec)}
            onStartNewBillForCustomer={handleStartNewBillForCustomer}
            showToast={showToast}
          />
        )}

        {activeTab === 'RECORDS' && (
          <RecordsView
            records={records}
            setRecords={updateRecordsAndSync}
            restaurantsList={restaurantsList}
            catalog={combinedCatalog}
            onEditRecord={handleEditRecordInBill}
            onDuplicateRecord={handleDuplicateForToday}
            onDeleteRecord={handleDeleteRecord}
            onOpenPdf={rec => handleOpenExportModal(rec)}
            showToast={showToast}
          />
        )}

        {activeTab === 'CATALOG' && (
          <CatalogView
            catalog={catalog}
            setCatalog={updater => {
              setCatalog(prev => {
                const next = typeof updater === 'function' ? updater(prev) : updater;
                localStorage.setItem('biroba_cloud_meta_ts', String(Date.now()));
                syncCloudCatalog({ catalog: next });
                return next;
              });
            }}
            fruitCatalog={fruitCatalog}
            setFruitCatalog={updater => {
              setFruitCatalog(prev => {
                const next = typeof updater === 'function' ? updater(prev) : updater;
                localStorage.setItem('biroba_cloud_meta_ts', String(Date.now()));
                syncCloudCatalog({ fruitCatalog: next });
                return next;
              });
            }}
            onOpenAddVegetable={handleOpenAddVegModal}
            showToast={showToast}
          />
        )}
      </main>

      {/* Modals with browser back button support */}
      <AddCustomCustomerModal
        isOpen={isAddCustModalOpen}
        onClose={handleCloseAddCustModal}
        onSave={newCust => {
          if (!customCustomers.includes(newCust) && !restaurantsList.includes(newCust)) {
            setCustomCustomers(prev => {
              const next = [...prev, newCust];
              localStorage.setItem('biroba_cloud_meta_ts', String(Date.now()));
              syncCloudCatalog({ customCustomers: next });
              return next;
            });
          }
          setBillData(prev => ({ ...prev, customerName: newCust }));
          handleCloseAddCustModal();
          showToast(`✅ Added & selected: ${newCust}`);
        }}
      />

      <AddVegetableModal
        isOpen={isAddVegModalOpen}
        itemType={addModalItemType}
        initialName={addModalInitialName}
        onClose={handleCloseAddVegModal}
        onSave={newVeg => {
          if (newVeg.category === 'FRUITS') {
            setFruitCatalog(prev => {
              const next = [...prev, newVeg];
              localStorage.setItem('biroba_cloud_meta_ts', String(Date.now()));
              syncCloudCatalog({ fruitCatalog: next });
              return next;
            });
            showToast(`✅ Added ${newVeg.name} to fruit catalog`);
          } else {
            setCatalog(prev => {
              const next = [...prev, newVeg];
              localStorage.setItem('biroba_cloud_meta_ts', String(Date.now()));
              syncCloudCatalog({ catalog: next });
              return next;
            });
            showToast(`✅ Added ${newVeg.name} to vegetable catalog`);
          }

          // Immediately place on active bill items table
          setBillData(prev => {
            const currentItems = { ...(prev.items || {}) };
            const w = newVeg.initialWeight || '';
            const r = newVeg.initialRate || '';
            let amt = '';
            if (w && r && !isNaN(w) && !isNaN(r)) {
              amt = computeRowAmount(w, r, '', newVeg.mode || 'per_kg', newVeg.unit || 'kg');
            }
            currentItems[newVeg.id] = {
              weight: w,
              rate: r,
              amount: amt,
              mode: newVeg.mode || 'per_kg',
              unit: newVeg.unit || 'kg'
            };
            return {
              ...prev,
              items: currentItems
            };
          });

          handleCloseAddVegModal();
        }}
      />

      <ExportModal
        isOpen={Boolean(exportModalBill)}
        onClose={handleCloseExportModal}
        billData={exportModalBill}
        catalog={exportModalBill?.billCategory === 'FRUITS' ? fruitCatalog : catalog}
        showToast={showToast}
      />

      {/* Toast Notification */}
      {toastMsg && (
        <div className="no-print fixed bottom-4 right-4 z-50 bg-slate-900 text-white px-4 py-2.5 rounded-xl shadow-lg text-xs sm:text-sm font-semibold flex items-center gap-2 border border-slate-700 animate-fade-in">
          <span>{toastMsg}</span>
        </div>
      )}
    </div>
  );
}
