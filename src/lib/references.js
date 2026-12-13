// Leave space for the original PNG crop in the server's 40 MB JSON body.
export const MAX_REFERENCES = 4;
export const MAX_REFERENCE_URL = 3 * 1024 * 1024;
export const MAX_REFERENCE_EDGE = 1536;

export function validReferences(images) {
  return Array.isArray(images) && images.length <= MAX_REFERENCES &&
    images.every(url => typeof url === 'string' && url.length <= MAX_REFERENCE_URL &&
      /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(url));
}
