import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';

interface DownloadJobCardPdfOptions {
  elementId?: string;
  jobCardNo?: string;
  customerName?: string;
}

/**
 * Downloads a pixel-perfect, single-page A4 PDF of the Job Card.
 * Standardized across PurchaseOrders, JobCards, JobCosting, and Inventory.
 */
export async function downloadJobCardPDF({
  elementId = 'job-card-print-area',
  jobCardNo = 'Document',
}: DownloadJobCardPdfOptions): Promise<boolean> {
  const element = document.getElementById(elementId) || document.getElementById('printable-job-card');
  if (!element) {
    console.error(`Job Card print element '#${elementId}' not found.`);
    window.print();
    return false;
  }

  // Preserve styles
  const originalWidth = element.style.width;
  const originalMaxWidth = element.style.maxWidth;
  const originalMinHeight = element.style.minHeight;

  const originalZoom = element.style.getPropertyValue('--jc-print-zoom');

  // Defensive style guard so html2canvas FontMetrics 1x1 GIF stays inline (not Tailwind Preflight block)
  const baselineFixStyle = document.createElement('style');
  baselineFixStyle.setAttribute('data-html2canvas-baseline-fix', 'true');
  baselineFixStyle.textContent = `
    img[src^="data:image/gif;base64,R0lGODlhAQAB"] {
      display: inline !important;
      width: 1px !important;
      height: 1px !important;
    }
  `;
  document.head.appendChild(baselineFixStyle);

  try {
    // Lock explicit A4-proportioned width and clear CSS zoom so html2canvas captures 1:1 clean A4 bitmap
    element.style.width = '794px';
    element.style.maxWidth = '794px';
    element.style.minHeight = '1065px';
    element.style.setProperty('--jc-print-zoom', '1');

    // Wait for fonts and layout flush before html2canvas measures font metrics
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }
    await new Promise((resolve) => setTimeout(resolve, 60));

    const canvas = await html2canvas(element, {
      scale: 2,
      useCORS: true,
      allowTaint: true,
      logging: false,
      scrollX: 0,
      scrollY: 0,
      windowWidth: 794,
      backgroundColor: '#ffffff',
    });

    const imgData = canvas.toDataURL('image/png');
    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    const pageWidth = pdf.internal.pageSize.getWidth(); // 210mm
    const pageHeight = pdf.internal.pageSize.getHeight(); // 297mm

    // Printable margins
    const marginX = 5; // 5mm left and right margin
    const marginY = 5; // 5mm top and bottom margin
    const usableWidth = pageWidth - marginX * 2; // 200mm
    const usableHeight = pageHeight - marginY * 2; // 287mm

    // Proportional height
    let renderWidth = usableWidth;
    let renderHeight = (canvas.height * renderWidth) / canvas.width;

    // If canvas height exceeds usable A4 height, scale down so it fits strictly on 1 page!
    if (renderHeight > usableHeight) {
      const scale = usableHeight / renderHeight;
      renderHeight = usableHeight;
      renderWidth = renderWidth * scale;
    }

    // Center horizontally if renderWidth is smaller than usableWidth
    const offsetX = marginX + (usableWidth - renderWidth) / 2;
    const offsetY = marginY;

    pdf.addImage(imgData, 'PNG', offsetX, offsetY, renderWidth, renderHeight, undefined, 'FAST');

    const cleanJobNo = String(jobCardNo || '').replace(/[^a-zA-Z0-9-_]/g, '_');
    pdf.save(`JobCard_${cleanJobNo}.pdf`);

    return true;
  } catch (err) {
    console.error('Failed to generate Job Card PDF with html2canvas:', err);
    // Fallback to native print dialog
    window.print();
    return false;
  } finally {
    baselineFixStyle.remove();
    element.style.width = originalWidth;
    element.style.maxWidth = originalMaxWidth;
    element.style.minHeight = originalMinHeight;
    if (originalZoom) {
      element.style.setProperty('--jc-print-zoom', originalZoom);
    } else {
      element.style.removeProperty('--jc-print-zoom');
    }
  }
}
