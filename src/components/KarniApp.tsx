'use client';

import { useEffect } from 'react';

/** Hosts the original Karni screen: it renders into these elements by id. */
export function KarniApp() {
  useEffect(() => {
    let cancelled = false;
    import('@/karni/app').then((m) => {
      if (!cancelled) m.start();
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return (
    <>
      <div className="wrap" id="app" />
      <div id="modal" />
      <div className="toast" aria-live="polite" id="toast" />
      <input type="file" id="fileRestore" accept=".json,application/json" hidden />
      <input
        type="file"
        id="fileImport"
        accept=".xlsx,.xlsm,.xls,.csv,.txt,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
        hidden
      />
    </>
  );
}
