export const defaultEffort = 'medium';
export const effortLabels = { low: 'Low', medium: 'Medium', high: 'High' };

export function validEffort(value) {
  return typeof value === 'string' && Object.hasOwn(effortLabels, value);
}
