/** Background changes refresh the source preview, without discarding rebuilt artwork. */
export function withCleanedSource(item, image, cleanKey) {
  return { ...item, image, cleanKey, svg: item.reconstruction ? item.svg : null };
}
