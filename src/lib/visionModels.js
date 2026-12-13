export const defaultModel = 'gpt-6.1-terra';
export const modelLabels = {
  'gpt-6-luna': 'GPT-6 Luna',
  'gpt-6.1-terra': 'GPT-6.1 Terra',
  'gpt-6.2-sol': 'GPT-6.2 Sol',
  'gpt-6.3-astra': 'GPT-6.3 Astra',
};

export function validModel(value) {
  return typeof value === 'string' && Object.hasOwn(modelLabels, value);
}
