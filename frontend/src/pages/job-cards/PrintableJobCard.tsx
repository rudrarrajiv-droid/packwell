import React, { useLayoutEffect, useRef } from 'react';
import { calculateLayerWeight, isHdpeLayer, calculateHdpeConsumption, hdpeMtrToKg } from '../../lib/corrugationUtils';

export default function PrintableJobCard({ jobCard }: { jobCard: any }) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const computePrintZoom = () => {
      const el = containerRef.current;
      if (!el) return;
      const prevMinHeight = el.style.minHeight;
      el.style.minHeight = '0px';
      el.style.setProperty('--jc-print-zoom', '1');

      const width = el.clientWidth || 756;
      const naturalHeight = el.scrollHeight;
      // 200mm x 287mm usable A4 area (5mm margins) -> cap strictly at 1.37 (~274mm at 200mm width) so Page 2 never triggers
      const maxFitHeight = width * 1.37;
      const zoom = naturalHeight > maxFitHeight
        ? Math.max(0.62, Math.floor((maxFitHeight / naturalHeight) * 1000) / 1000)
        : 1;

      el.style.minHeight = prevMinHeight;
      el.style.setProperty('--jc-print-zoom', String(zoom));
    };

    computePrintZoom();
    window.addEventListener('beforeprint', computePrintZoom);
    window.addEventListener('resize', computePrintZoom);
    return () => {
      window.removeEventListener('beforeprint', computePrintZoom);
      window.removeEventListener('resize', computePrintZoom);
    };
  }, [jobCard]);

  if (!jobCard) return null;
  const product = jobCard.productSnapshot;
  const roundWeight = (w: any) => Math.round(Number(w) || 0);

  const getLayerWeight = (layer: any, idx: number) => {
    const cutSize = Number(product?.cutSize || product?.cut_size || 0);
    const ups = Number(product?.ups || 1) || 1;
    const orderQty = Number(jobCard.orderQty || 0);

    if (isHdpeLayer(layer)) {
      return calculateHdpeConsumption(cutSize, ups, orderQty).totalMtr;
    }

    const reelSize = Number(product?.reelSize || product?.reel_size || 0);
    const noOfPaper = Math.ceil(orderQty / ups);
    const gsm = Number(layer.gsm) || 0;
    if (reelSize > 0 && cutSize > 0 && gsm > 0 && noOfPaper > 0) {
      return calculateLayerWeight(reelSize, cutSize, gsm, noOfPaper, layer, idx, product?.flute);
    }
    return Number(layer.calculatedWeight || layer.weight || layer.requiredWeight || 0);
  };

  const totalCalculatedPaperWeight = (product?.layers || []).reduce((acc: number, layer: any, idx: number) => {
    const val = getLayerWeight(layer, idx);
    if (isHdpeLayer(layer)) {
      const rSize = Number(product?.reelSize || product?.reel_size || 0);
      return acc + hdpeMtrToKg(val, rSize);
    }
    return acc + val;
  }, 0);

  // ── DYNAMIC DENSITY & FIT-TO-PAGE CALCULATION ──
  const layers = product?.layers || [];
  const layerCount = layers.length;

  const hasAltDeckle = !!(
    jobCard.rmResolution?.type === 'ALTERNATE_DECKLE' ||
    (jobCard.rmResolution?.type === 'COMBINED_RESOLUTION' &&
      jobCard.rmResolution.layers?.some((l: any) => l.resolutionType === 'ALT_DECKLE'))
  );

  const hasMillOrder = !!(
    jobCard.rmResolution?.type === 'RM_ORDERED' ||
    (jobCard.rmResolution?.type === 'COMBINED_RESOLUTION' &&
      (jobCard.rmResolution.orders?.length > 0 ||
        jobCard.rmResolution.layers?.some((l: any) => l.resolutionType === 'MILL_ORDER')))
  );

  // Process remarks
  const formatRemark = (r: any): string => {
    if (!r) return '';
    if (typeof r === 'string') return r;
    if (typeof r === 'object') {
      if (r.text) {
        const meta = [r.by, r.date ? new Date(r.date).toLocaleDateString('en-GB') : null].filter(Boolean).join(' - ');
        return meta ? `${r.text} (${meta})` : r.text;
      }
      return JSON.stringify(r);
    }
    return String(r);
  };

  let remarkList: string[] = [];
  if (Array.isArray(jobCard.remarks)) {
    remarkList = jobCard.remarks.map(formatRemark).filter(Boolean);
  } else if (jobCard.remarks) {
    remarkList = [formatRemark(jobCard.remarks)];
  }
  if (Array.isArray(jobCard.specialInstructions)) {
    remarkList.push(...jobCard.specialInstructions.map(formatRemark).filter(Boolean));
  } else if (jobCard.specialInstructions) {
    remarkList.push(formatRemark(jobCard.specialInstructions));
  }
  const hasRemarks = remarkList.length > 0;

  // Dense vs Standard content detection
  const isDense = layerCount >= 6 || (layerCount >= 5 && (hasAltDeckle || hasMillOrder)) || (hasAltDeckle && hasMillOrder) || (hasRemarks && (hasAltDeckle || hasMillOrder));

  return (
    <div 
      ref={containerRef}
      id="job-card-print-area" 
      className="print-view-container w-full max-w-[200mm] sm:w-[200mm] min-h-[272mm] flex flex-col mx-auto bg-white text-black p-2 sm:p-2.5 font-sans leading-tight box-border relative print:w-full print:max-w-full print:p-0 print:m-0"
    >
      <style dangerouslySetInnerHTML={{ __html: `
        @media print {
          @page {
            size: A4 portrait;
            margin: 5mm 5mm 5mm 5mm;
          }
          body {
            margin: 0 !important;
            padding: 0 !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          #job-card-print-area {
            position: relative !important;
            left: auto !important;
            top: auto !important;
            width: calc(100% / var(--jc-print-zoom, 1)) !important;
            max-width: none !important;
            min-height: calc(272mm / var(--jc-print-zoom, 1)) !important;
            height: auto !important;
            zoom: var(--jc-print-zoom, 1);
            padding: 0 !important;
            margin: 0 !important;
            box-sizing: border-box !important;
            box-shadow: none !important;
            border: none !important;
            overflow: visible !important;
            page-break-after: avoid !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
          }
        }
      `}} />

      {/* HEADER WITH FIXED-DIMENSION LOGO TO PREVENT PDF BLOW-UP */}
      <div className="grid grid-cols-3 items-center border-b-2 border-black pb-1 mb-1.5">
        <div className="flex justify-start">
          <div 
            className="w-12 h-12 bg-white flex items-center justify-center shrink-0" 
            style={{ width: '48px', height: '48px', minWidth: '48px', minHeight: '48px' }}
          >
            <img 
              src="/logo.gif" 
              alt="Packwell India Logo" 
              width="48" 
              height="48" 
              style={{ width: '48px', height: '48px', maxWidth: '48px', maxHeight: '48px', objectFit: 'contain' }}
              className="w-12 h-12 object-contain grayscale invert bg-white block" 
            />
          </div>
        </div>
        <div className="text-center">
          <h1 className="text-xl font-black uppercase tracking-wider mb-0.5">Job Card</h1>
          <p className="font-bold text-gray-800 text-xs">PACKWELL INDIA</p>
        </div>
        <div className="text-right flex flex-col justify-start h-full pt-0.5">
          <div className="text-[10.5px] font-bold text-gray-700 mb-0.5 uppercase tracking-wide">DOCUMENT NO. : F/QA/016</div>
        </div>
      </div>

      {/* CUSTOMER + PRODUCT + DIMENSIONS BANNER (BIG & CLEAR FOR LABOUR) */}
      <div className={`mb-2 bg-gray-100 border-2 border-black px-2.5 py-2 text-center relative ${isDense ? 'text-xs' : 'text-[13px]'}`}>
        <div className="flex items-center justify-between mb-1.5 pb-1.5 border-b border-black/30">
          <div className="text-[13px] font-black text-black uppercase text-left flex items-center gap-1.5">
            <span>JOB CARD NO. :</span>
            <span className="inline-block text-[14px] px-2 py-0.5 leading-normal bg-white border border-black rounded">{jobCard.jobCardNo}</span>
          </div>
          <div className="text-[12px] font-black text-gray-900 uppercase text-right">
            DATE : {new Date(jobCard.targetDate || jobCard.createdAt).toLocaleDateString('en-GB')}
          </div>
        </div>
        <div className="mb-0.5 uppercase leading-snug">
          <span className="text-gray-600 font-bold mr-1.5 text-[11.5px]">CUSTOMER:</span>
          <span className="font-black text-black text-[13.5px]">{jobCard.customerName || '-'}</span>
        </div>
        <div className="mb-0.5 uppercase leading-snug">
          <span className="text-gray-600 font-bold mr-1.5 text-[11.5px]">ITEM NAME:</span>
          <span className="font-black text-black text-[14.5px] tracking-tight">{jobCard.productName}</span>
        </div>
        <div className="uppercase leading-snug">
          <span className="text-gray-600 font-bold mr-1.5 text-[11.5px]">DIMENSIONS:</span>
          <span className="font-black text-black text-[13.5px]">{product?.length}(L) X {product?.width}(W) X {product?.height}(H) MM</span>
        </div>
      </div>

      {/* REQUIRED PRINT SEQUENCE (14 POINTS — LARGE BOLD TEXT FOR PLANT LABOUR) */}
      <div className={`grid grid-cols-2 gap-x-5 mb-2 border-2 border-black px-2.5 py-2 ${isDense ? 'gap-y-1 text-[11.5px]' : 'gap-y-1.5 text-[12.5px]'}`}>
        <div className="flex justify-between items-baseline border-b border-gray-300 pb-0.5">
          <span className="font-bold text-gray-700">1. No of Boxes:</span>
          <span className="font-black text-black text-[13.5px] uppercase">{jobCard.orderQty ? `${jobCard.orderQty} BOXES` : '-'}</span>
        </div>
        <div className="flex justify-between items-baseline border-b border-gray-300 pb-0.5">
          <span className="font-bold text-gray-700">2. Box Type:</span>
          <span className="font-black text-black text-[13px] uppercase">{product?.boxType || '-'}</span>
        </div>
        <div className="flex justify-between items-baseline border-b border-gray-300 pb-0.5">
          <span className="font-bold text-gray-700">3. Reel Size:</span>
          <span className="font-black text-black text-[13.5px]">{product?.reelSize}"</span>
        </div>
        <div className="flex justify-between items-baseline border-b border-gray-300 pb-0.5">
          <span className="font-bold text-gray-700">4. Cut Size:</span>
          <span className="font-black text-black text-[13.5px]">{product?.cutSize}"</span>
        </div>
        <div className="flex justify-between items-baseline border-b border-gray-300 pb-0.5">
          <span className="font-bold text-gray-700">5. Paper Qty:</span>
          <span className="font-black text-black text-[13.5px]">{jobCard.paperQuantity ? `${jobCard.paperQuantity} Paper` : '-'}</span>
        </div>
        <div className="flex justify-between items-baseline border-b border-gray-300 pb-0.5">
          <span className="font-bold text-gray-700">6. Ply Qty:</span>
          <span className="font-black text-black text-[13px] text-right">
            {(() => {
              const ups = Number(product?.ups) || 1;
              const ply = Number(product?.ply) || 0;
              const qty = Number(jobCard?.orderQty) || 0;

              let calcTotalPly: number | string = '';

              if (ups > 0 && ply > 0) {
                const flutedLayers = Math.floor(ply / 2);
                calcTotalPly = Math.round((qty * flutedLayers) / ups);
              }

              if (calcTotalPly === '') return '-';

              const totalPly = Number(calcTotalPly);
              const fluteStr = product?.flute || '';
              if (!fluteStr) return `${totalPly} Ply`;

              const normalized = fluteStr.toUpperCase().replace(/\s+/g, '');
              let flutes = [];
              if (normalized.includes('+')) {
                flutes = normalized.split('+').filter(Boolean);
              } else if (normalized.length === 2 && /^[A-Z]{2}$/.test(normalized)) {
                flutes = [normalized[0], normalized[1]];
              } else {
                flutes = [normalized];
              }

              if (flutes.length === 2) {
                const half1 = Math.round(totalPly / 2);
                const half2 = totalPly - half1;
                return (
                  <>
                    <span className="mr-1">{flutes[0]}={half1} Ply,</span>
                    <span>{flutes[1]}={half2} Ply</span>
                  </>
                );
              }
              return `${flutes[0]} Flute = ${totalPly} Ply`;
            })()}
          </span>
        </div>
        <div className="flex justify-between items-baseline border-b border-gray-300 pb-0.5">
          <span className="font-bold text-gray-700">7. Ply &amp; Flute:</span>
          <span className="font-black text-black text-[13px]">{product?.ply} Ply / '{product?.flute}' Flute</span>
        </div>
        <div className="flex justify-between items-baseline border-b border-gray-300 pb-0.5">
          <span className="font-bold text-gray-700">8. Color:</span>
          <span className="font-black text-black text-[13px] uppercase">{product?.color || 'Plain'}</span>
        </div>
        <div className="flex justify-between items-baseline border-b border-gray-300 pb-0.5">
          <span className="font-bold text-gray-700">9. Creasing:</span>
          <span className="font-black text-black text-[13px] uppercase">{product?.creasing || '-'}</span>
        </div>
        <div className="flex justify-between items-baseline border-b border-gray-300 pb-0.5">
          <span className="font-bold text-gray-700">10. Die Number:</span>
          <span className="font-black text-black text-[13px] uppercase">{product?.creasing === 'DIE' ? (product?.dieNo || '-') : 'N/A'}</span>
        </div>
        <div className="flex justify-between items-baseline border-b border-gray-300 pb-0.5">
          <span className="font-bold text-gray-700">11. UPS:</span>
          <span className="font-black text-black text-[13.5px]">{product?.ups || 1}</span>
        </div>
        <div className="flex justify-between items-baseline border-b border-gray-300 pb-0.5">
          <span className="font-bold text-gray-700">12. Pin / Pasting:</span>
          <span className="font-black text-black text-[13px] uppercase">{product?.pinPasting || '-'}</span>
        </div>
        <div className="flex justify-between items-baseline border-b border-gray-200 pb-0.5">
          <span className="font-bold text-gray-700">13. Pin Type:</span>
          <span className="font-black text-black text-[13px] uppercase">{product?.pinType || '-'}</span>
        </div>
        <div className="flex justify-between items-baseline border-b border-gray-200 pb-0.5">
          <span className="font-bold text-gray-700">14. Pin Quantity:</span>
          <span className="font-black text-black text-[13.5px] uppercase">{product?.pinQty || '-'}</span>
        </div>
      </div>

      {/* ALTERNATE DECKLE AUDIT BANNER */}
      {hasAltDeckle && (
        <div className={`mb-1.5 px-2 py-1.5 border border-black bg-yellow-50 font-bold leading-snug ${isDense ? 'text-[8.5px]' : 'text-[9.5px]'}`}>
          <div className="flex justify-between items-center border-b border-black/30 pb-1 mb-1">
            <span className="uppercase text-amber-950 font-black flex items-center gap-1">
              ⚠️ ALTERNATE DECKLE PLANNED & APPROVED (TRIM WASTAGE RECORDED)
            </span>
            <span className="text-[9px] text-gray-700">
              Authorized By: <b>{jobCard.rmResolution.resolvedBy || 'Plant In-Charge'}</b>
            </span>
          </div>
          <div className="text-[9px] text-gray-800 flex flex-wrap gap-x-3 gap-y-1 leading-snug">
            {jobCard.rmResolution.layers?.filter((l: any) => l.resolutionType !== 'MILL_ORDER').map((l: any, i: number) => (
              <span key={i} className="inline-block">
                • <b>{l.layerName}:</b> Std {l.originalReelSize}" ➔ <b className="text-red-700">{l.selectedReelSize}"</b>
                {l.trimLossInch > 0 && <span className="text-amber-800 ml-0.5 font-bold">(+{l.trimLossInch}", +{l.trimLossPercent}% Trim)</span>}
                {l.reelNumber && <span className="text-gray-600 ml-0.5 font-mono">[{l.reelNumber}]</span>}
              </span>
            ))}
          </div>
          {jobCard.rmResolution.generalNote && (
            <div className="text-[8px] text-gray-600 italic mt-1">
              Note: {jobCard.rmResolution.generalNote}
            </div>
          )}
        </div>
      )}

      {/* MILL PURCHASE ORDER AUDIT BANNER */}
      {hasMillOrder && (
        <div className={`mb-1.5 px-2 py-1.5 border border-black bg-blue-50 font-bold leading-snug ${isDense ? 'text-[8.5px]' : 'text-[9.5px]'}`}>
          <div className="flex justify-between items-center border-b border-black/30 pb-1 mb-1">
            <span className="uppercase text-blue-950 font-black">
              📦 RAW MATERIAL PURCHASE ORDER PLACED WITH MILL
            </span>
            <span className="text-[9px] text-gray-700">
              Mill: <b>{jobCard.rmResolution.vendorName || jobCard.rmResolution.orders?.[0]?.vendorName || 'Paper Mill'}</b> • ETA: <b>{jobCard.rmResolution.expectedDeliveryDate || '-'}</b>
            </span>
          </div>
          <div className="text-[9px] text-gray-800 flex flex-wrap gap-x-3 gap-y-1 leading-snug">
            {(jobCard.rmResolution.orders || jobCard.rmResolution.layers?.filter((l: any) => l.resolutionType === 'MILL_ORDER') || []).map((o: any, i: number) => (
              <span key={i} className="inline-block">
                • <b>{o.layerName}:</b> Ordered {o.orderReelSize || o.selectedReelSize || o.requiredReelSize}" / {o.orderGsm || o.gsm} GSM / {o.orderBf || o.bf} BF ({o.orderWeight || o.requiredWeight || o.requiredKg} Kg)
              </span>
            ))}
          </div>
          {(jobCard.rmResolution.remarks || jobCard.rmResolution.generalNote) && (
            <div className="text-[8px] text-gray-600 italic mt-1">
              Remarks: {jobCard.rmResolution.remarks || jobCard.rmResolution.generalNote}
            </div>
          )}
        </div>
      )}

      {/* PAPER SPECIFICATIONS WITH ALLOCATED REELS */}
      <div className="mb-2">
        <h3 className="font-bold text-[10.5px] uppercase mb-1 bg-gray-100 px-1.5 py-1 leading-snug border-y border-black text-center">
          Paper Specification With Allocated Reels
        </h3>
        <table className={`w-full text-center align-middle border-collapse border border-black table-auto leading-snug ${isDense ? 'text-[9px]' : 'text-[9.5px]'}`}>
          <thead>
            <tr className="bg-gray-50">
              <th className="border border-black px-1 py-1.5 text-center align-middle">Layer</th>
              <th className="border border-black px-1 py-1.5 text-center align-middle">Paper</th>
              <th className="border border-black px-1 py-1.5 text-center align-middle">Size</th>
              <th className="border border-black px-1 py-1.5 text-center align-middle">BF</th>
              <th className="border border-black px-1 py-1.5 text-center align-middle">GSM</th>
              <th className="border border-black px-1 py-1.5 text-center align-middle">Required</th>
              <th className="border border-black px-1 py-1.5 text-center align-middle">Allocated</th>
              <th className="border border-black px-1 py-1.5 text-center align-middle">Reel No.</th>
              <th className="border border-black px-1 py-1.5 text-center align-middle">Remarks</th>
            </tr>
          </thead>
          <tbody>
            {(product?.layers || []).map((layer: any, idx: number) => {
              const hasLegacy = !!layer.allocatedReelNumber && !!layer.allocatedReelWeight;
              const hasArray = layer.allocatedReels && Array.isArray(layer.allocatedReels) && layer.allocatedReels.length > 0;
              const isAllocated = hasLegacy || hasArray;
              const altResolutionLayer = (jobCard.rmResolution?.layers || []).find((l: any) => l.layerIndex === idx);

              const origSize = product?.reelSize ?? '-';
              const origBF = layer.bf;
              const origGSM = layer.gsm;
              const reelRows = hasArray ? layer.allocatedReels : [];

              const getReelSpecCell = (field: 'bf' | 'gsm' | 'reelSize', origVal: any) => {
                if (!hasArray) {
                  return <span>{origVal}</span>;
                }
                const vals = reelRows.map((r: any) => r[field]);
                const allSame = vals.every((v: any) => Number(v) === Number(origVal));
                if (allSame || vals.length === 0) {
                  return <span>{origVal}</span>;
                }
                return (
                  <div className="flex flex-col gap-0.5 items-center leading-tight">
                    <span className="line-through text-gray-400 text-[8px]">{origVal}</span>
                    {vals.map((v: any, vi: number) => (
                      <span key={vi} className="font-bold text-red-700 text-[9px]">{v}</span>
                    ))}
                  </div>
                );
              };

              return (
                <tr key={idx}>
                  <td className="border border-black px-1.5 py-1 font-bold text-center align-middle">
                    <div className="flex flex-col items-center justify-center gap-1">
                      <span className="leading-snug">{layer.layerName}</span>
                      {isAllocated ? (
                        <span className="inline-block bg-green-100 text-green-800 border border-green-200 px-1.5 py-0.5 rounded text-[7.5px] leading-none font-bold uppercase">Allocated</span>
                      ) : (
                        <span className="inline-block bg-red-100 text-red-800 border border-red-200 px-1.5 py-0.5 rounded text-[7.5px] leading-none font-bold uppercase">Not Allocated</span>
                      )}
                    </div>
                  </td>
                  <td className="border border-black px-1 py-1 text-center align-middle">{layer.paperType}</td>
                  {/* Size column */}
                  <td className="border border-black px-1 py-1 text-center align-middle">
                    {altResolutionLayer && altResolutionLayer.selectedReelSize !== altResolutionLayer.originalReelSize ? (
                      <div className="flex flex-col items-center gap-0.5 leading-tight">
                        <span className="line-through text-gray-400 text-[8px]">{origSize}"</span>
                        <span className="font-bold text-red-700 text-[9.5px]">{altResolutionLayer.selectedReelSize}"</span>
                        <span className="text-[7.5px] text-amber-800 font-bold leading-tight">+{altResolutionLayer.trimLossInch}" (+{altResolutionLayer.trimLossPercent}%)</span>
                      </div>
                    ) : (
                      getReelSpecCell('reelSize', origSize)
                    )}
                  </td>
                  {/* BF column */}
                  <td className="border border-black px-1 py-1 text-center align-middle">
                    {getReelSpecCell('bf', origBF)}
                  </td>
                  {/* GSM column */}
                  <td className="border border-black px-1 py-1 font-semibold text-center align-middle">
                    {getReelSpecCell('gsm', origGSM)}
                  </td>
                  <td className="border border-black px-1 py-1 font-bold text-center align-middle">
                    {isHdpeLayer(layer) ? (
                      <div className="flex flex-col items-center leading-tight">
                        <span>{Math.round(getLayerWeight(layer, idx) * 10) / 10} Mtr</span>
                        {Number(product?.reelSize || product?.reel_size || 0) > 0 && (
                          <span className="text-[7.5px] font-semibold text-gray-600">
                            (~{hdpeMtrToKg(getLayerWeight(layer, idx), Number(product?.reelSize || product?.reel_size || 0))} Kg)
                          </span>
                        )}
                      </div>
                    ) : (
                      <>{roundWeight(getLayerWeight(layer, idx))} Kg</>
                    )}
                  </td>
                  <td className="border border-black px-1 py-1 text-center align-middle whitespace-pre-line break-words">
                    {hasArray ? (
                      <div className="flex flex-col gap-0.5">
                        {layer.allocatedReels.map((r: any, i: number) => (
                          <span key={i} className="whitespace-nowrap font-bold text-blue-900 py-0.5 border-b border-gray-200 last:border-0">
                            {isHdpeLayer(layer) ? Math.round((Number(r.allocatedWeight) || 0) * 10) / 10 : roundWeight(r.allocatedWeight)} {isHdpeLayer(layer) ? 'Mtr' : 'Kg'}
                          </span>
                        ))}
                      </div>
                    ) : (
                      layer.allocatedReelWeight ? (
                        <span className="font-bold text-blue-900">
                          {isHdpeLayer(layer) ? Math.round((Number(layer.allocatedReelWeight) || 0) * 10) / 10 : roundWeight(layer.allocatedReelWeight)} {isHdpeLayer(layer) ? 'Mtr' : 'Kg'}
                        </span>
                      ) : '-'
                    )}
                  </td>
                  <td className="border border-black px-1 py-1 text-center align-middle whitespace-pre-line break-words">
                    {hasArray ? (
                      <div className="flex flex-col items-center gap-0.5">
                        {layer.allocatedReels.map((r: any, i: number) => (
                          <div key={i} className="flex flex-col items-center gap-0.5 py-0.5 border-b border-gray-200 last:border-0 w-full">
                            <span className="font-bold text-[9px] leading-snug">{r.reelNumber}</span>
                            <span className="text-[7.5px] text-gray-600 font-semibold leading-snug">
                              {r.reelSize ? `${r.reelSize}" ` : ''}{r.bf ? `BF${r.bf} ` : ''}{r.gsm ? `GSM${r.gsm}` : ''}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : layer.allocatedReelNumber ? (
                      <div className="flex flex-col items-center">
                        <span className="font-bold text-[9px] leading-snug">{layer.allocatedReelNumber}</span>
                      </div>
                    ) : '-'}
                  </td>
                  <td className="border border-black px-1 py-1 text-center align-middle font-bold text-[8.5px]">
                    {(() => {
                      if (!hasArray && !hasLegacy) return '';
                      const reqW = getLayerWeight(layer, idx);
                      let allocW = 0;
                      if (hasArray) {
                        allocW = layer.allocatedReels.reduce((sum: number, r: any) => sum + (Number(r.allocatedWeight) || 0), 0);
                      } else if (hasLegacy) {
                        allocW = Number(layer.allocatedReelWeight) || 0;
                      }

                      const diff = reqW - allocW;
                      const unitTxt = isHdpeLayer(layer) ? 'MTR' : 'KG';
                      let remarkText = '';
                      if (diff <= 0.1) {
                        remarkText = 'MATCHED';
                      } else {
                        remarkText = `BAL ${roundWeight(diff)} ${unitTxt}`;
                      }

                      if (jobCard.status === 'PENDING') {
                        remarkText += ' (PENDING)';
                      }

                      return <span className={diff <= 0.1 ? "text-green-700 uppercase" : "text-red-700 uppercase"}>{remarkText}</span>;
                    })()}
                  </td>
                </tr>
              );
            })}
            <tr className="bg-gray-100 font-bold text-[10px]">
              <td colSpan={5} className="border border-black px-1.5 py-1.5 text-right align-middle">Total Paper Weight:</td>
              <td className="border border-black px-1 py-1.5 text-center align-middle">{roundWeight(totalCalculatedPaperWeight || jobCard.totalWeight)} Kg</td>
              <td className="border border-black px-1 py-1.5 text-center align-middle">
                {(() => {
                  const defaultReelSize = Number(product?.reelSize || product?.reel_size || 0);
                  const totalAllocatedWeight = (product?.layers || []).reduce((acc: number, layer: any) => {
                    const isHdpe = isHdpeLayer(layer);
                    if (layer.allocatedReels && Array.isArray(layer.allocatedReels)) {
                      return acc + layer.allocatedReels.reduce((sum: number, r: any) => {
                        const w = Number(r.allocatedWeight || 0);
                        return sum + (isHdpe ? hdpeMtrToKg(w, Number(r.reelSize || defaultReelSize)) : w);
                      }, 0);
                    } else if (layer.allocatedReelWeight) {
                      const w = Number(layer.allocatedReelWeight || 0);
                      return acc + (isHdpe ? hdpeMtrToKg(w, defaultReelSize) : w);
                    }
                    return acc;
                  }, 0);
                  return totalAllocatedWeight > 0 ? `${roundWeight(totalAllocatedWeight)} Kg` : '-';
                })()}
              </td>
              <td colSpan={2} className="border border-black px-1 py-1.5 bg-gray-100"></td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* LINE CLEARANCE - FIXED COMPACT HEADER, COMFORTABLE WRITING ROWS */}
      <div className="mb-2 shrink-0">
        <h3 className="font-bold text-[10.5px] uppercase mb-1 bg-gray-100 px-1.5 py-1 leading-snug border-y border-black">
          Line Clearance
        </h3>
        <table className="w-full text-left border-collapse border border-black text-[9px] leading-snug">
          <thead>
            <tr className="bg-gray-50">
              <th className="border border-black px-1.5 py-1.5 w-[25%] align-middle">Production Department</th>
              <th className="border border-black px-1.5 py-1.5 w-[20%] text-center align-middle">Production Quantity</th>
              <th className="border border-black px-1.5 py-1.5 w-[30%] text-center align-middle">Operator Name</th>
              <th className="border border-black px-1.5 py-1.5 w-[25%] text-center align-middle">Sign</th>
            </tr>
          </thead>
          <tbody>
            {['CORRUGATION M/C', 'PAPER CUTTING M/C', 'PASTING M/C', 'ROTARY / DIE M/C', 'RS4 M/C', 'FG'].map((dept, i) => (
              <tr
                key={i}
                className={
                  isDense
                    ? 'h-6'
                    : layerCount <= 3 && !hasAltDeckle && !hasMillOrder
                    ? 'h-8'
                    : 'h-7'
                }
              >
                <td className="border border-black px-1.5 py-1 font-bold whitespace-nowrap align-middle">{dept}</td>
                <td className="border border-black px-1 py-1 align-middle"></td>
                <td className="border border-black px-1 py-1 align-middle"></td>
                <td className="border border-black px-1 py-1 align-middle"></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* INSTRUCTIONS / REMARKS */}
      <div className={`mb-1.5 px-2 py-1.5 border border-black shrink-0 ${isDense ? 'min-h-[28px]' : 'flex-1 min-h-[36px] max-h-[80px]'}`}>
        <h3 className="font-bold text-[9.5px] leading-snug mb-1">Remarks / Special Instructions:</h3>
        {hasRemarks && (
          <div className="text-[8.5px] whitespace-pre-wrap space-y-0.5 leading-snug">
            {remarkList.map((text, idx) => (
              <p key={idx}>{text}</p>
            ))}
          </div>
        )}
      </div>

      {/* PREPARED / CHECKED / PRODUCTION HEAD - ANCHORED TO BOTTOM OF A4 */}
      <div className="grid grid-cols-3 gap-6 text-center text-gray-800 font-bold uppercase text-[9.5px] break-inside-avoid mt-auto pt-3 shrink-0">
        <div className="border-t border-black pt-1">
          Prepared By<br />
          <span className="font-normal text-[10px] uppercase">MR. SHUBHAM CHAUHAN</span>
        </div>
        <div className="border-t border-black pt-1">
          Checked By<br />
          <span className="font-normal text-[10px] uppercase">MR. JITENDER BALHARA</span>
        </div>
        <div className="border-t border-black pt-1">
          Production Head<br />
          <span className="font-normal text-[10px] uppercase">MR. RAJ KUMAR</span>
        </div>
      </div>

    </div>
  );
}
