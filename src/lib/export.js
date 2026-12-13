export function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]);
}

// Use the original crop coordinates both on the print sheet and in its preview.
export function printArtwork({ svg, box }, width, height) {
  const body = svg.replace(/<\?xml[^>]*>/g, '').replace(/^[\s\S]*?<svg\b[^>]*>/i, '').replace(/<\/svg>\s*$/i, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" x="0" y="0" width="${width}" height="${height}" viewBox="0 0 ${box.width} ${box.height}" preserveAspectRatio="none">${body}</svg>`;
}

export function sheetSvg(page, placements, items, { guides = false, testSquare = false, margin = 5 } = {}) {
  const content = placements.map(placement => {
    const item = items.find(candidate => candidate.id === placement.id);
    if (!item || item.included === false) return '';
    const width = placement.rotation ? placement.height : placement.width;
    const height = placement.rotation ? placement.width : placement.height;
    const transform = placement.rotation
      ? `translate(${placement.x + placement.width} ${placement.y}) rotate(90)`
      : `translate(${placement.x} ${placement.y})`;
    let artwork;
    if (item.svg) {
      artwork = printArtwork(item, width, height);
    } else {
      artwork = `<image width="${width}" height="${height}" href="${escapeXml(item.image)}"/>`;
    }
    return `<g transform="${transform}"><title>${escapeXml(item.name)}</title>${artwork}</g>${guides ? `<rect x="${placement.x}" y="${placement.y}" width="${placement.width}" height="${placement.height}" fill="none" stroke="#8b9b93" stroke-width="0.12" stroke-dasharray="0.7 0.7"/>` : ''}`;
  }).join('\n');
  const mark = testSquare ? `<g fill="none" stroke="#222" stroke-width="0.15"><rect x="${margin}" y="${page.height - margin - 10}" width="10" height="10"/></g><text x="${margin + 12}" y="${page.height - margin - 4}" font-family="Helvetica,Arial,sans-serif" font-size="2.3" fill="#222">10 × 10 mm · print at 100%</text>` : '';
  // Film colour and checkerboard belong to the editor preview only.
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${page.width}mm" height="${page.height}mm" viewBox="0 0 ${page.width} ${page.height}">${content}${mark}</svg>`;
}

export function download(data, filename, type = 'application/octet-stream') {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
